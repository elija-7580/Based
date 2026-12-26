// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import {stripVTControlCharacters} from "node:util";
import {createConnection} from "node:net";
import {existsSync,lstatSync,mkdirSync,realpathSync,unlinkSync,writeFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {join} from "node:path";
import {cliRefusal,CodingError,pathWithin,type CodingSessions} from "@based/brain";
import {z} from "zod";
import type {RuntimeAccounts} from "./runtime-accounts.js";
import {error,json,type Router} from "./router.js";

const target=z.object({pane:z.string().max(120),terminal:z.string().max(120)});
const prompt=z.string().trim().min(1).max(4000).refine(x=>!/\p{Cc}/u.test(x.replaceAll("\n","")));
const request=z.discriminatedUnion("action",[
  z.object({action:z.literal("enable"),value:z.boolean()}),
  z.object({action:z.literal("list")}),
  target.extend({action:z.literal("read")}),target.extend({action:z.literal("focus")}),
  target.extend({action:z.literal("prompt"),text:prompt}),
  z.object({action:z.literal("start"),kind:z.enum(["claude","codex","gemini","opencode"]),cwd:z.string().max(2048),task:z.string().min(1).max(128),text:prompt,worktree:z.boolean()})
]);
const occupant=z.object({pane_id:z.string(),terminal_id:z.string(),agent:z.string().nullable().optional(),agent_status:z.string(),name:z.string().nullable().optional(),cwd:z.string().nullable().optional(),foreground_cwd:z.string().nullable().optional()});
const plain=(text:string)=>stripVTControlCharacters(text).replace(/[\p{Cc}\p{Cf}]/gu,x=>x==="\n"||x==="\t"?x:"");
const stopped=()=>new CodingError("Herdr did not respond. Open Herdr and refresh. Check the pane before repeating an action.",503);

// Herdr v0.9.5 JSON protocol. A fresh channel per request also handles a replaced socket after a restart.
async function call(path:string,method:string,params:Record<string,unknown>={}):Promise<Record<string,unknown>> {
  try{
    const stat=lstatSync(path);
    if(!stat.isSocket()||stat.uid!==process.getuid?.())throw stopped();
  }catch{throw stopped();}
  return new Promise((resolve,reject)=>{
    const id=randomUUID(), socket=createConnection({path});
    let buffer="";
    const fail=(e=stopped())=>{socket.destroy();reject(e);};
    socket.setEncoding("utf8");
    socket.setTimeout(method==="agent.start"?35000:4000,()=>fail());
    socket.on("error",()=>fail()).on("end",()=>fail());
    socket.on("connect",()=>socket.write(JSON.stringify({id,method,params})+"\n"));
    socket.on("data",chunk=>{
      buffer+=chunk;
      if(buffer.length>1024*1024)return fail();
      const last=buffer.indexOf("\n");
      if(last<0)return;
      try{
        const reply=JSON.parse(buffer.slice(0,last));
        socket.destroy();
        if(reply.id!==id || !reply.result) return fail(new CodingError(reply.error?.code==="agent_blocked"?"Needs you. Answer in Herdr.":"Check the pane in Herdr before trying again.",409));
        resolve(reply.result);
      }catch{fail();}
    });
  });
}

export class Herdr {
  private socket:string;
  private flag:string;
  constructor(private coding:CodingSessions,private profiles:RuntimeAccounts){
    this.socket=join(profiles.host.home,".config","herdr","herdr.sock");
    this.flag=join(profiles.root,"herdr-enabled");
  }
  get enabled(){return existsSync(this.flag);}
  private allowed(dir:string){
    try{
      const path=realpathSync(dir);
      return this.coding.roots.some(r=>pathWithin(realpathSync(r),path))?path:undefined;
    }catch{return;}
  }
  private async agents(){
    const result=await call(this.socket,"agent.list");
    return occupant.array().parse(result.agents).flatMap(a=>{
      const dir=a.foreground_cwd||a.cwd;
      if(!dir || !this.allowed(dir))return [];
      return [{pane:a.pane_id,terminal:a.terminal_id,name:plain(a.name||a.agent||"Agent").slice(0,100),state:a.agent_status==="blocked"?"Needs you":plain(a.agent_status).slice(0,30)}];
    });
  }
  private requireAllowed(){
    if(!this.enabled)throw new CodingError("Herdr is off.",409);
    const reason=cliRefusal({id:"herdr",name:"Herdr",enabled:true,command:"herdr",args:[],icon:"",env:{},note:""});
    if(reason)throw new CodingError(reason,403);
  }
  async act(raw:unknown){
    const req=request.parse(raw);
    if(req.action==="enable"){
      if(req.value&&!this.enabled){
        const dir=this.profiles.root;
        if(this.coding.roots.some(r=>pathWithin(r,dir)))throw new CodingError("Choose a private server folder.",409);
        mkdirSync(dir,{recursive:true,mode:0o700});
        const s=lstatSync(dir);
        if(!s.isDirectory()||s.uid!==process.getuid?.()||s.mode&0o077)throw new CodingError("Check folder permissions.",409);
        writeFileSync(this.flag,"1",{flag:"wx",mode:0o600});
      }else if(!req.value && this.enabled)unlinkSync(this.flag);
      return {enabled:this.enabled};
    }
    this.requireAllowed();
    const pong=await call(this.socket,"ping");
    if(pong.type!=="pong" || pong.protocol!==22)throw new CodingError("This connection requires Herdr socket protocol 22. Check your Herdr version.",409);
    if(req.action==="list")return {agents:await this.agents()};
    if(req.action==="start"){
      const cwd=this.allowed(req.cwd);
      if(!cwd || !this.coding.agents().some(a=>a.id===req.kind))throw new CodingError("Choose an enabled program and allowed folder.",403);
      if(this.profiles.list().some(a=>!a.original || a.provider===req.kind&&a.disconnected))throw new CodingError("This launch requires the original server login without isolated profiles.",409);
      const label="based-"+randomUUID().slice(0,12);
      if(req.worktree){
        const parent=join(cwd,".based-worktrees");
        mkdirSync(parent,{recursive:true,mode:0o700});
        if(!lstatSync(parent).isDirectory() || realpathSync(parent)!==parent)throw new CodingError("Choose a local worktree directory.",409);
      }
      const workspace=await call(this.socket,req.worktree?"worktree.create":"workspace.create",
        {cwd,label,focus:false,...(req.worktree && {branch:label,path:join(cwd,".based-worktrees",label),trust_repository:false})});
      const pane=z.object({pane_id:z.string(),cwd:z.string()}).parse(workspace.root_pane);
      if(!this.allowed(pane.cwd))throw new CodingError("Herdr created a pane outside allowed folders.",403);
      this.requireAllowed();
      const started=await call(this.socket,"agent.start",{pane_id:pane.pane_id,kind:req.kind,name:label,args:[]});
      const a=occupant.parse(started.agent);
      if(a.pane_id!==pane.pane_id || a.agent_status!=="idle")throw new CodingError("Check the new pane in Herdr. No prompt sent.",409);
      this.requireAllowed();
      await call(this.socket,"agent.prompt",{target:a.pane_id,text:req.text});
      return {pane:a.pane_id,terminal:a.terminal_id,task:req.task};
    }
    const selected=(await this.agents()).find(a=>a.pane===req.pane && a.terminal===req.terminal);
    if(!selected)throw new CodingError("This pane changed. Refresh Herdr.",409);
    const args={target:req.pane};
    this.requireAllowed();
    if(req.action==="read"){
      const reply=await call(this.socket,"agent.read",{...args,source:"recent",lines:60,format:"text",strip_ansi:true});
      const read=z.object({text:z.string(),pane_id:z.literal(req.pane)}).parse(reply.read);
      return {text:plain(read.text).slice(-12000)};
    }
    if(req.action==="focus")await call(this.socket,"agent.focus",args);
    else{
      if(!["idle","done"].includes(selected.state))throw new CodingError("Needs you. Open the pane and respond in Herdr.",409);
      await call(this.socket,"agent.prompt",{...args,text:req.text});
    }
    return {ok:true};
  }
}
export function registerHerdr(router:Router,coding:CodingSessions,profiles:RuntimeAccounts){
  const api=new Herdr(coding,profiles);
  for(const method of ["GET","POST"] as const)router.add(method,"/coding/herdr",async({body,caller})=>{
    if(caller?.kind!=="owner")return error("Owner access required",403);
    try{return json(method==="GET"?{enabled:api.enabled}:await api.act(JSON.parse(body.toString())));}
    catch(e){return e instanceof CodingError?error(e.message,e.status):error("Check your selection and the Herdr version.",409);}
  },{bodyLimit:20000});
}
