// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// „Redact sensitive details“ für Läufe, die ganz auf dem Server laufen (run-redaction.ts). Die CLI ist eine Attrappe.
import { said } from "@based/brain";
import { chmodSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { AgentBrain, AgentStore, CodingSessions, ModelEngine, runTurn, type AgentDefinition, type AIProvider, type ChatEvent, type ToolHost } from "@based/brain";
import { spawnAgent } from "@based/brain/acp-node";
import { createPage, type WorkspaceStore } from "@based/core";
import { ServerAgents } from "../src/agent-engine.js";
import { selfMcpServer } from "../src/main.js";
import type { RunRedaction } from "../src/run-redaction.js";
import { liveSession, SelfAccess } from "../src/self-access.js";
import { get, post, startApp } from "./helpers.js";

const FAKE = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));
const claude: AgentDefinition = { id: "claude", name: "claude", command: process.execPath, args: [FAKE], env: {}, icon: "", enabled: true, note: "" };
const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close(); });

const ON = { enabled: true, kinds: ["PERSON", "EMAIL", "PHONE", "IBAN", "CARD", "ADDRESS", "SECRET"], names: ["Projekt Nordlicht"] };

async function waitFor(ok: () => boolean) {
  const end = Date.now() + 15_000;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** Server mit Claude-Abo (Attrappe); `seen`: was bei der CLI ankommt und was sie über /mcp bekommt. */
async function plan() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "redact-"))), bin = mkdtempSync(join(tmpdir(), "bin-")), home = mkdtempSync(join(tmpdir(), "home-"));
  writeFileSync(join(bin, "claude"), "#!/bin/sh\necho '2.1.0 (Claude Code)'\n");
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ oauthAccount: { organizationName: "x" } }));
  const at = { url: "" }, events: string[] = [];
  const selfAccess: SelfAccess = new SelfAccess((id) => liveSession(coding, id));
  const coding: CodingSessions = new CodingSessions({
    agents: () => [claude], roots: [root],
    chatMcpServers: (c, session) => [selfMcpServer(at.url, selfAccess, c, session)],
    connect: (a, cwd, roots, permissions) => spawnAgent(a, { cwd, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH } }),
  });
  const live = coding.events.bind(coding);
  coding.events = async (...args) => { const r = await live(...args); events.push(JSON.stringify(r.events)); return r; };
  const codingHost = { home, env: { PATH: `${bin}:${process.env.PATH}` }, approvedEnv: {} };
  const make = (store: WorkspaceStore, redaction?: RunRedaction) => new ServerAgents(store, { env: {}, coding, codingHost, redaction });
  const app = await startApp({ scheduleEvery: false, coding, codingHost, selfAccess, agentEngine: (store, ctx) => make(store, ctx.redaction).engine(), agentModels: make });
  apps.push(app);
  at.url = app.url;
  const agents = new AgentStore(app.sync.store);
  agents.saveMain((d) => { d.permissions = { mode: "free", rules: "" }; });
  const agentID = agents.createAgent({ name: "Writer", model: "claude/auto" }).id;
  const run = async (text: string) => {
    const r = agents.assign({ agentID }, said(text));
    await app.scheduler.cycle();
    await waitFor(() => agents.run(r.id)?.data.endedAt !== undefined);
    expect(agents.run(r.id)!.data.status).toBe("done");
    return agents.run(r.id)!.data.result ?? "";
  };
  return { app, run, events, pages: () => JSON.stringify([...app.sync.store.blocks.values()]) };
}

describe("die Einstellung", () => {
  it("ist aus, bis sie jemand setzt, bleibt nach einem Neustart und steht im Protokoll", async () => {
    const db = join(mkdtempSync(join(tmpdir(), "redact-")), "based.sqlite");
    let app = await startApp({ db, scheduleEvery: false });
    const at = () => app.url + "/agents/v1/redaction";
    expect((await get(at())).body).toEqual({ configured: false });
    expect((await get(at(), {})).status).toBe(401);
    expect((await post(at(), { enabled: "yes", kinds: [], names: [] })).status).toBe(400);
    expect((await post(at(), { ...ON, kinds: ["EMAIL", "UNKNOWN"], names: [" Anna ", "Anna", 5, ""] })).body).toMatchObject({ configured: true, enabled: true, kinds: ["EMAIL"], names: ["Anna"] });
    await app.close();
    app = await startApp({ db, scheduleEvery: false });
    apps.push(app);
    expect((await get(at())).body).toMatchObject({ enabled: true, names: ["Anna"] });
    expect(JSON.stringify((await get(app.url + "/audit/v1")).body)).toContain("run_redaction_changed");
    expect(JSON.stringify((await get(app.url + "/audit/v1")).body)).not.toContain("Anna");
  });
});

describe("Lauf mit Abo", () => {
  it("der Agent sieht nur Platzhalter; gespeichert und berichtet werden die echten Angaben", async () => {
    const { app, run, events, pages } = await plan();
    await post(app.url + "/agents/v1/redaction", ON);
    new AgentBrain(app.sync.store).saveMemory({ title: "Anna Schmidt", kind: "People", body: "Designer." });
    const result = await run('mcp-call create_page {"title":"Kontakt","markdown":"Anna Schmidt, anna@example.org, Projekt Nordlicht"}');
    expect(pages()).toContain("Anna Schmidt, anna@example.org, Projekt Nordlicht");
    expect(pages()).not.toMatch(/(PERSON|EMAIL)_\d/);
    expect(result).toContain("Kontakt");
    const sent = events.join("\n");
    expect(sent).toContain("EMAIL_1");
    for (const secret of ["Schmidt", "anna@example.org", "Nordlicht"]) expect(sent, secret).not.toContain(secret);
  });

  it("was er über den Server liest, ist geschwärzt; die Antwort am Lauf nicht", async () => {
    const { app, run, events } = await plan();
    await post(app.url + "/agents/v1/redaction", ON);
    const id = createPage(app.sync.store, { title: "Bank von Projekt Nordlicht" });
    const result = await run(`mcp-call read_page {"id":"${id}"}`);
    expect(result).toContain("Bank von Projekt Nordlicht");
    expect(events.join("\n")).toMatch(/Bank von <PERSON_\d>/);
    expect(events.join("\n")).not.toContain("Nordlicht");
  });

  it("ein erfundener Platzhalter wird nicht gespeichert", async () => {
    const { app, run, pages } = await plan();
    await post(app.url + "/agents/v1/redaction", ON);
    await run("hello");
    // Im Auftrag steht er nur maskiert, sonst gälte er als vom Menschen geschrieben.
    const result = await run('mcp-call create_page {"title":"Kontakt","markdown":"An EMAIL\\u005f7"}');
    expect(result).toContain("Nothing was saved");
    expect(pages()).not.toContain("Kontakt\"");
  });

  it("ausgeschaltet bleibt alles, wie es war", async () => {
    const { app, run, events } = await plan();
    await post(app.url + "/agents/v1/redaction", { ...ON, enabled: false });
    await run('mcp-call create_page {"title":"Kontakt","markdown":"anna@example.org"}');
    expect(events.join("\n")).toContain("anna@example.org");
  });
});

describe("Lauf mit API-Schlüssel", () => {
  it("schwärzt vor dem Aufruf, führt Werkzeuge mit echten Angaben aus und lässt lokale Modelle in Ruhe", async () => {
    const requests: string[] = [];
    const answers = [
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"create_page","arguments":"{\\"title\\":\\"Kontakt\\",\\"markdown\\":\\"<EMAIL_1>\\"}"}}]}}]}\n\ndata: [DONE]\n\n',
      'data: {"choices":[{"delta":{"content":"Saved <EMAIL_1>."}}]}\n\ndata: [DONE]\n\n',
    ];
    const fetch = async (_url: unknown, init?: { body?: unknown }) => {
      requests.push(String(init?.body));
      return new Response(answers[Math.min(requests.length, 2) - 1], { headers: { "Content-Type": "text/event-stream" } });
    };
    let engine: ReturnType<ServerAgents["engine"]> | undefined;
    const app = await startApp({
      scheduleEvery: false,
      agentEngine: (store, ctx) => (engine = new ServerAgents(store, { env: { BASED_OPENAI_API_KEY: "k", BASED_AGENT_MODEL: "openai/mock", BASED_OLLAMA_URL: "http://127.0.0.1:1/v1" }, fetch, redaction: ctx.redaction }).engine()),
    });
    apps.push(app);
    await post(app.url + "/agents/v1/redaction", ON);
    const ask = async (model: string) => {
      const e = (await engine!({ model, policy: { mode: "free" } }))!;
      const out: ChatEvent[] = [];
      for await (const x of runTurn(e, { system: "Projekt Nordlicht", prompt: "Schreib anna@example.org auf" }, new AbortController().signal)) out.push(x as ChatEvent);
      return out;
    };
    const events = await ask("openai/mock");
    expect(events.find((e) => e.type === "result")).toMatchObject({ text: "Saved anna@example.org." });
    expect(JSON.stringify([...app.sync.store.blocks.values()])).toContain("anna@example.org");
    expect(requests).toHaveLength(2);
    expect(requests.join("\n")).not.toMatch(/anna@example\.org|Nordlicht/);
    await ask("ollama/llama");
    expect(requests.at(-1)).toContain("anna@example.org");
  });

  it("die Projektplanung im Hintergrund folgt der Einstellung bei jedem Aufruf", async () => {
    const seen: string[] = [];
    const provider: AIProvider = { id: "openai", displayName: "x", models: [], stream: async (m) => { seen.push(JSON.stringify(m)); return { message: { role: "assistant", content: "ok" }, thinking: "", stopReason: "end", usage: { inputTokens: 1, outputTokens: 1 } } as never; } };
    let redaction: RunRedaction | undefined;
    const app = await startApp({ scheduleEvery: false, agentEngine: (_s, ctx) => { redaction = ctx.redaction; return () => undefined; } });
    apps.push(app);
    const model = redaction!.around(new ModelEngine({ provider, model: "m" }));
    const once = () => model.textOnlyOnce("s", "anna@example.org", new AbortController().signal);
    await once();
    await post(app.url + "/agents/v1/redaction", ON);
    await once();
    expect(seen.map((s) => s.includes("anna@example.org"))).toEqual([true, false]);
  });
});

it("ein Werkzeug, das immer fragt, fragt auch mit Schwärzen", async () => {
  const { RedactingProvider, Redactor } = await import("@based/brain");
  const host: ToolHost = { specs: [], isWrite: () => true, asks: (n) => n === "x", call: async () => ({ text: "", isError: false }) };
  expect(new RedactingProvider({} as AIProvider, new Redactor()).guard(host).asks?.("x")).toBe(true);
});
