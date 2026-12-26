// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CodingSessions, DEFAULT_AGENTS } from "@based/brain";
import { spawnAgent } from "@based/brain/acp-node";
import { expect, it } from "vitest";
import { post, startApp } from "./helpers.js";

async function setup() {
  const parent = mkdtempSync(join(tmpdir(), "runtime-login-"));
  const home = join(parent, "home"), cwd = join(parent, "project");
  mkdirSync(home);
  mkdirSync(cwd);
  const fake = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));
  const coding = new CodingSessions({
    roots: [cwd],
    agents: () => DEFAULT_AGENTS.map(a => ({ ...a, command: process.execPath, args: [fake] })),
    connect: (a, dir, roots, permissions) => spawnAgent(a, { cwd: dir, allowedRoots: roots, permissions }),
  });
  const app = await startApp({ coding, codingHost: { home, env: { HOME: home, PATH: home }, approvedEnv: {} }, scheduleEvery: false });
  return { home, cwd, coding, url: app.url + "/coding/accounts", async close() {
    await app.close();
    rmSync(parent, { recursive: true, force: true });
  } };
}

it("renews an existing Claude login only while its account is closed and keeps it idle until completion", async () => {
  const app = await setup();
  const url = app.url + "/claude/login";
  try {
    mkdirSync(join(app.home, ".claude"));
    writeFileSync(join(app.home, ".claude/.credentials.json"), "{}");
    writeFileSync(join(app.home, "claude"), "#!" + process.execPath + `
      if (process.argv.slice(2).join(" ") !== "auth login --claudeai") process.exit(1);
      console.log("https://claude.ai/oauth/authorize?state=fake");
      process.stdin.once("data", data => process.exit(data.toString().trim() === "test-only" ? 0 : 1));
    `, { mode: 0o700 });
    expect((await post(url, { action: "start" }, {})).status).toBe(401);
    const session = await app.coding.create({ agentId: "claude", cwd: app.cwd });
    expect(session.state).toBe("idle");
    expect((await post(url, { action: "start" })).status).toBe(409);
    app.coding.close(session.id);
    const start = await post(url, { action: "start" });
    expect(start.body).toEqual({ url: "https://claude.ai/oauth/authorize?state=fake", ticket: expect.any(String) });
    const ticket = start.body!.ticket;
    expect((await post(url, { action: "start" })).status).toBe(409);
    expect((await post(app.url, { action: "disconnect", id: "claude" })).status).toBe(409);
    await expect(app.coding.create({ agentId: "claude", cwd: app.cwd })).rejects.toThrow("Finish signing in");
    expect((await post(url, { action: "code", ticket, code: "test-only" })).status).toBe(200);
    await expect.poll(async () => (await post(url, { action: "poll", ticket })).body?.state).toBe("complete");
    expect((await app.coding.create({ agentId: "claude", cwd: app.cwd })).state).toBe("idle");
  } finally { await app.close(); }
});

it.skipIf(process.platform !== "darwin" && !existsSync("/usr/bin/bwrap"))("renews the chosen ChatGPT account with its own home, without replacing an API login", async () => {
  const app = await setup();
  try {
    const row = await post(app.url, { action: "add", id: "codex", name: "Work" });
    expect(row.status).toBe(200);
    const url = app.url + "/" + row.body!.id + "/login";
    const fake = (type: string) => writeFileSync(join(app.home, "codex"), "#!" + process.execPath + `
      if (process.argv[2] !== "app-server" || !process.env.HOME.endsWith("/${row.body!.id}") ||
        process.env.CODEX_HOME !== process.env.HOME + "/.codex") process.exit(1);
      const send = msg => console.log(JSON.stringify(msg));
      require("node:readline").createInterface({input:process.stdin}).on("line", line => {
        const {id, method} = JSON.parse(line);
        if (method === "initialize") send({id, result:{}});
        if (method === "account/read") send({id, result:{account:{type:"${type}"}}});
        if (method === "account/login/start") {
          send({id, result:{type:"chatgptDeviceCode",loginId:"fake",verificationUrl:"https://auth.openai.com/codex/device",userCode:"TEST-ONLY"}});
          send({method:"account/login/completed",params:{loginId:"fake",success:true}});
        }
      });
    `, { mode: 0o700 });
    fake("apiKey");
    expect((await post(url, { action: "start" })).status).toBe(502);
    fake("chatgpt");
    const start = await post(url, { action: "start" });
    expect(start.body).toEqual({ code: "TEST-ONLY", ticket: expect.any(String) });
    const ticket = start.body!.ticket;
    await expect.poll(async () => (await post(url, { action: "poll", ticket })).body?.state).toBe("complete");
    expect((await post(app.url + "/codex/login", { action: "poll", ticket })).status).toBe(404);
  } finally { await app.close(); }
});
