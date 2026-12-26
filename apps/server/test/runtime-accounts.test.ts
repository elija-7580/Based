// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { CodingSessions, DEFAULT_AGENTS } from "@based/brain";
import { spawnAgent } from "@based/brain/acp-node";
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
        const a = accounts.prepare({...agent,args:["-e","const fs=require('node:fs'); if(fs.readFileSync(process.env.HOME+'/history','utf8')!=='private' || process.env.OPENAI_API_KEY) process.exit(1); try{fs.readFileSync(process.argv[1]);process.exit(2)}catch(e){if(!['ENOENT','EPERM','EACCES'].includes(e.code)) throw e}",join(homes[1-i]!,"history")]},row.id);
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
