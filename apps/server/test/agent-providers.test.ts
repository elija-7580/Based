// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Läufe auf dem Server mit Abo-Anmeldung (Claude über Claude Code, ChatGPT über Codex) und mit API-Keys vieler
// Anbieter. Die CLIs sind hier Attrappen (Fake-ACP-Agent, Fake-`claude`/`codex`): geprüft ist der Weg durch Based,
// nicht die echte Anmeldung.
import { said } from "@based/brain";
import { chmodSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentBrain, AgentStore, CodingSessions, fromMs, listRecords, MAIN_AGENT_ID, MODEL_CATALOG, putRecord, RUN_TYPE, SCHEDULE_TYPE, type AgentDefinition, type ChatConnections, type RunData } from "@based/brain";
import { spawnAgent } from "@based/brain/acp-node";
import { createPage, addRow, agentPerson, createTaskTracker, pv, setValue, MemoryPersistence, WorkspaceStore } from "@based/core";
import { ServerAgents, type ServerProviderStatus } from "../src/agent-engine.js";
import { serverProvider } from "../../web/src/ai/serverProvider.js";
import { selfMcpServer } from "../src/main.js";
import { liveSession, SelfAccess } from "../src/self-access.js";
import { get, post, startApp, TOKEN } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

const FAKE = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));
const agent = (id: string): AgentDefinition => ({ id, name: id, command: process.execPath, args: [FAKE], env: {}, icon: "", enabled: true, note: "" });

const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close(); });

async function waitFor(ok: () => boolean, ms = 15_000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 25));
  }
}

function host(o: { claude?: boolean; codex?: "chatgpt" | "none" }) {
  const bin = mkdtempSync(join(tmpdir(), "bin-")), home = mkdtempSync(join(tmpdir(), "home-"));
  writeFileSync(join(bin, "claude"), "#!/bin/sh\necho '2.1.0 (Claude Code)'\n");
  const say = o.codex === "chatgpt" ? "echo 'Logged in using ChatGPT' >&2; exit 0" : "echo 'Not logged in' >&2; exit 1";
  writeFileSync(join(bin, "codex"), `#!/bin/sh\nif [ "$1" = "login" ]; then ${say}; fi\necho 'codex-cli 0.58.0'\n`);
  chmodSync(join(bin, "claude"), 0o755);
  chmodSync(join(bin, "codex"), 0o755);
  if (o.claude) writeFileSync(join(home, ".claude.json"), JSON.stringify({ oauthAccount: { organizationName: "x" } }));
  return { home, env: { PATH: `${bin}:${process.env.PATH}` }, approvedEnv: {} };
}

const connectionsAsked: (ChatConnections | undefined)[] = [];

async function server(o: { claude?: boolean; codex?: "chatgpt" | "none"; env?: Record<string, string>; mcp?: boolean }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "agents-")));
  const at = { url: "" };
  const selfAccess: SelfAccess = new SelfAccess((id) => liveSession(coding, id));
  const coding: CodingSessions = new CodingSessions({
    agents: () => [agent("claude"), agent("codex"), agent("gemini"), { ...agent("goose"), command: "goose-not-installed" }],
    roots: [root],
    chatMcpServers: (c, session) => { connectionsAsked.push(c); return o.mcp ? [selfMcpServer(at.url, selfAccess, c, session)] : []; },
    connect: (a, cwd, roots, permissions) => spawnAgent(a, { cwd, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH } }),
  });
  const codingHost = host(o);
  const now = Date.now();
  const make = (store: WorkspaceStore) => new ServerAgents(store, { env: o.env ?? {}, coding, codingHost });
  const app = await startApp({ nowMillis: () => now, scheduleEvery: false, coding, codingHost, selfAccess, agentEngine: (store) => make(store).engine(), agentModels: make });
  apps.push(app);
  at.url = app.url;
  return { app, now, coding };
}

function schedule(app: Awaited<ReturnType<typeof server>>["app"], now: number, id: string, prompt: string, model?: string) {
  const store = app.sync.store;
  new AgentStore(store, () => now).saveMain((d) => { d.permissions = { mode: "free", rules: "" }; });
  store.transact("s", (tx) => putRecord(store, tx, SCHEDULE_TYPE, id, "Routine", { v: 1, when: "every 2h", prompt, agentID: MAIN_AGENT_ID, enabled: true, nextAt: fromMs(now - 1000), ...(model ? { model } : {}) }));
}
const runsOf = (app: { sync: { store: WorkspaceStore } }) => listRecords<RunData>(app.sync.store, RUN_TYPE);

describe("Agenten auf dem Server mit Abo", () => {
  it("G1: abgemeldete CLI fällt ohne ausdrückliche Wahl nicht auf einen Serverschlüssel zurück", async () => {
    const { app } = await server({ codex: "none", env: { BASED_ANTHROPIC_API_KEY: "fixture" } });
    expect((await get(app.url + "/agents/v1/providers")).body?.model).toMatchObject({
      ready: false, fix: expect.stringContaining("docker compose exec based claude"),
    });
  });

  it("G1: frisches Gerät und Scheduler wählen das angemeldete Abo vor einem Serverschlüssel", async () => {
    const { app, now } = await server({ codex: "chatgpt", env: { BASED_ANTHROPIC_API_KEY: "fixture" } });
    const parentID = createPage(app.sync.store, { title: "Ideas" });
    const settings = await post(app.url + "/agents/v1/capture-ideas", { enabled: true, parentID });
    expect(settings.body).toMatchObject({ model: "subscription" });
    const device = await post(app.url + "/devices", { name: "mac" });
    const r = await get(app.url + "/agents/v1/providers", { Authorization: "Bearer " + device.body!.token });
    expect(r.body?.model).toEqual({ ready: true, source: "plan", ref: "chatgpt/auto" });
    expect(JSON.stringify(r.body)).not.toContain("fixture");
    // Zwei tsconfigs (Server ohne DOM, Web mit DOM). Das echte Web-Modul erst zur Testzeit laden.
    const client = await vi.importActual<{ pairedChat(connection: { url: string; token: string }): Promise<unknown> }>("../../web/src/ai/modelTestClient.ts");
    expect(await client.pairedChat({ url: app.url, token: String(device.body!.token) })).toEqual({
      before: "pending", current: "chatgpt/auto", text: "Hi there",
    });
    const asked = connectionsAsked.length;
    schedule(app, now, "44444444-4444-4444-8444-444444444450", "hello");
    await app.scheduler.cycle();
    await waitFor(() => runsOf(app).some((x) => x.data.status === "done"));
    expect(runsOf(app)[0]!.data).toMatchObject({ result: "Hi there", model: expect.stringContaining("ChatGPT") });
    // Die CLI-Sitzung bekommt nur die Verbindungen dieses Laufs (/mcp?run=…). Daneben fragt der Chat von eben noch nach
    // seinem Titel, ohne Verbindungen (undefined), mal vor und mal nach dem Lauf: die Reihenfolge sagt nichts.
    expect(connectionsAsked.slice(asked).filter((c) => c !== undefined)).toEqual([{ run: runsOf(app)[0]!.id }]);
  });

  it("G1: nur die gewählte Serverroute streamt für den Owner, ohne den Schlüssel zu übertragen", async () => {
    const requests: string[] = [];
    const app = await startApp({
      nowMillis: () => 1_800_000_000_000, scheduleEvery: false,
      agentModels: store => new ServerAgents(store, {
        env: { BASED_OPENAI_API_KEY: "fixture-secret", BASED_AGENT_MODEL: "openai/mock" },
        fetch: async (_url, init) => {
          requests.push(String(init.body));
          return new Response('data: {"choices":[{"delta":{"content":"Grüße"}}]}\n\ndata: [DONE]\n\n', { headers: { "Content-Type": "text/event-stream" } });
        },
      }),
    });
    apps.push(app);
    const status = (await get(app.url + "/agents/v1/providers")).body;
    expect(status?.model).toEqual({ ready: true, source: "server", ref: "openai/mock" });
    expect(JSON.stringify(status)).not.toContain("fixture-secret");
    const endpoint = app.url + "/agents/v1/model";
    const request = { ref: "openai/other", messages: [], tools: [], maxTokens: 10 };
    expect((await post(endpoint, request, {})).status).toBe(401);
    expect((await post(endpoint, request)).status).toBe(409);
    expect((await post(endpoint, {})).status).toBe(400);
    const client = serverProvider({ url: app.url, token: TOKEN }, "openai/mock");
    const deltas: unknown[] = [];
    const result = await client.stream([{ role: "user", content: "Hello" }], {
      model: "mock", tools: [], maxTokens: 10, onEvent: event => deltas.push(event),
    });
    expect(deltas).toContainEqual({ type: "textDelta", text: "Grüße" });
    expect(result.message.content).toBe("Grüße");
    expect(requests).toHaveLength(1);
    expect(JSON.parse(requests[0]!)).toMatchObject({ model: "mock" });

    const images = [{ mimeType: "image/png" as const, data: "iVBORw0KGgoAAAANSUhEUg==" }];
    const picture = { role: "user" as const, content: "Which one?", images };
    const input = { ...request, ref: "openai/mock", messages: [picture] };
    expect((await post(endpoint, input)).status).toBe(400);
    expect((await post(endpoint + "-images", input, {})).status).toBe(401);
    for (const messages of [[], [picture, picture], [{ ...picture, images: [] }], [picture, { role: "user", content: "Later" }]]) {
      expect((await post(endpoint + "-images", { ...input, messages })).status).toBe(400);
    }
    expect(requests).toHaveLength(1);
    const answer = await client.stream([picture], { model: "mock", tools: [], maxTokens: 10 });
    expect(answer.message.content).toBe("Grüße");
    expect(JSON.parse(requests[1]!)).toMatchObject({ messages: [{ role: "user", content: [
      { type: "text", text: "Which one?" }, { type: "image_url", image_url: { url: "data:image/png;base64," + images[0]!.data } },
    ] }] });
    expect(JSON.stringify(answer)).not.toContain(images[0]!.data);
    app.sync.agentPolicy.set({ v: 1, execution: { providers: ["ollama"] } });
    expect((await post(endpoint, { ...request, ref: input.ref })).status).toBe(403);
    expect((await post(endpoint + "-images", input)).status).toBe(403);
    expect(requests).toHaveLength(2);
  });

  it.each([
    ["auf diesem Rechner", "http://127.0.0.1:11434/v1", 200],
    ["auf einem anderen Rechner", "https://ollama.example.test/v1", 403],
    ["in einem anderen Container", "http://ollama:11434/v1", 403],
  ])("Ollama %s: Das Budget des Workspace entfällt nur an einer Adresse dieses Rechners", async (_place, address, answer) => {
    const requests: string[] = [];
    const app = await startApp({
      nowMillis: () => 1_800_000_000_000, scheduleEvery: false,
      agentModels: store => new ServerAgents(store, {
        env: { BASED_OLLAMA_URL: address, BASED_AGENT_MODEL: "ollama/mock" },
        fetch: async (_url, init) => {
          requests.push(String(init.body));
          return new Response('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n', { headers: { "Content-Type": "text/event-stream" } });
        },
      }),
    });
    apps.push(app);
    const ask = () => post(app.url + "/agents/v1/model", { ref: "ollama/mock", messages: [{ role: "user", content: "Hello" }], tools: [], maxTokens: 10 });
    expect((await ask()).status).toBe(200);
    app.sync.agentPolicy.set({ v: 1, execution: { monthlyBudgetEUR: 1 } });
    expect((await ask()).status).toBe(answer);
    expect(requests).toHaveLength(answer === 200 ? 2 : 1);
  });

  it("der Hinweis für den Prompt-Cache kommt aus der App beim Anbieter an; Unsinn darin stört nicht", async () => {
    const requests: string[] = [];
    const app = await startApp({
      agentModels: store => new ServerAgents(store, {
        env: { BASED_ANTHROPIC_API_KEY: "fixture-secret", BASED_AGENT_MODEL: "anthropic/mock" },
        fetch: async (_url, init) => {
          requests.push(String(init.body));
          return new Response('event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":3,"cache_read_input_tokens":40}}}\n\nevent: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"Hi"}}\n\nevent: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n', { headers: { "Content-Type": "text/event-stream" } });
        },
      }),
    });
    apps.push(app);
    const messages = [{ role: "system" as const, content: "Fixed. Varies." }, { role: "user" as const, content: "Hello" }];
    const client = serverProvider({ url: app.url, token: TOKEN }, "anthropic/mock");
    const result = await client.stream(messages, { model: "mock", tools: [], maxTokens: 10, cache: { prefix: "Fixed." } });
    expect(result.usage).toEqual({ inputTokens: 43, outputTokens: 1, cacheReadTokens: 40 });
    const mark = { cache_control: { type: "ephemeral" } };
    expect(JSON.parse(requests[0]!)).toMatchObject({ system: [{ text: "Fixed.", ...mark }, { text: " Varies.", ...mark }], messages: [{ content: [{ text: "Hello", ...mark }] }] });
    for (const cache of [null, "x", { prefix: 5 }]) {
      expect((await post(app.url + "/agents/v1/model", { ref: "anthropic/mock", messages, tools: [], maxTokens: 10, cache })).status).toBe(200);
      expect(requests.at(-1)).not.toContain("cache_control");
    }
  });

  it("uses the signed-in subscription for an assigned task even with a server key", async () => {
    const { app, now } = await server({ claude: true, env: { BASED_ANTHROPIC_API_KEY: "fixture", BASED_ANTHROPIC_BASE_URL: "http://127.0.0.1:1" } });
    const store = app.sync.store;
    const agents = new AgentStore(store, () => now);
    agents.saveMain((d) => { d.permissions = { mode: "free", rules: "" }; });
    const db = createTaskTracker(store, { parent: "w" });
    const row = addRow(store, db.databaseID)!;
    store.setText(row, "hello");
    app.scheduler.start();
    setValue(store, row, db.properties.assignee, pv("person", [agentPerson(MAIN_AGENT_ID)]));
    await waitFor(() => runsOf(app).some((r) => r.data.endedAt !== undefined), 4000);
    expect(runsOf(app)[0]!.data).toMatchObject({ status: "done", taskRowID: row, result: expect.stringContaining(row), modelRef: "claude/auto" });
    expect(store.children("b:" + row)).toHaveLength(2);
  });

  it("uses the subscription for learning and recall in fresh sessions, only saving with permission", async () => {
    const { app, now } = await server({ claude: true });
    const agents = new AgentStore(app.sync.store, () => now);
    const agentID = agents.createAgent({ name: "Meetings", model: "claude/auto" }).id;
    const run = async (text: string) => {
      const run = agents.assign({ agentID }, said(text));
      await app.scheduler.cycle();
      await waitFor(() => agents.run(run.id)?.data.endedAt !== undefined, 4000);
      expect(agents.run(run.id)?.data).toMatchObject({ status: "done", modelRef: "claude/auto" });
      return agents.run(run.id)!.data.result;
    };
    const brain = new AgentBrain(app.sync.store);
    await run("learn-review-day");
    expect(brain.activeMemories()).toHaveLength(0);
    expect(await run("read-review-day")).toBe("Unknown");
    agents.saveMain(d => { d.permissions.rules = "allow based.remember"; });
    expect(await run("learn-review-day")).toBe("Noted.");
    expect(brain.activeMemories()).toMatchObject([{ by: agentID, title: "Weekly reviews are on Tuesday." }]);
    expect(await run("read-review-day")).toContain("Weekly reviews are on Tuesday.");
  });

  it("names an expired subscription and keeps the selected plan on retry", async () => {
    const { app, now } = await server({ claude: true, codex: "none" });
    const agents = new AgentStore(app.sync.store, () => now);
    const run = agents.assign({ agentID: agents.createAgent({ name: "Writer", model: "chatgpt/auto" }).id }, "hello");
    for (let i = 0; i < 2; i++) {
      if (i) agents.retryRun(run.id);
      await app.scheduler.cycle();
      await waitFor(() => agents.run(run.id)?.data.endedAt !== undefined, 4000);
      expect(agents.run(run.id)?.data).toMatchObject({ status: "failed", modelRef: "chatgpt/auto", result: expect.stringMatching(/expired.*codex login/i) });
    }
  });

  it("Claude-Abo: geplanter Lauf geht als Claude-Code-Sitzung durch und endet; die Sitzung wird danach geschlossen", async () => {
    const { app, now, coding } = await server({ claude: true, codex: "none" });
    expect(app.scheduler.executes).toBe(true);
    schedule(app, now, "44444444-4444-4444-8444-444444444441", "hello");
    expect(await app.scheduler.cycle()).toBe(1);
    await waitFor(() => runsOf(app).some((r) => r.data.status === "done" || r.data.status === "failed"));
    const run = runsOf(app)[0]!;
    expect(run.data).toMatchObject({ status: "done", result: "Hi there", model: "Claude Code" });
    await waitFor(() => coding.list().every((s) => s.state === "closed"));
  });

  it("die Verbindung einer Sitzung verrät nie das Haupt-Token; ihr eigenes gilt nur für ihr /mcp und endet mit ihr", async () => {
    const { app, coding } = await server({ claude: true, codex: "none", mcp: true });
    const view = await coding.create({ agentId: "claude", cwd: coding.roots[0]!, purpose: "chat", connections: { run: "r1" } });
    const say = async (text: string) => {
      const from = coding.get(view.id)!.eventCount;
      coding.prompt(view.id, text);
      await waitFor(() => coding.get(view.id)!.state === "idle");
      return (await coding.events(view.id, from, 0)).events.map((e) => (e.type === "text" ? e.text : "")).join("");
    };
    // Was das Modell sieht und ausgeben kann.
    const seen = await say("mcp-access");
    expect(seen).not.toContain(TOKEN);
    const { url, headers } = (JSON.parse(seen) as { url: string; headers: { name: string; value: string }[] }[])[0]!;
    const authorization = headers.find((h) => h.name === "Authorization")!.value;
    expect(authorization).toMatch(/^Bearer bds_/);
    expect(await say('mcp-call create_page {"title":"From the run"}')).toContain("From the run");

    const list = (to: string, extra: Record<string, string> = {}) => fetch(to, { method: "POST", headers: { Authorization: authorization, "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...extra }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }).then((r) => r.status);
    expect(await list(url)).toBe(200);
    // Andere Parameter (fremder Lauf, alle Verbindungen), über einen Proxy von außen, andere Routen: nein.
    for (const other of [url.replace("run=r1", "run=r2"), url.replace("run=r1", "connections=chat"), `${app.url}/mcp`]) expect(await list(other), other).toBe(401);
    expect(await list(url, { "X-Forwarded-For": "203.0.113.9" })).toBe(401);
    for (const path of ["/members/v1", "/server/info", "/devices", "/contacts/v1/phone", "/coding/sessions"]) expect((await fetch(app.url + path, { headers: { Authorization: authorization } })).status, path).toBe(401);
    coding.close(view.id);
    expect(await list(url)).toBe(401);
  });

  it("nur ChatGPT angemeldet: Codex übernimmt als Standard; Zustand nennt beide Abos und alle Key-Anbieter", async () => {
    const { app, now } = await server({ claude: false, codex: "chatgpt" });
    const r = await get(`${app.url}/agents/v1/providers`);
    expect(r.status).toBe(200);
    const list = r.body!.providers as ServerProviderStatus[];
    expect(r.body!.executes).toBe(true);
    expect(list.find((p) => p.id === "claude")).toMatchObject({ kind: "plan", ready: false, fix: "claude", isDefault: false });
    expect(list.find((p) => p.id === "chatgpt")).toMatchObject({ kind: "plan", ready: true, isDefault: true, subscription: true });
    expect(list.find((p) => p.id === "claude")).not.toHaveProperty("subscription");
    expect(list.filter((p) => p.kind === "key").map((p) => p.id)).toEqual(["anthropic", "openai", "google", "mistral", "xai", "deepseek", "groq", "openrouter", "ollama", "compatible"]);
    expect(list.filter((p) => p.kind === "key").every((p) => !p.ready)).toBe(true);
    expect(JSON.stringify(r.body)).not.toMatch(/sk-/);
    schedule(app, now, "44444444-4444-4444-8444-444444444442", "hello");
    await app.scheduler.cycle();
    await waitFor(() => runsOf(app).some((x) => x.data.status === "done" || x.data.status === "failed"));
    expect(runsOf(app)[0]!.data).toMatchObject({ status: "done", result: "Hi there" });
    expect(runsOf(app)[0]!.data.model).toContain("ChatGPT");
  });

  it("niemand angemeldet: der Lauf scheitert mit dem Satz, was zu tun ist (kein ewiges Warten)", async () => {
    const { app, now } = await server({ claude: false, codex: "none" });
    expect((await get(app.url + "/agents/v1/providers")).body?.model).toEqual({
      ready: false, fix: expect.stringContaining("docker compose exec based claude"),
    });
    schedule(app, now, "44444444-4444-4444-8444-444444444443", "hello");
    await app.scheduler.cycle();
    // Ein zweiter Blick nach fünf Minuten (recovery.ts), der Grund steht schon am wartenden Lauf.
    await waitFor(() => runsOf(app)[0]?.data.retryAt !== undefined, 4000);
    expect(runsOf(app)[0]!.data).toMatchObject({ status: "queued", autoRetries: 1, result: expect.stringContaining("log in with your Claude account") });
    new AgentStore(app.sync.store, () => now).updateRun(runsOf(app)[0]!.id, { status: "queued" });
    await app.scheduler.cycle();
    await waitFor(() => runsOf(app).some((x) => x.data.status === "failed"), 4000);
    expect(runsOf(app)[0]!.data.result).toContain("log in with your Claude account");
  });

  it("weitere CLIs (Gemini, Goose …): ein Agent mit Modell „gemini/auto“ läuft über die Gemini-CLI; nicht installierte melden das", async () => {
    const { app, now } = await server({ claude: true, codex: "none" });
    const agents = new AgentStore(app.sync.store, () => now);
    agents.saveMain((d) => { d.permissions = { mode: "free", rules: "" }; });
    agents.createRun({ kind: "schedule", status: "queued", agentID: MAIN_AGENT_ID, title: "G", instructions: "hello", model: "gemini/auto" });
    agents.createRun({ kind: "schedule", status: "queued", agentID: MAIN_AGENT_ID, title: "X", instructions: "hello", model: "goose/auto" });
    await app.scheduler.cycle();
    await waitFor(() => runsOf(app).every((x) => x.data.status === "done" || x.data.status === "failed"));
    expect(runsOf(app).find((r) => r.name === "G")!.data).toMatchObject({ status: "done", result: "Hi there", model: "gemini" });
    expect(runsOf(app).find((r) => r.name === "X")!.data).toMatchObject({ status: "failed" });
    expect(runsOf(app).find((r) => r.name === "X")!.data.result).toContain("not installed");
    const list = (await get(`${app.url}/agents/v1/providers`)).body!.providers as ServerProviderStatus[];
    expect(list.find((p) => p.id === "gemini")).toMatchObject({ kind: "plan", ready: true });
    // Based sieht bei diesen Programmen kein Konto, also auch kein Abo.
    expect(list.find((p) => p.id === "gemini")).not.toHaveProperty("subscription");
    expect(list.find((p) => p.id === "goose")).toMatchObject({ kind: "plan", ready: false });
  });

  it("API-Keys: Modell des Laufs wählt den Anbieter; Standard, Low-Modell, fehlendes Modell; kein Schlüssel im Zustand", async () => {
    const store = new WorkspaceStore({ node: "k", persistence: new MemoryPersistence() });
    const policy = { mode: "free" as const };
    const label = async (a: ServerAgents, req: { model?: string; forceLow?: boolean }) => ((await a.engine()({ policy, ...req })) as { label: string } | undefined)?.label;
    const a = new ServerAgents(store, { env: { BASED_ANTHROPIC_API_KEY: "sk-ant-secret", BASED_OPENAI_API_KEY: "sk-secret", BASED_MISTRAL_API_KEY: "m", BASED_OLLAMA_URL: "http://127.0.0.1:11434/v1", BASED_AGENT_MODEL: "claude-sonnet-5", BASED_AGENT_LOW_MODEL: "claude-haiku-5" } });
    expect(a.configured).toBe(true);
    expect(await label(a, {})).toContain("claude-sonnet-5");
    expect(await label(a, { forceLow: true })).toContain("claude-haiku-5");
    expect(await label(a, { forceLow: true, model: "anthropic/claude-opus-5" })).toContain("claude-opus-5");
    expect(await label(a, { model: "anthropic/claude-opus-5" })).toContain("claude-opus-5");
    expect(await label(a, { model: "claude-opus-5" })).toContain("claude-opus-5");
    expect(await label(a, { model: "openai/gpt-x" })).toContain("gpt-x");
    expect(await label(a, { model: "mistral/mistral-large" })).toContain("mistral-large");
    expect(await label(a, { model: "ollama/llama" })).toContain("llama");
    // Auch Hilfsanfragen ohne Laufkennung behalten die ausdrückliche Wahl.
    await expect(label(a, { model: "groq/x" })).rejects.toThrow("unavailable");
    await expect(label(a, { model: "claude/auto" })).rejects.toThrow("unavailable");
    const status = await a.status();
    expect(status.filter((p) => p.ready).map((p) => p.id)).toEqual(["anthropic", "openai", "mistral", "ollama"]);
    expect(status.find((p) => p.isDefault)?.id).toBe("anthropic");
    expect(status.find((p) => p.id === "claude")).toMatchObject({ ready: false });
    expect(JSON.stringify(status)).not.toContain("secret");
    // Preis und Grenzen stammen aus der neuesten gültigen mitgelieferten Katalogfassung.
    const priced = new ServerAgents(store, { env: { BASED_ANTHROPIC_API_KEY: "k", BASED_AGENT_MODEL: "claude-opus-5-6" } });
    expect((await priced.status()).find((p) => p.id === "anthropic")?.details).toEqual([expect.objectContaining({
      model: "claude-opus-5-6", access: "api", contextTokens: 1000000, version: MODEL_CATALOG.version,
      estimate: { input: 4, output: 20, cachedInput: 0.2, currency: "USD", unit: "millionTokens" },
    })]);
    // Ollama gilt nur an einer Adresse dieses Rechners als lokal, der Name des Anbieters belegt nichts.
    const ollama = async (address: string, model = "llama") =>
      (await new ServerAgents(store, { env: { BASED_OLLAMA_URL: address, BASED_AGENT_MODEL: "ollama/" + model } }).status()).find((p) => p.id === "ollama")!;
    expect(await ollama("http://127.0.0.1:11434/v1")).toMatchObject({ ready: true, local: true, details: [{ model: "llama", access: "local" }] });
    for (const address of ["https://ollama.example.test/v1", "http://ollama:11434/v1"]) {
      const row = await ollama(address);
      expect(row, address).toMatchObject({ ready: true, details: [{ model: "llama", access: "api", estimate: null }] });
      expect(row, address).not.toHaveProperty("local");
    }
    // Ein Cloud-Modell von Ollama rechnet auch hinter der lokalen Adresse woanders.
    expect(await ollama("http://127.0.0.1:11434/v1", "llama:120b-cloud")).toMatchObject({ local: true, details: [{ access: "api", estimate: null }] });
    // Hinter einem kompatiblen Server kann auch lokal ein bezahlter Dienst stehen.
    const compatible = new ServerAgents(store, { env: { BASED_COMPATIBLE_URL: "http://127.0.0.1:1234/v1", BASED_AGENT_MODEL: "compatible/llama" } });
    const own = (await compatible.status()).find((p) => p.id === "compatible")!;
    expect(own).toMatchObject({ ready: true, details: [{ access: "api", estimate: null }] });
    expect(own).not.toHaveProperty("local");
    // Standard über einen anderen Anbieter
    const b = new ServerAgents(store, { env: { BASED_OPENAI_API_KEY: "k", BASED_AGENT_MODEL: "openai/gpt-y" } });
    expect(await label(b, {})).toContain("gpt-y");
    // Key ohne Modell: nichts zu raten
    const c = new ServerAgents(store, { env: { BASED_GROQ_API_KEY: "k" } });
    expect(await label(c, {})).toBeUndefined();
    expect(new ServerAgents(store, { env: {} }).configured).toBe(false);
  });
});
