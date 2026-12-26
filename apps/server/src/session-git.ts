// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {randomUUID} from "node:crypto";
import {lstat,mkdir,mkdtemp,realpath,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {cliRefusal,CodingError,pathWithin,type CodingSessions} from "@based/brain";
import {error,json,type Router} from "./router.js";

type Tree={cwd:string;root:string;branch:string;base:string};
const run=promisify(execFile);
const conflict=(message:string)=>new CodingError(message,409);

async function git(cwd:string,args:string[],extra:Record<string,string>={}){
  const flags=["-c","core.hooksPath=/dev/null","-c","core.fsmonitor=false","-c","core.untrackedCache=false","-c","submodule.recurse=false","-c","gc.auto=0"];
  try{
    const {stdout}=await run("git",[...flags,...args],{cwd,timeout:30000,maxBuffer:16*1024*1024,
      env:{PATH:process.env.PATH,LANG:"C",GIT_CONFIG_GLOBAL:"/dev/null",GIT_CONFIG_NOSYSTEM:"1",GIT_TERMINAL_PROMPT:"0",GIT_OPTIONAL_LOCKS:"0",...extra}});
    return stdout;
  }catch{throw conflict("Git could not finish. Check the repository, locks and change size. No forced cleanup was attempted.");}
}

/** Only trees registered by this server process may be removed. No branch deletion, force or implicit cleanup. */
export class SessionGit{
  private created=new Map<string,Tree>();
  constructor(private coding:CodingSessions){}
  private async allowed(input:string){
    const cwd=await realpath(input);
    for(const dir of this.coding.roots){
      if(pathWithin(await realpath(dir),cwd))return cwd;
    }
    throw new CodingError("Choose a folder inside a coding root.",403);
  }
  async prepare(input:string):Promise<Tree>{
    const root=await this.allowed(input);
    if((await git(root,["rev-parse","--show-toplevel"])).trim()!==root)throw conflict("Select the project root for a separate worktree.");
    const base=(await git(root,["rev-parse","--verify","HEAD^{commit}"])).trim();
    const id=randomUUID(),branch="based/"+id;
    const parent=join(root,".based-worktrees");
    await mkdir(parent,{recursive:true,mode:0o700});
    if(!(await lstat(parent)).isDirectory()||await realpath(parent)!==parent)throw conflict("Use a local worktree directory.");
    const cwd=join(parent,id);
    await git(root,["worktree","add","--no-track","-b",branch,cwd,base]);
    const tree={root,base,cwd,branch};
    this.created.set(cwd,tree);
    return tree;
  }
  async changes(input:string){
    const cwd=await this.allowed(input);
    const tree=this.created.get(cwd);
    if((await git(cwd,["rev-parse","--show-toplevel"])).trim()!==cwd)throw conflict("Open a session at the root of a Git repository.");
    const base=tree?.base??"HEAD";
    // A disposable index and object directory include new paths without staging anything in the user's index.
    const temp=await mkdtemp(join(tmpdir(),"based-diff-"));
    try{
      const objects=(await git(cwd,["rev-parse","--path-format=absolute","--git-path","objects"])).trim();
      const env={GIT_INDEX_FILE:join(temp,"index"),GIT_OBJECT_DIRECTORY:temp,GIT_ALTERNATE_OBJECT_DIRECTORIES:objects};
      await git(cwd,["read-tree",base],env);
      await git(cwd,["add","-A","--",".",":(exclude).based-worktrees"],env);
      const diff=await git(cwd,["diff","--cached","--no-ext-diff","--no-textconv","--no-color","--find-renames",base,"--"],env);
      return {base,branch:tree?.branch,diff};
    }finally{await rm(temp,{recursive:true,force:true});}
  }
  async cleanup(input:string){
    const tree=this.created.get(input);
    if(!tree || await this.allowed(input)!==input || await this.allowed(tree.root)!==tree.root)throw conflict("This worktree was not created by this server.");
    if(this.coding.list().some(s=>s.state!=="closed" && s.state!=="failed" && pathWithin(input,s.cwd)))throw conflict("End all sessions using this worktree first.");
    const unchanged=async()=>{
      if((await git(input,["rev-parse","--show-toplevel"])).trim()!==input ||
        (await git(input,["symbolic-ref","--short","HEAD"])).trim()!==tree.branch ||
        (await git(input,["rev-parse","HEAD"])).trim()!==tree.base ||
        (await git(input,["status","--porcelain","--ignored","--untracked-files=all","--ignore-submodules=none"])).length ||
        /^(?:[a-z]|S) /m.test(await git(input,["ls-files","-v"])))throw conflict("Worktree kept. Check changes, ignored files, commits and the current branch.");
    };
    await unchanged();
    await git(tree.root,["worktree","remove","--",input]);
    this.created.delete(input);
  }
}

export function registerSessionGit(router:Router,coding:CodingSessions){
  const work=new SessionGit(coding);
  router.add("POST","/coding/worktrees",async({body,caller})=>{
    if(caller?.kind!=="owner")return error("Owner access required",403);
    try{
      const b=JSON.parse(body.toString());
      const agent=coding.agents().find(a=>a.id===b.agent);
      if(!agent || typeof b.cwd!=="string" || !b.cwd.startsWith("/") || b.handoffFrom || b.resume || b.purpose)return error("Select a program and a new session.",400);
      const reason=cliRefusal(agent);
      if(reason)return error(reason,403);
      const account=typeof b.account==="string"?b.account:undefined;
      coding.profile?.(agent,account);
      const tree=await work.prepare(b.cwd);
      const view=await coding.create({agentId:agent.id,cwd:tree.cwd,account});
      return json(view,view.state==="failed"?502:201);
    }catch(e){return e instanceof CodingError?error(e.message,e.status):error("Check the project folder and permissions.",409);}
  },{bodyLimit:4096});
  for(const method of ["GET","DELETE"] as const)router.add(method,"/coding/sessions/:id/changes",async({caller,params})=>{
    if(caller?.kind!=="owner")return error("Owner access required",403);
    const s=coding.get(params.id!);
    if(!s)return error("Session no longer available.",404);
    try{
      if(method==="GET")return json(await work.changes(s.cwd));
      await work.cleanup(s.cwd);
      return json({removed:true});
    }catch(e){return e instanceof CodingError?error(e.message,e.status):error("Check the worktree on the server.",409);}
  });
}
