// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #844: Nur der Kontobericht von Claude Code belegt ein Abo. Alle Konten hier sind ausgedacht.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodingSessions, DEFAULT_AGENTS } from "@based/brain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ServerAgents, type ServerProviderStatus } from "../src/agent-engine.js";
import { claudePlanOf, type CodingHost } from "../src/plan-backend.js";
import { claudeSubscription } from "../src/runtime-account-routes.js";
import { get, post, startApp } from "./helpers.js";

const PLAN = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "max" });
const REPORT_TIME = { timeout: 10_000 };

const open: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of open.splice(0)) await close(); });

/** A server whose Claude Code is signed in and answers `auth status` with `report`. */
async function signedIn(report: string, o: { exitCode?: number; approved?: Record<string, string>; account?: object } = {}) {
  const home = mkdtempSync(join(tmpdir(), "claude-proof-"));
  writeFileSync(join(home, ".claude.json"), JSON.stringify(o.account ?? { oauthAccount: { organizationName: "Example" } }));
  writeFileSync(join(home, "claude"), `#!${process.execPath}
const asked = process.argv.slice(2).join(" ");
if (asked === "--version") console.log("2.1.0 (Claude Code)");
else if (asked === "auth status") { console.log(${JSON.stringify(report)}); process.exitCode = ${o.exitCode ?? 0}; }
else process.exitCode = 2;
`, { mode: 0o700 });
  const coding = new CodingSessions({
    roots: [join(home, "src")],
    agents: () => [{ ...DEFAULT_AGENTS[0]!, command: process.execPath }],
    connect: async () => { throw Error("not expected"); },
  });
  const approved = o.approved ?? {};
  const codingHost: CodingHost = { home, env: { HOME: home, PATH: home, ...approved }, approvedEnv: { claude: Object.keys(approved) } };
  const app = await startApp({ coding, codingHost, scheduleEvery: false, agentModels: (store) => new ServerAgents(store, { env: {}, coding, codingHost }) });
  open.push(async () => { await app.close(); rmSync(home, { recursive: true }); });
  return {
    app, coding, codingHost,
    status: async () => (await get(app.url + "/coding/claude")).body!,
    row: async () => ((await get(app.url + "/agents/v1/providers")).body!.providers as ServerProviderStatus[]).find((p) => p.id === "claude")!,
  };
}

describe("Nachweis eines Claude-Abos", () => {
  it("nennt ein Abo, sobald Claude Code ein claude.ai-Konto meldet", async () => {
    const { status, row } = await signedIn(PLAN);
    await vi.waitFor(async () => expect(await status()).toMatchObject({ ready: true, subscription: true }), REPORT_TIME);
    await vi.waitFor(async () => expect(await row()).toMatchObject({ ready: true, subscription: true }), REPORT_TIME);
  });

  it.each<[string, string, { exitCode?: number; account?: object }]>([
    ["ein Konsolen-Konto mit Abrechnung nach Verbrauch", JSON.stringify({ loggedIn: true, authMethod: "console" }), {}],
    ["einen API-Schlüssel", JSON.stringify({ loggedIn: true, authMethod: "api_key", apiKeySource: "ANTHROPIC_API_KEY" }), {}],
    ["ein abgemeldetes Konto", JSON.stringify({ loggedIn: false, authMethod: "claude.ai" }), { exitCode: 1 }],
    ["nur eine Kennung ohne Konto", JSON.stringify({ loggedIn: false }), { account: { userID: "synthetic" } }],
    ["eine ältere Version ohne Kontobericht", "2.1.0 (Claude Code)", {}],
    ["einen Abbruch des Programms", PLAN, { exitCode: 3 }],
  ])("lässt die Abrechnung offen und den Zugang unverändert: %s", async (_name, report, o) => {
    const { coding, status, row } = await signedIn(report, o);
    // Ohne Zeitgrenze gefragt: Ein später Bericht darf diesen Test nicht grün machen.
    expect(await claudeSubscription(coding)).toBe(false);
    for (const shown of [await status(), await row()]) {
      expect(shown).toMatchObject({ ready: true });
      expect(shown).not.toHaveProperty("subscription");
    }
  });

  it.each([
    ["ANTHROPIC_BASE_URL", "https://gateway.example.test"],
    ["CLAUDE_CODE_USE_BEDROCK", "1"],
  ])("gilt nicht, wenn %s die Sitzung zu einem anderen Dienst führen kann", async (name, value) => {
    const { coding, status, row } = await signedIn(PLAN, { approved: { [name]: value } });
    expect(await claudeSubscription(coding)).toBe(true);
    for (const shown of [await status(), await row()]) {
      expect(shown).toMatchObject({ ready: true });
      expect(shown).not.toHaveProperty("subscription");
    }
  });

  it("gilt nicht weiter, wenn das Konto in Based getrennt wird", async () => {
    const { app, coding, status } = await signedIn(PLAN);
    expect(await claudeSubscription(coding)).toBe(true);
    expect((await post(app.url + "/coding/accounts", { action: "disconnect", id: "claude" })).status).toBe(200);
    expect(await claudeSubscription(coding)).toBe(false);
    expect(await status()).not.toHaveProperty("subscription");
  });

  it("fehlt bei einem späten Bericht nur in dieser Antwort", async () => {
    const { coding, codingHost } = await signedIn(PLAN);
    const early = await claudePlanOf(coding, codingHost, 0);
    expect(early).toMatchObject({ ready: true });
    expect(early).not.toHaveProperty("subscription");
    expect(await claudePlanOf(coding, codingHost)).toMatchObject({ ready: true, subscription: true });
  });
});
