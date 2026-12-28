// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import {worktreeDirectory} from "./worktree-directory.js";
import {stripVTControlCharacters} from "node:util";
import {createConnection} from "node:net";
import {existsSync,lstatSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {join} from "node:path";
import {CodingError,type CodingSessions,type HostAgent,type HostAgentState} from "@based/brain";
import {z} from "zod";
import type {RuntimeAccounts} from "./runtime-accounts.js";
import {allowedFolder,type HostConnector,type HostStart} from "./agent-hosts.js";

const occupant=z.object({pane_id:z.string(),terminal_id:z.string(),agent:z.string().nullable().optional(),agent_status:z.string(),name:z.string().nullable().optional(),cwd:z.string().nullable().optional(),foreground_cwd:z.string().nullable().optional(),
  completion_seq:z.number().nullable().optional(),terminal_title_stripped:z.string().nullable().optional()});
type Occupant=z.infer<typeof occupant>;
const STATE:Record<string,HostAgentState>={working:"working",blocked:"needs",idle:"ready",done:"ready"};
// Everything that can change the list. Status events need a pane, so they are added for each known one.
const LIFECYCLE=["pane.created","pane.updated","pane.closed","pane.exited","pane.moved","pane.agent_detected"];
const plain=(text:string)=>stripVTControlCharacters(text).replace(/[\p{Cc}\p{Cf}]/gu,x=>x==="\n"||x==="\t"?x:"");
const stopped=()=>new CodingError("Herdr did not respond. Open Herdr and refresh. Check the pane before repeating an action.",503);

class HerdrRefusal extends CodingError{
  constructor(readonly code:string|undefined,message:string){super(message,409);}
}

// Herdr v0.9.5 JSON protocol. A fresh channel per request also handles a replaced socket after a restart.
async function call(path:string,method:string,params:Record<string,unknown>={}):Promise<Record<string,unknown>> {
  const stat=lstatSync(path,{throwIfNoEntry:false});
  if(!stat)throw new CodingError("Herdr is not running on this computer. Start it there.",503);
  if(!stat.isSocket()||stat.uid!==process.getuid?.())throw stopped();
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
        if(reply.id!==id || !reply.result) return fail(new HerdrRefusal(reply.error?.code,reply.error?.code==="agent_blocked"?"Needs you. Answer in Herdr.":"Check the pane in Herdr before trying again."+(typeof reply.error?.message==="string"?" It says: "+plain(reply.error.message).slice(0,300):"")));
        resolve(reply.result);
      }catch{fail();}
    });
  });
}

const ASKS=/↑\/↓ to |\besc to (cancel|decline)\b|\benter to (confirm|select)\b|\(y\/n\)|❯ *(\d+\. *)?(yes|no)\b/i;

/** The task goes along as a start argument. Typing it once the program looks idle could answer a question the program opens with.
 * Herdr takes no control characters there, so line breaks become Unicode line separators; the leading one keeps "-" from being an option. */
function withTask(program:string,text:string){
  const task="\u2028"+text.replace(/\r\n?|\n/g,"\u2028").replace(/\t/g,"  ").replace(/\p{Cc}/gu,"");
  return program==="opencode"?["--prompt",task]:program==="gemini"?["--prompt-interactive",task]:[task];
}

async function checked(path:string){
  const pong=await call(path,"ping");
  if(pong.type!=="pong" || pong.protocol!==22)throw new CodingError("This connection requires Herdr socket protocol 22. Check your Herdr version.",409);
}

/** Herdr (herdr.dev) keeps agents in terminal panes. Its local socket lists them and reports every change. */
export class Herdr implements HostConnector {
  readonly id="herdr" as const;
  private readonly socket:string;
  constructor(private coding:CodingSessions,private profiles:RuntimeAccounts){
    this.socket=join(profiles.host.home,".config","herdr","herdr.sock");
  }
  programs(){
    const known=new Map([["claude","Claude Code"],["codex","Codex"],["gemini","Gemini CLI"],["opencode","OpenCode"]]);
    return this.coding.agents().flatMap(a=>known.has(a.id)?[{id:a.id,name:known.get(a.id)!}]:[]);
  }
  private async occupants():Promise<Occupant[]>{
    const result=await call(this.socket,"agent.list");
    return occupant.array().parse(result.agents);
  }
  private view(a:Occupant):HostAgent|undefined{
    const folder=allowedFolder(this.coding,a.foreground_cwd||a.cwd||"");
    if(!folder)return;
    const program=this.programs().find(p=>p.id===a.agent)?.name;
    const title=plain(a.terminal_title_stripped??"").trim().slice(0,120);
    const name=program??plain(a.agent||"Agent").slice(0,60);
    return {id:a.terminal_id,name,...(title&&title!==name&&{title}),state:STATE[a.agent_status]??"unknown",
      ...((a.completion_seq!=null||a.agent_status==="done")&&{answered:true}),folder};
  }
  async list(){
    await checked(this.socket);
    return (await this.occupants()).flatMap(a=>this.view(a)??[]);
  }
  /** Resolves when the subscription has ended. Events only say that something changed; the list is always read again. */
  async watch(changed:()=>void,signal:AbortSignal){
    const panes=(await this.occupants()).map(a=>a.pane_id).sort();
    if(signal.aborted)return;
    await new Promise<void>(resolve=>{
      const socket=createConnection({path:this.socket}),id=randomUUID();
      let buffer="",timer:ReturnType<typeof setTimeout>|undefined;
      const end=()=>{clearTimeout(timer);signal.removeEventListener("abort",end);socket.destroy();resolve();};
      const look=()=>{timer??=setTimeout(()=>{
        timer=undefined;changed();
        // A pane that came or went needs its own status subscription.
        void this.occupants().then(now=>{if(now.map(a=>a.pane_id).sort().join()!==panes.join())end();},end);
      },80);};
      signal.addEventListener("abort",end);
      socket.setEncoding("utf8");
      socket.on("error",end).on("end",end).on("close",end);
      socket.on("connect",()=>socket.write(JSON.stringify({id,method:"events.subscribe",params:{subscriptions:[
        ...LIFECYCLE.map(type=>({type})),...panes.map(pane_id=>({type:"pane.agent_status_changed",pane_id}))]}})+"\n"));
      socket.on("data",(chunk:string)=>{
        buffer+=chunk;
        if(buffer.length>1024*1024)return end();
        const lines=buffer.split("\n");
        buffer=lines.pop()!;
        for(const line of lines){
          // events_lost, an unknown pane or an old version: start over with a fresh list.
          try{if((JSON.parse(line) as {error?:unknown}).error)return end();}catch{return end();}
          look();
        }
      });
    });
  }
  async start(o:HostStart):Promise<{id:string;folder:string}>{
    if(this.profiles.list().some(a=>!a.original || a.provider===o.program&&a.disconnected))throw new CodingError("This launch requires the original server login without isolated profiles.",409);
    await checked(this.socket);
    const name="based-"+randomUUID().slice(0,12);
    // For a non-checkout, let Herdr resolve the workspace instead of writing to a containing repository.
    const parent=o.worktree && existsSync(join(o.folder,".git")) ? await worktreeDirectory(o.folder) : undefined;
    const workspace=await call(this.socket,o.worktree?"worktree.create":"workspace.create",
      {cwd:o.folder,label:o.title.slice(0,60)||name,focus:false,...(o.worktree && {branch:name,...(parent && {path:join(parent,name)}),trust_repository:false})});
    const pane=z.object({pane_id:z.string(),cwd:z.string()}).parse(workspace.root_pane);
    const folder=allowedFolder(this.coding,pane.cwd);
    if(!folder)throw new CodingError("Herdr created a pane outside allowed folders.",403);
    // The new shell may still be reading its profile.
    let started:Record<string,unknown>|undefined;
    for(const end=Date.now()+10000;!started;)try{started=await call(this.socket,"agent.start",{pane_id:pane.pane_id,kind:o.program,name,args:withTask(o.program,o.text)});}
    catch(e){
      if(!(e instanceof HerdrRefusal)||e.code!=="agent_pane_busy"||Date.now()>end)throw e;
      await new Promise(r=>setTimeout(r,250));
    }
    const a=occupant.parse(started.agent);
    if(a.pane_id!==pane.pane_id)throw new CodingError("Check the new pane in Herdr.",409);
    return {id:a.terminal_id,folder};
  }
  /** Panes are reused: a pane counts only while the same terminal lives in it. */
  private async pane(id:string){
    const a=(await this.occupants()).find(x=>x.terminal_id===id);
    if(!a || !this.view(a))throw new CodingError("This pane changed. Refresh Herdr.",409);
    return a;
  }
  async read(id:string){
    const {pane_id}=await this.pane(id);
    const reply=await call(this.socket,"agent.read",{target:pane_id,source:"visible",lines:200,format:"text",strip_ansi:true});
    const read=z.object({text:z.string(),pane_id:z.literal(pane_id)}).parse(reply.read);
    return plain(read.text).replace(/[ \t]+$/gm,"").replace(/\n{4,}/g,"\n\n").slice(-12000);
  }
  async open(id:string){await call(this.socket,"agent.focus",{target:(await this.pane(id)).pane_id});}
  async send(id:string,text:string){
    const a=await this.pane(id);
    if(STATE[a.agent_status]!=="ready")throw new CodingError(a.agent_status==="blocked"?"Needs you. Open the pane and respond in Herdr.":"The agent is still working. Wait until it is ready.",409);
    // Herdr counts dialogs it does not know as idle. Text and Enter would answer them.
    if(ASKS.test((await this.read(id)).split("\n").slice(-15).join("\n")))throw new CodingError("The agent shows a question. Answer it in Herdr first.",409);
    await call(this.socket,"agent.prompt",{target:a.pane_id,text});
  }
  /** Esc ends the current turn in all four programs. It never answers a question. */
  async stop(id:string){
    const a=await this.pane(id);
    if(a.agent_status==="working")await call(this.socket,"agent.send_keys",{target:a.pane_id,keys:["esc"]});
  }
}
