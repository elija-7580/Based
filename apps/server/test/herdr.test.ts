// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import {createServer,type Server} from "node:net";
import {join} from "node:path";
import {mkdirSync,mkdtempSync,rmSync} from "node:fs";
import {expect,test} from "vitest";
import {CodingSessions,DEFAULT_AGENTS} from "@based/brain";
import {RuntimeAccounts} from "../src/runtime-accounts.js";
import {Herdr} from "../src/herdr.js";

test("local socket only, blocked handled by a person, reconnect with a version check",async()=>{
  const home=mkdtempSync("/tmp/based-herdr-"),cwd=join(home,"work");
  mkdirSync(cwd);
  const path=join(home,".config/herdr/herdr.sock");
  mkdirSync(join(home,".config/herdr"),{recursive:true});
  const coding=new CodingSessions({agents:()=>DEFAULT_AGENTS,roots:[cwd],connect:async()=>{throw Error();}});
  const api=new Herdr(coding,new RuntimeAccounts({home,env:{},approvedEnv:{}},coding));
  const agent={agent_status:"idle",agent:"codex",terminal_id:"t",pane_id:"w1:p1",cwd};
  const calls:string[]=[];
  let protocol=20;
  const start=()=>new Promise<Server>(resolve=>{
    const server=createServer(socket=>{
      socket.once("data",chunk=>{
        const {id,method}=JSON.parse(chunk.toString());
        calls.push(method);
        const result:Record<string,unknown>={ping:{type:"pong",protocol},"agent.list":{agents:[agent]},"agent.focus":{},"agent.prompt":{agent},
          "workspace.create":{root_pane:agent},"worktree.create":{root_pane:agent},"agent.start":{agent},"agent.read":{read:{pane_id:agent.pane_id,text:"\u001b[1mReview me"}}};
        socket.end(JSON.stringify({id,result:result[method]})+"\n");
      });
    }).listen(path,()=>resolve(server));
  });
  const close=(s:Server)=>new Promise<void>(resolve=>s.close(()=>resolve()));
  let server=await start();
  try{
    await expect(api.act({action:"list"})).rejects.toThrow("off");
    expect(calls).toEqual([]);
    await api.act({action:"enable",value:true});
    await expect(api.act({action:"list"})).rejects.toThrow("protocol 22");
    protocol=22;
    const a=await api.act({action:"start",kind:"codex",task:"task1",cwd,worktree:true,text:"Review my draft"});
    expect(a).toMatchObject({task:"task1",pane:"w1:p1"});
    expect(calls).toContain("worktree.create");
    agent.agent_status="blocked";
    expect(await api.act({action:"list"})).toMatchObject({agents:[{state:"Needs you"}]});
    await expect(api.act({...a,action:"prompt",text:"yes"})).rejects.toThrow("Needs you");
    expect(calls.filter(c=>c==="agent.prompt")).toHaveLength(1);
    await api.act({...a,action:"focus"});
    await close(server);
    await expect(api.act({action:"list"})).rejects.toThrow("did not respond");
    server=await start();
    // Only the simulated person in Herdr answers the approval.
    agent.agent_status="done";
    expect(await api.act({action:"list"})).toMatchObject({agents:[{state:"done"}]});
    expect(await api.act({...a,action:"read"})).toEqual({text:"Review me"});
    expect(calls).not.toContain("agent.send_keys");
    agent.terminal_id="replacement";
    await expect(api.act({...a,action:"focus"})).rejects.toThrow("changed");
  }finally{if(server.listening)await close(server);rmSync(home,{recursive:true});}
});
