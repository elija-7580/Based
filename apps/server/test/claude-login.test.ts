// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CodingSessions } from "@based/brain";
import { expect, it } from "vitest";
import { CLAUDE_CODE_PATTERN, claudeSignInURL } from "../src/claude-login.js";
import { parseOptions } from "../src/main.js";
import { claudeSignInFor } from "../src/plan-backend.js";
import { get, post, startApp } from "./helpers.js";

// Fake-`claude`: `auth login` druckt die Anmeldeseite, liest den Code und legt nur bei „good-code-1234“ ein Login ab.
const cli = (url: string) => `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv[2] !== "auth") { console.log("2.1.355 (Claude Code)"); process.exit(0); }
console.log("Opening browser to sign in…\\nIf the browser didn't open, visit:\\n${url}");
process.stdout.write("Paste code here if prompted > ");
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  if (line !== "good-code-1234#state-5678") process.exit(1);
  fs.mkdirSync(process.env.HOME + "/.claude", { recursive: true });
  fs.writeFileSync(process.env.HOME + "/.claude/.credentials.json", "{}");
  process.exit(0);
});
`;
const GOOD = "https://claude.ai/oauth/authorize?code=true&client_id=test&state=abc";

async function until(read: () => Promise<unknown>, want: unknown) {
  for (let i = 0; i < 100; i++) {
    if (await read() === want) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("state never became " + String(want));
}

it("accepts only Claude’s own sign-in page and whole codes", () => {
  expect(claudeSignInURL("visit:\n" + GOOD + "\n")).toBe(GOOD);
  for (const bad of ["https://claude.ai.example.com/oauth/authorize?x=1", "http://claude.ai/oauth/authorize?x=1", "https://claude.ai/login?x=1",
    "https://user@claude.ai/oauth/authorize?x=1", "https://claude.ai:8443/oauth/authorize?x=1", "no address"]) expect(claudeSignInURL(bad)).toBeUndefined();
  expect(CLAUDE_CODE_PATTERN.test("good-code-1234#state-5678")).toBe(true);
  for (const bad of ["short", "has space 12345", "line\nbreak-12345", "x".repeat(600)]) expect(CLAUDE_CODE_PATTERN.test(bad)).toBe(false);
});

it("signs in through Claude Code for owners only, passes the code on once and never overwrites a login", async () => {
  const home = mkdtempSync(join(tmpdir(), "based-claude-login-"));
  const path = join(home, "claude");
  const write = (url: string) => { writeFileSync(path, cli(url)); chmodSync(path, 0o755); };
  const coding = new CodingSessions({
    agents: () => [{ id: "claude", name: "Claude Code", enabled: true, command: path, args: [], env: {}, icon: "", note: "" }],
    roots: [home], connect: async () => { throw new Error("No chat expected"); },
  });
  const app = await startApp({ coding, codingHost: { home, env: { PATH: home + ":" + dirname(process.execPath), HOME: home }, approvedEnv: {} } });
  const url = app.url + "/coding/claude/login";
  try {
    write(GOOD);
    expect((await post(url, { action: "start" }, {})).status).toBe(401);
    expect((await post(url, { action: "other" })).status).toBe(400);
    expect((await post(url, { action: "poll", ticket: "unknown" })).status).toBe(404);

    // Eine fremde Adresse aus der CLI wird nie weitergegeben.
    write("https://example.invalid/oauth/authorize?x=1");
    const refused = await post(url, { action: "start" });
    expect(refused.status).toBe(502);
    expect(refused.body).toEqual({ error: "Could not start the sign-in" });

    // Falscher Code: Claude Code lehnt ab, kein Login.
    write(GOOD);
    let started = await post(url, { action: "start" });
    expect(started.body).toEqual({ url: GOOD, ticket: expect.any(String) });
    let ticket = started.body!.ticket;
    expect((await post(url, { action: "start" })).status).toBe(409);
    expect((await post(url, { action: "code", ticket, code: "no" })).status).toBe(400);
    expect((await post(url, { action: "code", ticket, code: "wrong-code-0000" })).body).toEqual({ state: "waiting" });
    await until(async () => (await post(url, { action: "poll", ticket })).body?.state, "failed");
    expect(existsSync(join(home, ".claude", ".credentials.json"))).toBe(false);

    // Abbrechen beendet die CLI.
    started = await post(url, { action: "start" });
    ticket = started.body!.ticket;
    await post(url, { action: "cancel", ticket });
    await until(async () => (await post(url, { action: "poll", ticket })).body?.state, "failed");

    // Richtiger Code: fertig; ein zweiter Code oder ein neuer Start gehen nicht mehr.
    started = await post(url, { action: "start" });
    ticket = started.body!.ticket;
    expect((await post(url, { action: "code", ticket, code: "good-code-1234#state-5678" })).status).toBe(200);
    await until(async () => (await post(url, { action: "poll", ticket })).body?.state, "complete");
    expect((await post(url, { action: "code", ticket, code: "good-code-1234#state-5678" })).status).toBe(404);
    expect((await post(url, { action: "start" })).status).toBe(409);
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});

it("Based Notes for everyone: no Claude sign-in through Based and no stored plan token", async () => {
  // Based Next, Beta und selbst gebaute Server bleiben, wie sie sind.
  for (const channel of [undefined, "", "next", "beta", "preview"]) expect(claudeSignInFor(channel, true)).toEqual({});
  const token = { BASED_CODING_ENV: "claude=CLAUDE_CODE_OAUTH_TOKEN,gemini=GEMINI_API_KEY" };
  expect(parseOptions(["--token", "t"], token).codingEnv).toEqual({ claude: ["CLAUDE_CODE_OAUTH_TOKEN"], gemini: ["GEMINI_API_KEY"] });
  expect(parseOptions(["--token", "t"], { ...token, BASED_CHANNEL: "stable" }).codingEnv).toEqual({ gemini: ["GEMINI_API_KEY"] });

  for (const [local, fix, missing] of [[true, "claude", /claude-code/], [false, "docker compose exec based claude", /based-clis claude$/]] as const) {
    const home = mkdtempSync(join(tmpdir(), "based-claude-own-"));
    const path = join(home, "claude");
    // Nur dieser Ordner im PATH: neben dem echten node kann ein echtes claude liegen.
    symlinkSync(process.execPath, join(home, "node"));
    const coding = new CodingSessions({
      agents: () => [{ id: "claude", name: "Claude Code", enabled: true, command: path, args: [], env: {}, icon: "", note: "" }],
      roots: [home], connect: async () => { throw new Error("No chat expected"); },
    });
    const app = await startApp({ coding, codingHost: { home, env: { PATH: home, HOME: home }, approvedEnv: {}, ...claudeSignInFor("stable", local) } });
    try {
      expect((await get(app.url + "/coding/claude")).body).toMatchObject({ installed: false, signIn: "terminal", fix: expect.stringMatching(missing) });
      writeFileSync(path, cli(GOOD).replace('process.argv[2] !== "auth"', "true"));
      chmodSync(path, 0o755);
      expect((await get(app.url + "/coding/claude")).body).toMatchObject({ ready: false, installed: true, signIn: "terminal", fix });
      expect((await get(app.url + "/coding/accounts")).body).toMatchObject({ claudeSignIn: "terminal" });
      for (const url of ["/coding/claude/login", "/coding/accounts/claude/login"]) expect((await post(app.url + url, { action: "start" })).status, url).toBe(409);
      expect((await post(app.url + "/coding/accounts", { action: "add", id: "claude", name: "Work" })).status).toBe(409);
      // Wer sich im eigenen Claude Code angemeldet hat, nutzt es weiter.
      mkdirSync(join(home, ".claude"));
      writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
      expect((await get(app.url + "/coding/claude")).body).toMatchObject({ loggedIn: true, signIn: "terminal" });
    } finally {
      await app.close();
      rmSync(home, { recursive: true, force: true });
    }
  }
});
