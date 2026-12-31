// BSD-159: ChatController gegen den echten ChatHost auf einem In-Memory-Store (ohne Worker, ohne DOM).
import { MemoryPersistence, WorkspaceStore, attachSearchIndex, plainText, type JSONValue } from "@based/core";
import { ScriptedEngine, type ChatMeta, type ScriptStep, type StoredChatEvent } from "@based/brain";
import { describe, expect, it, vi } from "vitest";
import { ChatHost, type ChatLoaded, type ToolCatalog } from "../worker/chat.js";
import { AiConfig } from "./aiConfig.js";
import { ChatController, cleanTitle, type ChatBackend } from "./controller.js";
import { memoryKV, SecretStore } from "../shell/secrets.js";

function setup(turns: ScriptStep[][]) {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const search = attachSearchIndex(store);
  const host = new ChatHost(store, () => search.index);
  const call = <T>(a: Parameters<ChatHost["handle"]>[0]) => Promise.resolve(host.handle(a)).then((r) => structuredClone(r) as T);
  const backend: ChatBackend = {
    chatList: () => call({ op: "list" }),
    chatCreate: (title) => call(title ? { op: "create", title } : { op: "create" }),
    chatLoad: (id) => call<ChatLoaded>({ op: "load", id }),
    chatSave: (id, base, events: StoredChatEvent[], meta?: ChatMeta, expectedEvents?: number, revision?: string) => call({ op: "save", id, base, events, ...(meta ? { meta } : {}), ...(expectedEvents !== undefined ? { expectedEvents } : {}), ...(revision ? { revision } : {}) }),
    chatDelete: (id) => call({ op: "delete", id }),
    chatToolSpecs: () => call<ToolCatalog>({ op: "toolSpecs" }),
    chatTool: (name, input: JSONValue) => call({ op: "tool", name, input }),
  };
  const c = new ChatController({ backend, saveEveryMs: 1 });
  let n = 0;
  c.setEngineFactory((ctx) => new ScriptedEngine({ script: turns[Math.min(n++, turns.length - 1)]!, tools: ctx.tools, policy: ctx.policy }));
  const idle = async () => {
    for (let i = 0; i < 200 && (c.getState().running || c.getState().waiting.length > 0); i++) await new Promise((r) => setTimeout(r, 2));
    await new Promise((r) => setTimeout(r, 5));
  };
  return { store, host, c, idle, backend };
}

const until = async (ok: () => boolean) => {
  for (let i = 0; i < 500 && !ok(); i++) await new Promise((r) => setTimeout(r, 2));
  expect(ok()).toBe(true);
};

describe("ChatController", () => {
  it("stops a subscription turn before engine creation if the page cannot be confirmed", async () => {
    const { backend } = setup([]);
    const config = new AiConfig({ storage: { getItem: () => null, setItem: () => undefined },
      secrets: () => new SecretStore(memoryKV()), server: () => ({ url: "http://127.0.0.1:1", token: "test" }) });
    config.setChatGPT(true);
    const engine = vi.spyOn(config, "engine").mockRejectedValue(new Error("Unexpected request"));
    const syncPages = vi.fn(async () => { throw new Error("Page not synced"); });
    const chat = new ChatController({ backend, config, syncPages, saveEveryMs: 1 });
    chat.hooks = { about: () => ({ key: "page:new", label: "Same title" }) };
    chat.send("Read this page");
    await until(() => chat.getState().events.some(e => e.type === "failed"));
    expect(syncPages).toHaveBeenCalledWith("page:new", "Read this page", expect.any(AbortSignal));
    expect(engine).not.toHaveBeenCalled();
  });

  it("Retry schreibt den gescheiterten Versuch an derselben Stelle neu, statt die Frage zu verdoppeln", async () => {
    const { host, c, idle } = setup([[{ text: "One." }], [{ fail: "Failed to fetch" }], [{ text: "Two." }]]);
    c.send("first");
    await idle();
    c.send("second");
    await idle();
    expect(c.getState().events.at(-1)?.type).toBe("failed");
    await c.retry();
    await idle();
    const saved = host.chats.load(c.getState().chatID!);
    expect(saved.filter((e) => e.type === "userMessage").map((e) => (e as { text: string }).text)).toEqual(["first", "second"]);
    expect(saved.some((e) => e.type === "failed")).toBe(false);
    expect(c.answerText(2)).toBe("Two.");
  });

  it("eine wartende Nachricht behält, was beim Senden offen war, und ein neuer Versuch auch", async () => {
    const { c, idle } = setup([[{ text: "One." }], [{ text: "Two." }], [{ text: "Again." }]]);
    let open = { key: "page:a", label: "Page “A”", prompt: "A is open" };
    const asked: unknown[] = [];
    c.hooks = { about: () => open, prepare: async (text, ctx) => { asked.push([text, ctx.about]); return undefined; } };
    c.send("first");
    c.send("second");
    open = { key: "mail:b", label: "Mail “B”", prompt: "B is open" };
    await idle();
    await c.rewrite(2, "again");
    await idle();
    const about = { key: "page:a", label: "Page “A”" };
    expect(asked).toEqual([["first", { ...about, prompt: "A is open" }], ["second", { ...about, prompt: "A is open" }], ["second", about]]);
    expect(c.getState().events.filter((e) => e.type === "userMessage").map((e) => (e as { about?: unknown }).about)).toEqual([about, about]);
  });

  it("steht der Strom still, ist das letzte Stück trotzdem zu sehen", async () => {
    const { c } = setup([[{ event: { type: "textDelta", text: "Hel" } }, { event: { type: "textDelta", text: "lo" } }, { hold: true }]]);
    c.send("hi");
    await until(() => c.getState().events.filter((e) => e.type === "textDelta").length === 2);
    c.stop();
  });

  it("Werkzeuge, die erst beim Senden geladen werden, hat schon die erste Nachricht", async () => {
    const { c, idle } = setup([[{ tool: "late_lookup", input: {} }, { text: "Done." }]]);
    let loaded = false;
    c.hooks = {
      prepare: async () => { await new Promise((r) => setTimeout(r, 5)); loaded = true; return undefined; },
      tools: () => (loaded ? {
        specs: [{ name: "late_lookup", description: "x", inputSchema: { type: "object" } }], isWrite: () => false,
        call: async () => ({ text: "found", isError: false }),
      } : undefined),
    };
    c.send("look it up");
    await idle();
    expect(c.getState().events.find((e) => e.type === "toolResult")).toMatchObject({ output: "found", isError: false });
  });

  it("scheitert die Vorbereitung (Schwärzen), geht nichts ans Modell, und Retry schickt die Nachricht", async () => {
    const { c, idle } = setup([[{ text: "Hello." }]]);
    let broken = true, asked = 0;
    c.hooks = { prepare: async () => { if (broken) throw new Error("Worker stopped"); asked += 1; return {}; } };
    c.send("private");
    await idle();
    expect(c.getState().events.map((e) => e.type)).toEqual(["userMessage", "failed"]);
    expect(c.getState().events.at(-1)).toMatchObject({ message: "Based couldn't prepare this message, so nothing was sent. Worker stopped" });
    broken = false;
    await c.retry();
    await idle();
    expect([asked, c.answerText(1)]).toEqual([1, "Hello."]);
  });

  it("viel Text auf einmal zeichnet die Antwort nicht für jedes Stück neu, und nichts fehlt", async () => {
    const long = "A sentence of the answer. ".repeat(400);
    const { c, idle } = setup([[{ text: long }]]);
    let shown = 0, last: unknown;
    c.subscribe(() => { const { events } = c.getState(); if (events !== last) shown += 1; last = events; });
    c.send("write a lot");
    await idle();
    expect(c.answerText(1)).toBe(long.trim());
    expect(shown).toBeLessThan(40);
  });

  it("Retry gilt auch, solange der gescheiterte Versuch noch gespeichert wird", async () => {
    const { c, idle } = setup([[{ fail: "overloaded" }], [{ text: "Here you go." }]]);
    let retried: Promise<void> | undefined;
    const off = c.subscribe(() => {
      if (!retried && c.getState().running && c.getState().events.at(-1)?.type === "failed") retried = c.retry();
    });
    c.send("hello");
    await idle();
    off();
    expect(retried).toBeDefined();
    await retried;
    await idle();
    expect(c.answerText(1)).toBe("Here you go.");
    expect(c.getState().events.filter((e) => e.type === "userMessage")).toHaveLength(1);
  });

  it("Regenerate an der zweiten Frage ersetzt auch die gespeicherte Antwort", async () => {
    const { host, c, idle } = setup([[{ text: "A fairly long first answer in pieces." }], [{ text: "Another long answer in pieces." }], [{ text: "New." }]]);
    c.send("first");
    await idle();
    c.send("second");
    await idle();
    await c.rewrite(2, "again");
    await idle();
    const saved = host.chats.load(c.getState().chatID!);
    expect(saved.filter((e) => e.type === "userMessage")).toHaveLength(2);
    expect(saved.filter((e) => e.type === "text").map((e) => (e as { text: string }).text)).toEqual(["A fairly long first answer in pieces.", "New."]);
  });

  it("Retry behält einen Versuch, der schon etwas getan hat", async () => {
    const { c, idle } = setup([[{ tool: "list_trash", input: {} }, { fail: "overloaded" }], [{ text: "Done." }]]);
    c.send("look");
    await idle();
    await c.retry();
    await idle();
    expect(c.getState().events.filter((e) => e.type === "userMessage")).toHaveLength(2);
    expect(c.getState().events.some((e) => e.type === "toolResult")).toBe(true);
  });

  it("Löschen beendet die laufende Antwort und gibt den Schritt zurück, der den Chat zurückholt", async () => {
    const { store, host, c, idle } = setup([[{ text: "Creating." }, { tool: "create_page", input: { title: "Trip", markdown: "- a" } }, { text: "Done." }]]);
    c.send("make a trip page");
    for (let i = 0; i < 100 && c.getState().approvals.length === 0; i++) await new Promise((r) => setTimeout(r, 2));
    c.send("and then");
    const id = c.getState().chatID!;
    const { step, open } = await c.remove(id);
    await idle();
    expect(open).toBe(true);
    expect(c.getState()).toMatchObject({ chatID: undefined, running: false, waiting: [], error: undefined, approvals: [] });
    expect(host.chats.list()).toEqual([]);
    expect([...store.blocks.values()].some((b) => plainText(b.text) === "Trip")).toBe(false);
    expect(store.undoStep(Number(step!.split(":")[1])).applied).toBeGreaterThan(0);
    await c.open(id);
    expect(c.getState().events[0]).toMatchObject({ type: "userMessage", text: "make a trip page" });
  });

  it("Turn mit Werkzeug und Freigabe: Seite entsteht, Transkript gespeichert, zweiter Turn hängt richtig an", async () => {
    const { store, host, c, idle } = setup([
      [{ text: "Creating." }, { tool: "create_page", input: { title: "Trip", markdown: "- a" } }, { text: "Done." }],
      [{ text: "Second." }],
    ]);
    c.send("make a trip page");
    for (let i = 0; i < 100 && c.getState().approvals.length === 0; i++) await new Promise((r) => setTimeout(r, 2));
    const [a] = c.getState().approvals;
    expect(a?.call.name).toBe("create_page");
    expect([...store.blocks.values()].some((b) => plainText(b.text) === "Trip")).toBe(false);
    c.answer(a!.key, true);
    await idle();
    expect([...store.blocks.values()].some((b) => plainText(b.text) === "Trip")).toBe(true);
    c.send("again");
    await idle();
    const id = c.getState().chatID!;
    const saved = host.chats.load(id);
    expect(saved.filter((e) => e.type === "userMessage").map((e) => (e as { text: string }).text)).toEqual(["make a trip page", "again"]);
    expect(saved.filter((e) => e.type === "textDelta"), "fertige Turns werden verdichtet gespeichert").toEqual([]);
    expect(saved.filter((e) => e.type === "result")).toHaveLength(2);
    expect(host.chats.get(id)?.title).toBe("make a trip page");
    // neu öffnen: gleicher Verlauf
    c.newChat();
    await c.open(id);
    expect(c.getState().events).toEqual(saved);
  });

  it("Ablehnen schreibt nichts; ohne Modell: Hinweis statt Absturz", async () => {
    const { store, c, idle } = setup([[{ tool: "create_page", input: { title: "No" } }]]);
    const before = store.blocks.size;
    c.send("x");
    for (let i = 0; i < 100 && c.getState().approvals.length === 0; i++) await new Promise((r) => setTimeout(r, 2));
    c.answer(c.getState().approvals[0]!.key, false);
    await idle();
    expect(store.blocks.size - before, "nur Chat + Segment").toBe(2);
    c.setEngineFactory(undefined);
    expect(c.getState().ready).toBe(false);
    c.send("y");
    await idle();
    const last = c.getState().events.at(-1);
    expect(last).toMatchObject({ type: "failed" });
  });
});

describe("AiConfig", () => {
  it("BSD-242: Low/Auto/High wählt das Modell je Aufgabe; genaue Wahl schaltet es aus; alte Einstellungen lesbar", async () => {
    const local = new Map<string, string>();
    const storage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) };
    const secrets = new SecretStore(memoryKV());
    const cfg = new AiConfig({ storage, secrets: () => secrets });
    cfg.setProvider("anthropic", { models: ["claude-haiku-4-5", "claude-sonnet-4-5", "claude-opus-4-1"] });
    await cfg.setKey("anthropic", "sk-x");
    cfg.setModel("anthropic/claude-sonnet-4-5");
    expect(cfg.modelFor({ text: "hi" }).choice?.ref).toBe("anthropic/claude-sonnet-4-5"); // ohne Stufe: gewähltes Modell
    // BSD-392: Agent-Budget ab 80 % → Low, auch ohne eingestellte Stufe; Begründung im Routing-Text
    const forced = cfg.modelFor({ text: "Tell me something about the history of cats" }, { forceLow: true });
    expect(forced.choice?.ref).toBe("anthropic/claude-haiku-4-5");
    expect(forced.route?.reason).toContain("budget exceeded → Low");
    cfg.setCompute("low");
    const low = cfg.modelFor({ text: "Tell me something about the history of cats" });
    expect(low.route?.level).toBe("low");
    expect(low.choice?.ref).toBe("anthropic/claude-haiku-4-5");
    cfg.setCompute("high");
    expect(cfg.modelFor({ text: "Tell me something about the history of cats" }).choice?.ref).toBe("anthropic/claude-opus-4-1");
    // Code-Aufgabe: auch bei Low mindestens das mittlere Modell (Route „code“)
    cfg.setCompute("low");
    expect(cfg.modelFor({ text: "Fix the failing test in src/app.ts" }).choice?.ref).toBe("anthropic/claude-sonnet-4-5");
    cfg.setCompute("high");
    // übersteht Neuladen
    const again = new AiConfig({ storage, secrets: () => secrets });
    await again.load();
    expect(again.getState().settings.compute).toBe("high");
    // genaue Wahl gewinnt
    again.setModel("anthropic/claude-sonnet-4-5");
    expect(again.getState().settings.compute).toBeUndefined();
    expect(again.modelFor({ text: "x" }).route).toBeUndefined();
  });

  it("Schlüssel nur verschlüsselt, Modelle frei eintragbar, aktives Modell", async () => {
    const kv = memoryKV();
    const local = new Map<string, string>();
    const storage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) };
    const secrets = new SecretStore(kv);
    const cfg = new AiConfig({ storage, secrets: () => secrets });
    expect(cfg.activeModel()).toBeUndefined();
    cfg.setProvider("anthropic", { models: ["model-x"] });
    expect(cfg.models()).toEqual([{ ref: "anthropic/model-x", kind: "anthropic", model: "model-x", usable: false }]);
    await cfg.setKey("anthropic", "sk-secret-value");
    expect(cfg.activeModel()?.ref).toBe("anthropic/model-x");
    expect([...local.values()].join()).not.toContain("sk-secret-value");
    expect(JSON.stringify([...kv.map.entries()].map(([k, v]) => [k, v instanceof Object && "data" in v ? "sealed" : v]))).not.toContain("sk-secret-value");
    expect(await cfg.key("anthropic")).toBe("sk-secret-value");
    cfg.setProvider("ollama", { models: ["llama"] });
    cfg.setModel("ollama/llama");
    expect(cfg.activeModel()?.ref).toBe("ollama/llama");
    const again = new AiConfig({ storage, secrets: () => secrets });
    await again.load();
    expect(again.getState().hasKey.anthropic).toBe(true);
    expect(again.activeModel()?.ref).toBe("ollama/llama");
    // kein Netz beim Bauen des Anbieters
    const calls: string[] = [];
    const p = await again.provider(again.activeModel()!, { fetch: (async (u: string) => { calls.push(u); return new Response(""); }) as typeof fetch });
    expect(p.id).toBe("ollama");
    expect(calls).toEqual([]);
    await again.setKey("anthropic", undefined);
    expect(await again.key("anthropic")).toBeUndefined();
  });

  it("BSD-257: ChatGPT über Codex – alte Einstellungen lesbar, nur mit Server nutzbar, Engine statt Anbieter", async () => {
    const local = new Map<string, string>();
    // Stand vor BSD-257: ohne „chatgpt“-Eintrag
    local.set("based.ai", JSON.stringify({ v: 1, providers: { anthropic: { baseURL: "https://api.anthropic.com", models: ["m"] } }, model: "anthropic/m", permission: "free" }));
    const storage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) };
    const secrets = new SecretStore(memoryKV());
    const conn: { server?: { url: string; token: string } } = {};
    const cfg = new AiConfig({ storage, secrets: () => secrets, server: () => conn.server });
    expect(cfg.getState().settings.permission).toBe("free");
    expect(cfg.getState().settings.providers.chatgpt.models).toEqual([]);
    cfg.setChatGPT(true);
    expect(cfg.models().filter((m) => m.kind === "chatgpt")).toEqual([
      { ref: "chatgpt/auto", kind: "chatgpt", model: "auto", usable: false },
      { ref: "chatgpt/low", kind: "chatgpt", model: "low", usable: false },
      { ref: "chatgpt/high", kind: "chatgpt", model: "high", usable: false },
    ]);
    conn.server = { url: "http://127.0.0.1:1", token: "t" };
    expect(cfg.activeModel()?.ref).toBe("chatgpt/auto");
    await expect(cfg.provider(cfg.activeModel()!)).rejects.toThrow(/Codex/);
    const calls: string[] = [];
    const e = await cfg.engine(cfg.models().find((m) => m.ref === "chatgpt/high")!, { fetch: (async (u: string) => { calls.push(u); return new Response(""); }) as typeof fetch });
    expect(e.label).toBe("ChatGPT (Codex, high)");
    expect(calls).toEqual([]);
    // unbekannte Stufen fallen beim Laden weg
    local.clear(); // Simulate a fresh device with only the legacy entry.
    local.set("based.ai", JSON.stringify({ v: 1, providers: { chatgpt: { baseURL: "", models: ["auto", "gpt-9"] } }, permission: "ask" }));
    expect(new AiConfig({ storage, secrets: () => secrets }).getState().settings.providers.chatgpt.models).toEqual(["auto"]);
    cfg.setChatGPT(false);
    expect(cfg.models().some((m) => m.kind === "chatgpt")).toBe(false);
  });

  it("Claude-Abo über Claude Code – nur mit Server nutzbar, Engine statt Anbieter, eigene Sitzung je Chat", async () => {
    const local = new Map<string, string>();
    local.set("based.ai", JSON.stringify({ v: 1, providers: { claude: { baseURL: "", models: ["auto", "opus-9"] } }, permission: "ask" }));
    const storage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) };
    const secrets = new SecretStore(memoryKV());
    const conn: { server?: { url: string; token: string } } = {};
    const cfg = new AiConfig({ storage, secrets: () => secrets, server: () => conn.server });
    // unbekannte Namen fallen beim Laden weg
    expect(cfg.getState().settings.providers.claude.models).toEqual(["auto"]);
    cfg.setClaudePlan(true);
    expect(cfg.models().filter((m) => m.kind === "claude")).toEqual([{ ref: "claude/auto", kind: "claude", model: "auto", usable: false }]);
    expect(cfg.activeModel()).toBeUndefined();
    conn.server = { url: "http://127.0.0.1:1", token: "t" };
    expect(cfg.activeModel()?.ref).toBe("claude/auto");
    await expect(cfg.provider(cfg.activeModel()!)).rejects.toThrow(/Claude Code/);
    const calls: string[] = [];
    const e = await cfg.engine(cfg.activeModel()!, { fetch: (async (u: string) => { calls.push(u); return new Response(""); }) as typeof fetch });
    expect(e.label).toBe("Claude plan (Claude Code)");
    expect(calls).toEqual([]);
    // Low/Auto/High wählt nur unter API-Modellen
    cfg.setCompute("auto");
    expect(cfg.modelFor({ text: "hi" }).choice?.ref).toBe("claude/auto");
    cfg.setClaudePlan(false);
    expect(cfg.models().some((m) => m.kind === "claude")).toBe(false);
  });
  it("Mac-Test 12.12.: ein auf dem Server angemeldetes Abo wird einmal das Modell der App, solange keins eingerichtet ist", () => {
    const local = new Map<string, string>();
    const storage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) };
    const secrets = new SecretStore(memoryKV());
    const cfg = new AiConfig({ storage, secrets: () => secrets, server: () => ({ url: "http://127.0.0.1:1", token: "t" }) });
    expect(cfg.activeModel()).toBeUndefined();
    expect(cfg.adoptServerPlan([{ id: "gemini", ready: true }], storage)).toBeUndefined();
    expect(cfg.adoptServerPlan([{ id: "chatgpt", ready: true }, { id: "claude", ready: true }], storage)).toBe("claude");
    expect(cfg.activeModel()?.ref).toBe("claude/auto");
    // abgeschaltet: wird nicht wieder untergeschoben
    cfg.setClaudePlan(false);
    expect(cfg.adoptServerPlan([{ id: "claude", ready: true }], storage)).toBeUndefined();
    expect(cfg.activeModel()).toBeUndefined();
  });
});

it("continues from just the selected comparison answer and rejects a stale choice", async () => {
  const { c, backend, idle } = setup([[{ text: "Next" }]]);
  const answer = { model: "compatible/second", text: "Chosen", usage: [], ms: 1 };
  const id = await c.acceptComparison(undefined, "Compare", answer);
  await expect(c.acceptComparison(undefined, "Again", answer)).rejects.toThrow("conversation changed");
  c.send("Continue");
  await idle();
  const events = (await backend.chatLoad(id)).events;
  expect(events.filter(e => e.type === "text" || e.type === "userMessage").map(e => e.text)).toEqual(["Compare", "Chosen", "Continue", "Next"]);
});

describe("Mehrere Chats gleichzeitig (24.12.2026)", () => {
  it("eine laufende Antwort geht weiter, auch die wartende Nachricht; zurück im Chat steht der Stand da", async () => {
    const { c, host, idle } = setup([[{ text: "One. " }, { hold: true }], [{ text: "Other." }], [{ text: "Queued answer." }]]);
    c.send("first");
    await until(() => c.getState().events.some((e) => e.type === "text"));
    const first = c.getState().chatID!;
    c.send("queued");
    c.newChat();
    expect(c.getState()).toMatchObject({ running: false, waiting: [], events: [], active: { [first]: "running" } });
    c.send("second chat");
    await idle();
    const second = c.getState().chatID!;
    expect(second).not.toBe(first);
    expect(c.answerText(1)).toBe("Other.");
    await c.open(first);
    expect(c.getState()).toMatchObject({ running: true, loading: false });
    expect(c.getState().waiting).toHaveLength(1);
    expect(c.answerText(1)).toBe("One.");
    c.stop();
    await idle();
    expect(c.answerText(2)).toBe("Queued answer.");
    expect(c.getState().active).toEqual({});
    expect(host.chats.load(first).filter((e) => e.type === "userMessage")).toHaveLength(2);
    expect(host.chats.load(second).filter((e) => e.type === "userMessage")).toHaveLength(1);
  });

  it("eine Freigabe im verlassenen Chat bleibt dort offen und lässt sich nach der Rückkehr beantworten", async () => {
    const { c, store, idle } = setup([[{ tool: "create_page", input: { title: "From chat one", markdown: "x" } }, { text: "Done." }]]);
    c.send("make a page");
    await until(() => c.getState().approvals.length === 1);
    const first = c.getState().chatID!;
    c.newChat();
    expect(c.getState().approvals).toEqual([]);
    expect(c.getState().active).toEqual({ [first]: "needs" });
    await c.open(first);
    expect(c.getState().approvals).toHaveLength(1);
    c.answer(c.getState().approvals[0]!.key, true);
    await idle();
    expect(c.answerText(1)).toBe("Done.");
    expect([...store.blocks.values()].some((b) => plainText(b.text) === "From chat one")).toBe(true);
  });

  it("Löschen beendet die Antwort im verlassenen Chat", async () => {
    const { c, host } = setup([[{ text: "One." }, { hold: true }]]);
    c.send("first");
    await until(() => c.getState().events.some((e) => e.type === "text"));
    const first = c.getState().chatID!;
    c.newChat();
    await c.remove(first);
    await new Promise((r) => setTimeout(r, 20));
    expect(host.chats.get(first)).toBeUndefined();
    expect(c.getState()).toMatchObject({ active: {}, error: undefined });
  });
});

describe("Chatwechsel, während in den Chat geschrieben wird", () => {
  const types = (events: readonly StoredChatEvent[]) => events.map((e) => e.type === "userMessage" ? (e as { text: string }).text : e.type);
  /** Zwei Chats „A“ und „B“, A ist offen. */
  async function two(turns: ScriptStep[][] = [[{ text: "A1" }], [{ text: "B1" }], [{ text: "A2" }]]) {
    const s = setup(turns);
    s.c.send("chat A");
    await s.idle();
    const a = s.c.getState().chatID!;
    s.c.newChat();
    s.c.send("chat B");
    await s.idle();
    const b = s.c.getState().chatID!;
    await s.c.open(a);
    const before = structuredClone(s.host.chats.load(b));
    return { ...s, a, b, before };
  }
  const slow = (backend: ChatBackend) => {
    const load = backend.chatLoad;
    backend.chatLoad = async (id) => { await new Promise((r) => setTimeout(r, 20)); return load(id); };
  };

  it("eine bearbeitete Nachricht geht in ihren eigenen Chat", async () => {
    const { c, host, backend, a, b, before } = await two();
    c.edit(1);
    slow(backend);
    c.send("edited A");
    await c.open(b);
    await until(() => types(host.chats.load(a)).join(" ").match(/^edited A .*result/) !== null);
    expect(types(host.chats.load(a)).filter((t) => t.includes("A"))).toEqual(["edited A"]);
    expect(host.chats.load(b)).toEqual(before);
    expect(types(c.getState().events)[0]).toBe("chat B");
  });

  it("Regenerate schreibt die Antwort auch nach dem Wechsel neu, statt den Chat leer zu lassen", async () => {
    const { c, host, backend, a, b, before } = await two();
    slow(backend);
    const done = c.rewrite(1, "again");
    await c.open(b);
    await done;
    await until(() => host.chats.load(a).some((e) => e.type === "text" && (e as { text: string }).text === "A2"));
    expect(host.chats.load(b)).toEqual(before);
  });

  it("wer beim Bearbeiten weg und wieder zurück wechselt, sieht die neue Fassung genau einmal", async () => {
    const { c, host, backend, a, b, idle } = await two();
    c.edit(1);
    slow(backend);
    c.send("edited A");
    void c.open(b);
    await c.open(a);
    await until(() => types(c.getState().events).join(" ").match(/^edited A .*result/) !== null);
    await idle();
    expect(types(c.getState().events).filter((t) => t.includes("A"))).toEqual(["edited A"]);
    expect(types(host.chats.load(a)).filter((t) => t.includes("A"))).toEqual(["edited A"]);
  });

  it("die Zusammenfassung bleibt in ihrem Chat, und eine Nachricht dazwischen geht dem Modell nicht verloren", async () => {
    const { c, host, a, b, before, idle } = await two();
    c.maskedWrite = async () => async () => { await new Promise((r) => setTimeout(r, 30)); return "Summary of A"; };
    const done = c.compact();
    expect(c.getState().compacting).toBe(true);
    await c.open(b);
    expect(c.getState().compacting).toBe(false);
    expect(await done).toBe(1);
    expect(host.chats.load(a).at(-1)).toMatchObject({ type: "compacted", summary: "Summary of A" });
    expect(host.chats.load(b)).toEqual(before);
    const again = c.compact();
    c.send("meanwhile");
    await expect(again).rejects.toThrow("The chat went on");
    await idle();
    expect(host.chats.load(b).some((e) => e.type === "compacted")).toBe(false);
  });

  it("ein ausgeführter Plan steht in dem Chat, in dem er entstand", async () => {
    const { c, host, backend, a, b, before } = await two();
    const tool = backend.chatTool;
    backend.chatTool = async (name, input) => { await new Promise((r) => setTimeout(r, 30)); return tool(name, input); };
    const inner = c as unknown as { slot: object; patch(slot: object, p: object): void };
    inner.patch(inner.slot, { plan: { chatID: a, steps: [{ name: "create_page", arguments: { title: "From plan A" } }] } });
    const done = c.runPlan();
    await new Promise((r) => setTimeout(r, 5));
    await c.open(b);
    await done;
    expect(host.chats.load(a).some((e) => e.type === "notice")).toBe(true);
    expect(host.chats.load(b)).toEqual(before);
  });
});

describe("Modell und Sitzung eines Chats", () => {
  type Choice = { kind: string; model: string; ref: string };
  const config = (rest: object) => ({
    subscribe: () => () => undefined, getState: () => ({ loaded: true, settings: { permission: "askEdits" } }), serverModel: () => undefined,
    needsApproval: () => false, resetSessions: () => undefined, ...rest,
  }) as unknown as AiConfig;

  it("der Titel kommt vom Modell, das geantwortet hat: eine lokal beantwortete Frage geht nicht nach außen", async () => {
    const { backend } = setup([[]]);
    const local: Choice = { kind: "openai", model: "local", ref: "local" }, external: Choice = { kind: "openai", model: "external", ref: "external" };
    const asked: string[] = [];
    backend.chatRename = async () => undefined as never;
    const c = new ChatController({ backend, saveEveryMs: 1, config: config({
      activeModel: () => external, modelFor: () => ({ choice: local }), isLocal: (m: Choice) => m === local,
      engine: async () => new ScriptedEngine({ script: [{ text: "The answer." }] }),
      provider: async (m: Choice) => ({ stream: async () => { asked.push(m.model); return { message: { content: "A title" } }; } }),
    }) });
    c.send("a private question");
    await until(() => asked.length > 0);
    expect(asked).toEqual(["local"]);
  });

  it("ein Abo-Modell liest nach dem Turn mit, ohne den Chat zu belegen, und bekommt die Antwort davor", async () => {
    const { backend } = setup([[]]);
    const choice: Choice = { kind: "chatgpt", model: "plan", ref: "chatgpt/plan" };
    const seen: { previous: string | undefined; text: string }[] = [];
    let release!: () => void;
    const hold = new Promise<void>((r) => { release = r; });
    backend.chatRename = async () => undefined as never;
    const c = new ChatController({ backend, saveEveryMs: 1, config: config({
      activeModel: () => choice, modelFor: () => ({ choice }), isLocal: () => false,
      engine: async (_m: Choice, o: { policy: { mode: string } }) => new ScriptedEngine({ script: (r) => [{ text: r.system === "read" ? `${o.policy.mode}: found` : "Use Hetzner?" }] }),
    }) });
    c.hooks = { after: async (_turn, ctx) => {
      if (seen.length) await hold;
      seen.push({ previous: ctx.previous, text: await ctx.complete("read", "x") });
      return [{ type: "memorySuggestion", id: "s" + seen.length }];
    } };
    c.send("Which server?");
    await until(() => seen.length === 1);
    c.send("Yes");
    await until(() => c.answerText(2) !== undefined && !c.getState().running);
    expect(seen).toEqual([{ previous: undefined, text: "plan: found" }]);
    release();
    await until(() => c.getState().events.filter((e) => e.type === "memorySuggestion").length === 2);
    expect(seen[1]).toEqual({ previous: "Use Hetzner?", text: "plan: found" });
  });

  it("nach dem Bearbeiten beginnt die Sitzung eines Abo-Modells neu, sonst kennt es die verworfene Nachricht noch", async () => {
    const { c, idle, backend } = setup([[{ text: "One." }], [{ text: "Two." }]]);
    const reset: string[] = [];
    (c as unknown as { o: object }).o = { backend, saveEveryMs: 1, config: config({ resetSessions: (id: string) => reset.push(id) }) };
    c.send("a secret");
    await idle();
    c.edit(1);
    c.send("hello instead");
    await until(() => c.answerText(1) === "Two.");
    expect(reset).toEqual([c.getState().chatID]);
  });
});

describe("Freigabe gilt genau einer Anfrage", () => {
  const approval = (c: ChatController) => c.getState().approvals[0]!;
  /** Eine Engine, die mit fester Kennung fragt: Manche Anbieter zählen je Antwort von vorn. */
  const asking = (c: ChatController, answers: boolean[], ended?: AbortSignal) => c.setEngineFactory((ctx) => ({
    label: "t", async *run() {
      answers.push(await ctx.policy.approve!({ id: "call_0", name: "create_page", arguments: { title: "x" } }, ended));
      yield { type: "result", text: "ok", isError: false };
    },
  }));

  it("eine Antwort aus einem anderen Chat mit derselben Aufruf-Kennung gibt nichts frei", async () => {
    const { c, idle } = setup([[]]);
    const answers: boolean[] = [];
    asking(c, answers);
    c.send("one");
    await until(() => c.getState().approvals.length === 1);
    const old = approval(c);
    c.newChat();
    c.send("two");
    await until(() => c.getState().approvals.length === 1);
    expect(approval(c).call.id).toBe(old.call.id);
    c.answer(old.key, true);
    expect(c.getState().approvals).toHaveLength(1);
    c.answer(approval(c).key, false);
    await idle();
    expect(answers).toEqual([false]);
  });

  it("endet eine alte Anfrage, bleibt eine neue mit derselben Kennung offen", async () => {
    const { c } = setup([[]]);
    const first = new AbortController(), answers: boolean[] = [];
    c.setEngineFactory((ctx) => ({ label: "t", async *run() {
      const call = { id: "call_0", name: "create_page", arguments: {} };
      const old = ctx.policy.approve!(call, first.signal);
      const next = ctx.policy.approve!(call);
      answers.push(await old, await next);
      yield { type: "result", text: "ok", isError: false };
    } }));
    c.send("go");
    await until(() => c.getState().approvals.length === 2);
    const second = c.getState().approvals[1]!.key;
    first.abort();
    expect(c.getState().approvals.map((a) => a.key)).toEqual([second]);
    c.answer(second, true);
    await until(() => answers.length === 2);
    expect(answers).toEqual([false, true]);
  });

  it("Allow wartet, bis die Vorschau da ist; eine gescheiterte ist als solche erkennbar", async () => {
    const { c, backend, idle } = setup([[]]);
    const answers: boolean[] = [];
    let show!: (text: string) => void;
    backend.chatPreview = () => new Promise((r) => { show = r; });
    asking(c, answers);
    c.send("one");
    await until(() => c.getState().approvals.length === 1);
    expect(approval(c).checking).toBe(true);
    c.answer(approval(c).key, true);
    expect(c.getState().approvals).toHaveLength(1);
    show("+ page");
    await until(() => approval(c).preview === "+ page");
    c.answer(approval(c).key, true);
    await idle();
    expect(answers).toEqual([true]);
    backend.chatPreview = async () => { throw new Error("worker gone"); };
    c.send("two");
    await until(() => c.getState().approvals[0]?.unchecked === true);
    expect(approval(c)).toMatchObject({ checking: false, unchecked: true });
    backend.chatPreview = async () => undefined;
    c.answer(approval(c).key, false);
    await idle();
    c.send("three");
    await until(() => c.getState().approvals[0]?.checking === false);
    expect(approval(c).unchecked).toBe(false);
    c.stop();
  });
});

describe("Der Verlauf bleibt, auch wenn das Speichern scheitert", () => {
  const said = (events: readonly StoredChatEvent[]) => events.filter((e) => e.type === "userMessage" || e.type === "text").map((e) => (e as { text: string }).text);
  /** `failing(true)`: jedes Speichern scheitert. */
  const flaky = (backend: ChatBackend) => {
    const save = backend.chatSave;
    let off = false;
    backend.chatSave = async (...a) => { if (off) throw new Error("disk full"); return save(...a); };
    return (on: boolean) => { off = on; };
  };

  it("was nicht gespeichert wurde, kommt mit der nächsten Nachricht nach", async () => {
    const { c, host, backend, idle } = setup([[{ text: "One." }], [{ text: "Two." }], [{ text: "Three." }]]);
    const failing = flaky(backend);
    c.send("first");
    await idle();
    failing(true);
    c.send("second");
    await idle();
    expect(c.getState().error).toBe("Couldn't save this chat: disk full");
    failing(false);
    c.send("third");
    await idle();
    const all = ["first", "One.", "second", "Two.", "third", "Three."];
    expect(said(host.chats.load(c.getState().chatID!))).toEqual(all);
    expect(said(c.getState().events)).toEqual(all);
    expect(c.getState().error).toBeUndefined();
  });

  it("geht das Nachholen nicht, geht nichts ans Modell, und Retry schickt die Nachricht später", async () => {
    const { c, host, backend, idle } = setup([[{ text: "One." }], [{ text: "Two." }]]);
    const failing = flaky(backend);
    failing(true);
    c.send("first");
    await idle();
    c.send("second");
    await idle();
    expect(c.getState().events.at(-1)).toMatchObject({ type: "failed", message: "Based couldn't save this chat, so nothing was sent. disk full" });
    failing(false);
    await c.retry();
    await idle();
    expect(said(host.chats.load(c.getState().chatID!))).toEqual(["first", "One.", "second", "Two."]);
  });

  it("lässt sich der Chat nicht anlegen, bleibt die Nachricht stehen und geht mit Retry hinaus", async () => {
    const { c, host, backend, idle } = setup([[{ text: "One." }]]);
    const create = backend.chatCreate;
    backend.chatCreate = async () => { throw new Error("busy"); };
    c.send("first");
    await idle();
    expect(c.getState().events.map((e) => e.type)).toEqual(["userMessage", "failed"]);
    backend.chatCreate = create;
    await c.retry();
    await idle();
    expect(said(host.chats.load(c.getState().chatID!))).toEqual(["first", "One."]);
  });

  it("nach einem Chatwechsel ist Ungespeichertes noch da und wird nachgeholt, hinter dem, was dazukam", async () => {
    const { c, host, backend, idle } = setup([[{ text: "One." }], [{ text: "Two." }]]);
    const failing = flaky(backend);
    c.send("first");
    await idle();
    const id = c.getState().chatID!;
    failing(true);
    c.send("second");
    await idle();
    c.newChat();
    host.chats.append(id, [{ type: "userMessage", text: "from the phone", at: 1 }]);
    failing(false);
    await c.open(id);
    const all = ["first", "One.", "from the phone", "second", "Two."];
    expect(said(host.chats.load(id))).toEqual(all);
    expect(said(c.getState().events)).toEqual(all);
  });

  it("Bearbeiten und Regenerate kürzen erst, wenn der Ersatz gespeichert ist", async () => {
    const { c, host, backend, idle } = setup([[{ text: "One." }], [{ text: "Two." }], [{ text: "New." }]]);
    const failing = flaky(backend);
    c.send("first");
    await idle();
    c.send("second");
    await idle();
    const id = c.getState().chatID!, before = structuredClone(host.chats.load(id));
    failing(true);
    await expect(c.rewrite(1, "again")).rejects.toThrow("disk full");
    c.edit(1);
    await expect(c.sendEdit("sharper")).rejects.toThrow("disk full");
    await idle();
    expect(host.chats.load(id)).toEqual(before);
    expect(said(c.getState().events)).toContain("Two.");
    expect(c.getState().editing).toBe(1);
    failing(false);
    const writes: number[] = [], save = backend.chatSave;
    backend.chatSave = async (...a) => { writes.push(a[2].length); return save(...a); };
    await c.sendEdit("sharper");
    await idle();
    expect(writes, "nie ein leerer Verlauf").not.toContain(0);
    expect(said(host.chats.load(id))).toEqual(["sharper", "New."]);
    expect(c.getState().editing).toBeUndefined();
  });

  it("eine Frage aus einem anderen Bereich ersetzt nicht die Nachricht, die gerade bearbeitet wird", async () => {
    const { c, host, idle } = setup([[{ text: "One." }], [{ text: "Two." }], [{ text: "Three." }]]);
    c.send("first");
    await idle();
    c.send("second");
    await idle();
    c.edit(1);
    c.ask("from Home");
    await idle();
    expect(said(host.chats.load(c.getState().chatID!))).toEqual(["first", "One.", "second", "Two.", "from Home", "Three."]);
    expect(c.getState().editing).toBe(1);
  });

  it("eine Frage, während der Chat noch lädt, steht hinter dem Verlauf, und das Modell kennt ihn", async () => {
    const { c, host, backend, idle } = setup([[{ text: "One." }]]);
    c.send("first");
    await idle();
    const id = c.getState().chatID!;
    c.newChat();
    const load = backend.chatLoad, seen: unknown[] = [];
    backend.chatLoad = async (x) => { await new Promise((r) => setTimeout(r, 20)); return load(x); };
    c.setEngineFactory(() => new ScriptedEngine({ script: (req) => { seen.push(req.history?.map((m) => m.content)); return [{ text: "Two." }]; } }));
    void c.open(id);
    c.ask("from Home");
    await until(() => seen.length === 1);
    await idle();
    expect(seen).toEqual([["first", "One."]]);
    expect(said(c.getState().events)).toEqual(["first", "One.", "from Home", "Two."]);
    expect(said(host.chats.load(id))).toEqual(["first", "One.", "from Home", "Two."]);
  });
});

describe("cleanTitle", () => {
  it("nimmt eine Zeile ohne Anführungszeichen und Vorsatz, Unbrauchbares nicht", () => {
    expect(cleanTitle("Title: „Offene Aufgaben im Projekt Garten“.\nmore")).toBe("Offene Aufgaben im Projekt Garten");
    expect(cleanTitle("## Weekly review")).toBe("Weekly review");
    expect(cleanTitle("  ")).toBe("");
    expect(cleanTitle("x".repeat(200))).toBe("");
  });
});

describe("Was daneben dazukam, bleibt", () => {
  const types = (events: readonly StoredChatEvent[]) => events.map((e) => e.type);
  const said = (events: readonly StoredChatEvent[]) => events.filter((e) => e.type === "userMessage" || e.type === "text" || e.type === "textDelta").map((e) => (e as { text: string }).text);

  it("Nachholen überschreibt nur den eigenen früheren Stand, nicht was ein anderes Gerät dahinter schrieb", async () => {
    for (const foreign of [undefined, { type: "compacted", summary: "From the phone", turns: 2, at: 5 } as StoredChatEvent]) {
      const { c, host, backend, idle } = setup([[{ text: "One." }], [{ text: "Two." }]]);
      c.send("first");
      await idle();
      const id = c.getState().chatID!, save = backend.chatSave;
      let calls = 0;
      // Der Anfang des Turns wird gespeichert, alles danach nicht.
      backend.chatSave = async (...a) => { if (calls++) throw new Error("offline"); return save(...a); };
      c.send("second");
      await idle();
      expect(said(host.chats.load(id))).toEqual(["first", "One.", "second"]);
      if (foreign) host.chats.append(id, [foreign]);
      backend.chatSave = save;
      c.newChat();
      await c.open(id);
      expect(types(host.chats.load(id)).includes("compacted")).toBe(!!foreign);
      expect(said(host.chats.load(id))).toEqual(foreign ? ["first", "One.", "second", "second", "Two."] : ["first", "One.", "second", "Two."]);
    }
  });

  it("was während einer Antwort angehängt wird, überlebt ihr nächstes Speichern", async () => {
    const { c, host, idle } = setup([[{ text: "One." }], [{ event: { type: "textDelta", text: "Tw" } }, { hold: true }]]);
    c.send("first");
    await idle();
    c.send("second");
    await until(() => said(c.getState().events).includes("Tw"));
    await c.appendEvents([{ type: "memoryDecision", id: "m", decision: "saved" }]);
    expect(types(c.getState().events)).toContain("memoryDecision");
    c.stop();
    await idle();
    const id = c.getState().chatID!;
    expect(types(host.chats.load(id)).filter((t) => t === "memoryDecision")).toHaveLength(1);
    expect(types(c.getState().events).filter((t) => t === "memoryDecision")).toHaveLength(1);
    await c.appendEvents([{ type: "memoryDecision", id: "n", decision: "saved" }]);
    expect(types(host.chats.load(id)).filter((t) => t === "memoryDecision")).toHaveLength(2);
  });

  it("bleibt nur die Antwort des Speichers aus, gilt die neue Fassung, die schon gespeichert ist", async () => {
    const { c, host, backend, idle } = setup([[{ text: "One." }], [{ text: "New." }]]);
    c.send("first");
    await idle();
    const id = c.getState().chatID!, save = backend.chatSave;
    let lost = true;
    backend.chatSave = async (...a) => { const r = await save(...a); if (lost) { lost = false; throw new Error("no answer"); } return r; };
    c.edit(1);
    await c.sendEdit("sharper");
    await idle();
    expect(said(host.chats.load(id))).toEqual(["sharper", "New."]);
    expect(c.userText(1)).toBe("sharper");
    expect(c.answerText(1)).toBe("New.");
    expect(c.getState().error).toBeUndefined();
  });
});

const pictures = [{ mimeType: "image/png" as const, data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgQIAK4vQpgAAAABJRU5ErkJggg==" }];
it("delivers queued pictures to the original conversation only, with no bytes in history", async () => {
  const { c, host, idle } = setup([]);
  const scope = c.pictureScope;
  const engine = Object.assign(new ScriptedEngine({ script: [{ text: "ok" }], delayMs: 5 }), { imageInput: true });
  c.setEngineFactory(() => engine);
  c.send("first");
  const sent = c.sendPictures("detail?", pictures);
  expect(JSON.stringify(c.getState().waiting)).not.toContain(pictures[0]!.data);
  await until(() => !!c.getState().chatID);
  const id = c.getState().chatID!;
  expect(c.pictureScope).toBe(scope);
  c.newChat();
  expect(c.pictureScope).not.toBe(scope);
  await sent;
  await c.open(id);
  await idle();
  expect(c.pictureScope).toBe(scope);
  expect(engine.requests.map(request => request.images)).toEqual([undefined, pictures]);
  expect(JSON.stringify(host.chats.load(id))).not.toContain(pictures[0]!.data);
  await expect(c.retry()).rejects.toThrow("paste the images");
});

it("returns removed, stopped and unsupported pictures to the draft", async () => {
  const { c, idle } = setup([[{ text: "text only" }]]);
  c.send("first");
  const waiting = c.sendPictures("", pictures);
  c.removeQueued(c.getState().waiting[0]!.id);
  await expect(waiting).rejects.toThrow("Pictures kept");
  await idle();
  await expect(c.sendPictures("", pictures)).rejects.toThrow("Pictures kept");
  await idle();
  expect(c.getState().events.at(-1)).toMatchObject({ type: "failed" });
  const interrupted = c.sendPictures("describe", pictures);
  c.stop();
  await expect(interrupted).rejects.toThrow("Pictures kept");
});
