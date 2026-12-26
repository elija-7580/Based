// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, symlinkSync, writeFileSync, rmSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { CodingSessions, DEFAULT_AGENTS } from "@based/brain";
import { spawnAgent } from "@based/brain/acp-node";
import { get, post, startApp } from "./helpers.js";
import { providerUsage } from "../src/runtime-account-routes.js";
import { RuntimeAccounts } from "../src/runtime-accounts.js";

describe("Owner accounts", () => {
  it("adopts both existing sign-ins without writing files and persists manual disconnection", async () => {
    const home = mkdtempSync(join(tmpdir(),"account-"));
    try {
      const host = { home, approvedEnv: {}, env: { HOME: home } };
      const coding = new CodingSessions({ roots: [join(home, "src")], agents: () => DEFAULT_AGENTS, connect: async () => { throw Error("not expected"); } });
      const accounts = new RuntimeAccounts(host,coding);
      expect(accounts.target(accounts.account("claude"))).toBe(host);
      expect(existsSync(accounts.root)).toBe(false);
      accounts.change("rename","claude","Work");
      accounts.change("disconnect","claude");
      expect(new RuntimeAccounts(host,coding).account("claude")).toMatchObject({ name: "Work", disconnected: true });
      await expect(coding.create({agentId: "claude", cwd: coding.roots[0]!})).rejects.toThrow("unavailable");
      accounts.change("connect","claude");
      expect(accounts.prepare(DEFAULT_AGENTS[0]!)).toBe(DEFAULT_AGENTS[0]);
    } finally { rmSync(home,{ recursive:true }); }
  });
  it("keeps the original login usable and requires a separate project folder to save profiles", () => {
    const home = mkdtempSync(join(tmpdir(), "desktop-home-"));
    const host = { home, approvedEnv: {}, env: { HOME: home } };
    try {
      const alias = join(home, "alias");
      symlinkSync(home, alias, "dir");
      for (const dir of [home, alias, join(home, ".based-agent-accounts", "nested")]) {
        const coding = new CodingSessions({ roots: [dir], agents: () => DEFAULT_AGENTS, connect: async () => { throw Error("not expected"); } });
        const accounts = new RuntimeAccounts(host, coding);
        expect(accounts.cli(accounts.account("codex"))).toBe(host);
        expect(() => accounts.change("rename", "codex", "Work")).toThrow("BASED_CODING_ROOT");
        expect(existsSync(accounts.root)).toBe(false);
      }
    } finally { rmSync(home, { recursive: true }); }
  });
  it("reports the two original subscriptions through the programs and respects disconnect", async () => {
    const home = mkdtempSync(join(tmpdir(),"quota-"));
    const coding = new CodingSessions({ roots: [join(home, "src")], agents: () => DEFAULT_AGENTS, connect: async () => { throw Error("not expected"); } });
    const codingHost = {home, env:{HOME:home, PATH:home}, approvedEnv:{}};
    const app = await startApp({ coding, codingHost, planUsage:providerUsage(coding), scheduleEvery:false });
    try {
      writeFileSync(join(home,"claude"), "#!"+process.execPath+"\n" +
        'if(process.argv.slice(2).join(" ")!=="auth status") process.exit(1); console.log(JSON.stringify({loggedIn:true,authMethod:"claude.ai",subscriptionType:"max"}));', {mode:0o700});
      writeFileSync(join(home,"codex"), "#!"+process.execPath+"\n" +
        'if(process.argv[2]!=="app-server")process.exit(1); require("node:readline").createInterface({input:process.stdin}).on("line", s=>{' +
        'const {id,method}=JSON.parse(s); if(!id)return; const result=method==="account/read"?{account:{type:"chatgpt",planType:"plus",email:"private@fake.test"}}:' +
        'method==="account/rateLimits/read"?{rateLimits:{primary:{windowDurationMins:300,usedPercent:43,resetsAt:1900000000}}}:{}; console.log(JSON.stringify({id,result})); });', {mode:0o700});
      const url = app.url+"/agents/v1/usage";
      const r = await get(url);
      expect(r.body?.usage).toMatchObject([
        {id:"claude",state:"ok",plan:"max",windows:[]},
        {id:"chatgpt",state:"ok",plan:"plus",windows:[{label:"5 hours",usedPercent:43,resetsAt:1900000000000}]}
      ]);
      expect(JSON.stringify(r.body)).not.toContain("private@");
      expect((await post(app.url+"/coding/accounts",{action:"disconnect",id:"codex"})).status).toBe(200);
      expect((await get(url)).body?.usage).toMatchObject([{id:"claude"}]);
      expect((await post(app.url+"/coding/accounts/codex/check",{})).status).toBe(409);
      expect((await get(url,{})).status).toBeGreaterThanOrEqual(401);
    } finally { await app.close(); rmSync(home,{ recursive:true }); }
  });
  it.skipIf(process.platform !== "darwin" && !existsSync("/usr/bin/bwrap"))("concurrent fake ACP conversations have independent homes and cannot read each other's files", async () => {
    const home = mkdtempSync(join(tmpdir(),"account-")), cwd = mkdtempSync(join(tmpdir(),"source-"));
    const fake = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));
    const agent = { ...DEFAULT_AGENTS[1]!, command: process.execPath, args: [fake] };
    const coding = new CodingSessions({ roots:[cwd], agents:()=>[agent], connect:(a,dir,roots,permissions)=>spawnAgent(a,{cwd:dir,allowedRoots:roots,permissions}) });
    try {
      const accounts = new RuntimeAccounts({home,env:{ HOME:home, PATH: process.env.PATH, OPENAI_API_KEY:"fake-key" },approvedEnv:{codex:["OPENAI_API_KEY"]}},coding);
      const one = accounts.change("add","codex","Work"), two = accounts.change("add","codex","Private");
      const homes = [one,two].map(a => accounts.target(a).home);
      for (const dir of homes) {
        expect(statSync(dir).mode & 0o777).toBe(0o700);
        writeFileSync(join(dir,"history"),"private");
      }
      for (const [i,row] of [one,two].entries()) {
        const a = accounts.prepare({...agent,env:{ CODEX_CONFIG:'{"private":"ignored"}' },args:["-e","const fs=require('node:fs'); if(fs.readFileSync(process.env.HOME+'/history','utf8')!=='private' || process.env.OPENAI_API_KEY || process.env.CODEX_CONFIG) process.exit(1); try{fs.readFileSync(process.argv[1]);process.exit(2)}catch(e){if(!['ENOENT','EPERM','EACCES'].includes(e.code)) throw e}",join(homes[1-i]!,"history")]},row.id);
        execFileSync(a.command,a.args,{env:a.env,cwd});
      }
      const views = await Promise.all([one,two].map(a=>coding.create({agentId:"codex",account:a.id,cwd})));
      expect(views.map(v=>v.state)).toEqual(["idle","idle"]);
      views.forEach((v,i)=>coding.prompt(v.id,"private message "+i));
      await Promise.all(views.map(async(v,i)=>{
        while (coding.get(v.id)?.state === "running") await new Promise(r=>setTimeout(r,10));
        const text = JSON.stringify((await coding.events(v.id,0)).events);
        expect(text).toContain("private message "+i);
        expect(text).not.toContain("private message "+(1-i));
      }));
    } finally { coding.closeAll(); for(const dir of [home,cwd]) rmSync(dir,{recursive:true}); }
  });
});
