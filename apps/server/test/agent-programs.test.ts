// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import {expect,test} from "vitest";
import {chmodSync,existsSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {CodingSessions} from "@based/brain";
import {spawnAgent} from "@based/brain/acp-node";
import {AgentPrograms} from "../src/agent-programs.js";

test("discovery is passive and a newly enabled fake ACP program can ask, stream and stop",async()=>{
  const home=realpathSync(mkdtempSync(join(tmpdir(),"program-"))),cwd=realpathSync(mkdtempSync(join(tmpdir(),"repo-")));
  const env={PATH:home,HOME:home};
  const coding=new CodingSessions({roots:[cwd],agents:()=>[],connect:(a,dir,roots,permissions)=>spawnAgent(a,{cwd:dir,allowedRoots:roots,permissions,baseEnv:env})});
  try{
    const exe=join(home,"autohand");
    const file=fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs",import.meta.url));
    writeFileSync(exe,'#!/bin/sh\necho yes > started\nexec "' +process.execPath+'" "'+file+'"\n');
    chmodSync(exe,0o700);
    const programs=new AgentPrograms(coding,{home,env,approvedEnv:{}},join(home,"private"));
    expect((await programs.list()).available.find(p=>p.id==="autohand")).toMatchObject({installed:true,enabled:false});
    expect(coding.agents()).toEqual([]);
    await expect(programs.change("add",{name:"Shell",command:"sh",args:["-c"]})).rejects.toThrow("installed ACP");
    const entry=(await programs.change("enable",{id:"autohand"})).added[0]!;
    expect(existsSync(join(cwd,"started"))).toBe(false);
    const s=await coding.create({agentId:entry.id,cwd});
    expect(s.state).toBe("idle");
    coding.prompt(s.id,"edit "+join(cwd,"answer"));
    await expect.poll(async()=>(await coding.pendingPermissions(undefined)).items.length).toBe(1);
    expect(coding.answer((await coding.pendingPermissions(undefined)).items[0]!.id,"yes")).toBe(true);
    await expect.poll(()=>coding.get(s.id)?.state).toBe("idle");
    expect(existsSync(join(cwd,"answer"))).toBe(true);
    coding.prompt(s.id,"wait");
    await new Promise(resolve=>setTimeout(resolve,100));
    coding.cancel(s.id);
    await expect.poll(()=>coding.get(s.id)?.state).toBe("idle");
    await programs.change("remove",entry);
    expect(coding.agents()).toEqual([]);
    expect((await programs.change("add",{name:"Custom",command:"autohand",args:["--acp"]})).added[0]?.name).toBe("Custom");
  }finally{coding.closeAll();for(const dir of [home,cwd])rmSync(dir,{recursive:true});}
});

test("Antigravity discovers agy passively and preserves the older executable",async()=>{
  const home=realpathSync(mkdtempSync(join(tmpdir(),"agy-test-")));
  const coding=new CodingSessions({roots:[join(home,"project")],agents:()=>[],connect:async()=>{throw Error("unexpected launch");}});
  try {
    const programs=new AgentPrograms(coding,{home,env:{PATH:home},approvedEnv:{}},join(home,"private"));
    const find=async()=> (await programs.list()).available.find(p=>p.id==="antigravity-acp");
    expect(await find()).toMatchObject({installed:false});
    for (const command of ["antigravity","agy"]) {
      writeFileSync(join(home,command),"#!/bin/sh\nexit 1\n",{mode:0o700});
      expect(await find()).toMatchObject({command,installed:true});
    }
    const result=await programs.change("enable",{id:"antigravity-acp"});
    expect(result.added[0]).toMatchObject({command:"agy",args:["acp","--process-per-session"]});
    expect(await find()).toMatchObject({enabled:true});
  } finally {coding.closeAll();rmSync(home,{recursive:true,force:true});}
});
