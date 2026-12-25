// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// „Redact sensitive details“ mit Abo-Modell: Die App schwärzt die Nachricht, der Agent am Server schreibt aber selbst
// über /mcp in den Workspace. Er kennt nur die Platzhalter; sie dürfen nie in einer Seite landen.
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { CodexChatEngine, CodingClient, CodingSessions, RedactingEngine, Redactor, runTurn, type AgentDefinition, type ChatEvent } from "@based/brain";
import { spawnAgent } from "@based/brain/acp-node";
import { selfMcpServer } from "../src/main.js";
import { liveSession, SelfAccess } from "../src/self-access.js";
import { startApp, TOKEN } from "./helpers.js";

const FAKE = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));
const codex: AgentDefinition = { id: "codex", name: "Codex", command: process.execPath, args: [FAKE], env: {}, icon: "", enabled: true, note: "" };
const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close(); });

async function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "redacted-chat-")));
  let base = "";
  const selfAccess: SelfAccess = new SelfAccess((id) => liveSession(coding, id));
  const coding: CodingSessions = new CodingSessions({
    agents: () => [codex], roots: [root],
    chatMcpServers: (connections, session) => [selfMcpServer(base, selfAccess, connections, session)],
    connect: (agent, cwd, roots, permissions) => spawnAgent(agent, { cwd, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH } }),
  });
  const app = await startApp({ selfAccess, coding, codingLongPollMs: 1_000 });
  apps.push(app);
  base = app.url;
  const client = new CodingClient({ url: app.url, token: TOKEN });
  const sessions = new Map<string, string>();
  const engine = () => new CodexChatEngine({ backend: client, level: "auto", sessions, key: "chat", waitMs: 500, connections: "chat",
    plan: { name: "Codex", label: "Codex", status: async () => ({ ready: true, summary: "", fix: undefined, agent: "codex", cwd: root }) } });
  const redactor = new Redactor();
  const say = async (prompt: string, redact: boolean) => {
    let text = "";
    const e = redact ? new RedactingEngine(engine(), redactor) : engine();
    for await (const x of runTurn(e, { prompt }, new AbortController().signal) as AsyncIterable<ChatEvent>) if (x.type === "text") text += x.text;
    return text;
  };
  const stored = () => JSON.stringify([...app.sync.store.blocks.values()]);
  return { say, stored };
}

describe("Schwärzen, wenn der Agent am Server schreibt", () => {
  it("ein Platzhalter wird nicht gespeichert, der Agent bekommt eine Meldung", async () => {
    const { say, stored } = await setup();
    const answer = await say('mcp-call create_page {"title":"Kontakt","markdown":"Schreib an anna@example.org"}', true);
    expect(stored()).not.toMatch(/EMAIL_1/);
    expect(stored()).not.toContain("Kontakt");
    expect(answer).toContain("Nothing was saved");
    // Die Antwort im Chat zeigt wieder die echte Angabe
    expect(answer).toContain("a redacted detail (anna@example.org)");
  });

  it("gilt auch über run_tool, in anderer Schreibweise und in späteren Nachrichten; anderes geht durch", async () => {
    const { say, stored } = await setup();
    await say("Merk dir anna@example.org", true);
    for (const form of ["EMAIL_1", "<email_1>", "EMAIL\\\\_1", "&lt;EMAIL_1&gt;"]) {
      expect(await say(`mcp-call run_tool {"name":"create_page","args":{"title":"Kontakt","markdown":"An ${form}"}}`, false), form).toContain("Nothing was saved");
    }
    expect(stored()).not.toContain("Kontakt");
    await say('mcp-call create_page {"title":"Einkauf","markdown":"EMAIL_10 ist etwas anderes, Brot auch"}', false);
    expect(stored()).toContain("Einkauf");
  });

  it("ohne Schwärzen darf ein Text so aussehen wie ein Platzhalter", async () => {
    const { say, stored } = await setup();
    await say('mcp-call create_page {"title":"Vorlage","markdown":"Setze EMAIL_1 ein"}', false);
    expect(stored()).toContain("EMAIL_1");
  });
});
