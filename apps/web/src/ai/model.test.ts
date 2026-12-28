// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it, vi } from "vitest";
import { currentChoice, modelChoices } from "../chat/modelChoices.js";
import { AiConfig } from "../chat/aiConfig.js";
import { ChatController, type ChatBackend } from "../chat/controller.js";
import { ServerRuntime } from "../chat/serverRuntime.js";
import { resolveModel } from "./model.js";

const plan = { providers: [{ id: "chatgpt", ready: true }], model: { ready: true, source: "plan" as const, ref: "chatgpt/auto" } };

function device(request?: typeof fetch) {
  let connection: { url: string; token: string } | undefined = { url: "https://example.org", token: "fixture" };
  const server = () => connection;
  const rt = new ServerRuntime({ server, fetch: request });
  const storage = { getItem: (k: string) => k === "based.ai.serverPlanAdopted" ? "1" : null, setItem: vi.fn() };
  const config = new AiConfig({ server, runtime: () => rt, storage });
  rt.subscribe(() => config.modelChanged());
  const chat = new ChatController({ config, backend: {} as ChatBackend });
  return { rt, config, storage, chat, switchTo: (token?: string) => {
    connection = token ? { url: "https://example.org", token } : undefined;
    config.serverChanged();
  } };
}

describe("G1", () => {
  it("hält lokale Texte beim Laden des Tresors zurück und respektiert bisherige feste Stufen", () => {
    const { rt, config } = device();
    rt.note(plan);
    config.setProvider("openai", { baseURL: "http://localhost:9444", models: ["private"] });
    config.setModel("openai/private");
    expect(config.activeModel()).toBeUndefined();
    expect(resolveModel(config)).toMatchObject({ ready: false, fix: expect.stringContaining("on this device") });
    const storage = { getItem: () => JSON.stringify({ model: "chatgpt/high" }), setItem: vi.fn() };
    expect(new AiConfig({ storage, runtime: () => rt }).activeModel()?.ref).toBe("chatgpt/high");
  });
  it("wechselt nach fester Serverwahl beim Neustart nicht den API-Anbieter", () => {
    const { config, rt } = device();
    rt.note({ providers: [], model: { ready: true, source: "server", ref: "mistral/mock" } });
    config.setModel("mistral/mock");
    const settings = JSON.stringify(config.getState().settings);
    const restored = new AiConfig({ storage: { getItem: () => settings, setItem: vi.fn() }, runtime: () => rt });
    expect(restored.activeModel()?.ref).toBe("mistral/mock");
    rt.note({ providers: [], model: { ready: true, source: "server", ref: "openai/billed" } });
    expect(resolveModel(restored)).toMatchObject({ ready: false, fix: expect.stringContaining("Choose another model") });
    restored.setModel("openai/billed");
    expect(restored.activeModel()?.ref).toBe("openai/billed");
  });

  it("schützt eine feste Wahl nach Neustart vor einem Wechsel auf eine bezahlte Route", () => {
    const { config, rt } = device();
    rt.note(plan);
    config.setChatGPT(true);
    const settings = JSON.stringify(config.getState().settings);
    const restored = new AiConfig({ storage: { getItem: () => settings, setItem: vi.fn() }, runtime: () => rt });
    expect(restored.activeModel()?.ref).toBe("chatgpt/auto");
    rt.note({ providers: [], model: { ready: true, source: "server", ref: "openai/billed" } });
    expect(resolveModel(restored)).toMatchObject({ ready: false, fix: expect.stringContaining("codex login") });
    rt.disconnect();
    expect(resolveModel(restored)).toMatchObject({ ready: false, fix: expect.stringContaining("Can't reach the server") });
    rt.note(plan);
    expect(restored.activeModel()?.ref).toBe("chatgpt/auto");
  });

  it("übergeht einen gesperrten Standard eines älteren Servers nicht", () => {
    const { rt, config } = device();
    rt.note({ providers: [{ id: "chatgpt", isDefault: true, ready: false }, { id: "claude", ready: true }] });
    expect(config.activeModel()).toBeUndefined();
  });
  it("folgt dem Workspace-Server automatisch und lässt ein bereites Abo ausdrücklich wählen", () => {
    const { rt, storage } = device();
    const cfg = new AiConfig({ runtime: () => rt, automaticServer: () => true, storage });
    rt.subscribe(() => cfg.modelChanged());
    rt.note(plan);
    expect(cfg.getState().settings.compute).toBe("auto");
    expect(cfg.getState()).toBe(cfg.getState());
    expect(cfg.activeModel()?.ref).toBe("chatgpt/auto");
    expect(storage.setItem).not.toHaveBeenCalled();
    cfg.setChatGPT(true);
    expect(cfg.getState().settings.compute).toBeUndefined();
    rt.note({ providers: [{ id: "chatgpt", ready: true, summary: "OK" }, { id: "claude", ready: true, isDefault: true }] });
    expect(cfg.activeModel()?.ref).toBe("chatgpt/auto");
    cfg.setChatGPT(false);
    expect(cfg.activeModel()?.ref).toBe("claude/auto");
    expect(cfg.getState().settings.compute).toBe("auto");
  });
  it("bevorzugt die Serverwahl vor alten automatisch gespeicherten Abos", () => {
    const { rt, config } = device();
    config.setClaudePlan(true);
    const settings = JSON.stringify({ ...config.getState().settings, pinnedPlan: undefined });
    const restored = new AiConfig({ storage: { getItem: () => settings, setItem: vi.fn() }, runtime: () => rt });
    rt.note({ providers: [
      { id: "claude", summary: "ok", ready: true },
      { id: "chatgpt", summary: "ok", ready: true, isDefault: true },
    ] });
    expect(restored.activeModel()?.ref).toBe("chatgpt/auto");
    rt.note({ providers: [{ id: "claude", ready: true, summary: "ok" }], model: { ...plan.model, ref: "chatgpt/high" } });
    expect(restored.activeModel()?.ref).toBe("chatgpt/high");
  });
  it("unterscheidet offline, ausgeloggt und wieder verbunden ohne Geräteschlüssel", () => {
    const { rt, config, chat } = device();
    rt.note(plan);
    rt.disconnect();
    expect(chat.canWrite()).toBe(false);
    expect(resolveModel(config)).toMatchObject({ ready: false, settings: "sync", fix: expect.stringContaining("Can't reach the server") });
    rt.note({ providers: [{ id: "chatgpt", ready: false }], model: { ready: false } });
    expect(resolveModel(config)).toMatchObject({ ready: false, settings: "connections", fix: expect.stringContaining("codex login --device-auth") });
    rt.note(plan);
    expect(chat.canWrite()).toBe(true);
  });
  it("übernimmt späte Antworten ohne Geräteeintrag, auch bei Wechsel des Modells, aber kein hier ausgeschaltetes Abo", async () => {
    let reply!: (response: Response) => void;
    const { rt, config, storage, chat } = device(() => new Promise(resolve => { reply = resolve; }));
    const pending = rt.refresh();
    expect(resolveModel(config)).toMatchObject({ ready: false, checking: true });
    expect(chat.canWrite()).toBe(false);
    reply(Response.json(plan));
    await pending;
    expect(chat.getState().ready).toBe(true);
    expect(resolveModel(config)).toMatchObject({ ready: true, ref: "chatgpt/auto", source: "plan" });
    expect(storage.setItem).not.toHaveBeenCalled();
    config.setProvider("ollama", { models: ["local"] });
    config.setCompute("high");
    expect(config.modelFor({ text: "Hello" }).choice?.ref).toBe("chatgpt/auto");
    config.setChatGPT(false);
    expect(config.modelFor({ text: "Hello" }).choice?.ref).toBe("ollama/local");
    expect(config.models().map((m) => m.ref)).not.toContain("chatgpt/auto");
    rt.note({ providers: [{ id: "claude", ready: true }] });
    expect(config.activeModel()?.ref).toBe("claude/auto");
    rt.note({ providers: [], model: { ready: false, fix: "Reconnect." } });
    expect(resolveModel(config)).toMatchObject({ ref: "ollama/local", source: "local" });
    expect(chat.reach()).toBe("local");
  });
  it("vergisst die Route des alten Geräts und zeigt genau den nächsten Schritt", async () => {
    let reply!: (response: Response) => void;
    const { rt, config, chat, switchTo } = device(() => new Promise(resolve => { reply = resolve; }));
    rt.note(plan);
    const pending = rt.refresh();
    switchTo("other");
    expect(chat.getState().ready).toBe(false);
    rt.note({ providers: [], model: { ready: false, fix: "Run codex login." } });
    reply(Response.json(plan));
    await pending;
    expect(resolveModel(config)).toEqual({ ready: false, checking: false, settings: "connections", fix: "Run codex login." });
    await expect(chat.write("", "Hello", new AbortController().signal)).rejects.toThrow("Run codex login.");
    switchTo();
    expect(resolveModel(config)).toMatchObject({ ready: false, checking: false });
  });
  it("verwirft alte Antworten derselben Verbindung und weicht nur lokal aus", async () => {
    let first!: (response: Response) => void;
    const slow = new Promise<Response>(resolve => { first = resolve; });
    const request = vi.fn().mockReturnValueOnce(slow).mockResolvedValueOnce(Response.json(plan));
    const { config, chat, rt } = device(request);
    config.setProvider("compatible", { baseURL: "https://external.example.org", models: ["remote"] });
    config.setProvider("ollama", { models: ["local"] });
    config.setCompute("high");
    expect(config.modelFor({ text: "hello" }).choice).toBeUndefined();
    const delayed = config.refreshProviders();
    await rt.refresh();
    first(Response.json({ providers: [] }));
    await delayed;
    expect(resolveModel(config)).toMatchObject({ provider: "chatgpt", model: "auto" });
    config.setModel("ollama/local");
    expect(chat.reach()).toBe("local");
    config.setModel(undefined);
    expect(chat.reach()).toBe("external");
    rt.note(undefined);
    expect(config.modelFor({ text: "hello" }).choice?.ref).toBe("ollama/local");
    config.setProvider("ollama", { models: [] });
    expect(chat.canWrite()).toBe(false);
  });

  it("hält eine ausdrückliche lokale Wahl auch bei identischer Serverkennung lokal", () => {
    const { rt, config, chat } = device();
    config.setProvider("ollama", { models: ["first", "selected"] });
    config.setModel("ollama/selected");
    rt.note({ providers: [], model: { ready: true, source: "server", ref: "ollama/selected" } });
    expect(chat.reach()).toBe("local");
    expect(config.models().filter(m => m.ref === "ollama/selected").map(m => config.isLocal(m))).toEqual([true]);
    config.setModel(undefined);
    expect(config.models().find(m => m.ref === "ollama/selected")?.source).toBe("server");
    expect(chat.reach()).toBe("external");
    config.setProvider("compatible", { baseURL: "https://external.example.org", models: ["remote"] });
    config.setModel("compatible/remote");
    rt.note(plan);
    expect(resolveModel(config)).toMatchObject({ source: "device", ref: "compatible/remote" });
    config.setModel(undefined);
    expect(resolveModel(config)).toMatchObject({ source: "plan" });
    rt.note(undefined);
    const storage = { getItem: () => JSON.stringify({ v: 1, model: "ollama/selected", providers: config.getState().settings.providers }), setItem: vi.fn() };
    const restored = new AiConfig({ storage, runtime: () => rt });
    expect(restored.activeModel()?.ref).toBe("ollama/selected");
  });

  it("sendet Schreibaufträge an das auf dem Server gewählte Modell und hält den Schlüssel vom Gerät fern", async () => {
    const { config, rt } = device();
    rt.note({ providers: [], model: { ready: true, source: "server", ref: "mistral/mock" } });
    const request = vi.fn(async () => new Response('{"result":{"message":{"content":"Hi"}}}\n'));
    const chat = new ChatController({ config, fetch: request, backend: {} as ChatBackend });
    expect(chat.reach()).toBe("external");
    await expect(chat.write("", "hello", new AbortController().signal)).rejects.toThrow(/Review the server API/);
    expect(request).not.toHaveBeenCalled();
    config.followServer();
    expect(await chat.write("", "hello", new AbortController().signal)).toBe("Hi");
    rt.note({ providers: [], model: { ready: true, source: "server", ref: "openai/other" } });
    expect(config.needsApproval()).toBe(true);
    expect(request).toHaveBeenCalledWith("https://example.org/agents/v1/model", expect.objectContaining({ body: expect.stringContaining('"ref":"mistral/mock"') }));
  });
});

describe("Quick picker", () => {
  it("separates subscriptions, named models and the server default", () => {
    const { config, rt } = device();
    rt.note({ ...plan, providers: ["chatgpt", "claude"].map(id => ({ id, ready: true, summary: "Test" })) });
    config.setPermission("plan");
    config.toggleFavorite("claude/auto");
    config.setModel("chatgpt/high");
    const rows = modelChoices(config);
    expect(rows.map(row => row.label)).toEqual(["Claude", "ChatGPT · Standard", "ChatGPT · Low", "ChatGPT · High", "Server default"]);
    expect(currentChoice(config, rows)).toBe("chatgpt/high");
    expect(config.taskModel()?.ref).toBe("chatgpt/auto");
    config.followServer();
    expect(currentChoice(config, rows)).toBe("server");
    expect(config.getState().settings.permission).toBe("plan");
    config.setClaudePlan(false);
    expect(modelChoices(config).some(row => row.choice?.kind === "claude")).toBe(false);
  });
  it("keeps the original task fallback and favorites on reload, even while switching local models", () => {
    const config = new AiConfig({ storage: undefined });
    config.setProvider("ollama", { models: ["one", "two"] });
    config.setModel("ollama/two");
    config.toggleFavorite("ollama/two");
    const saved = JSON.stringify(config.getState().settings);
    const restored = new AiConfig({ storage: { getItem: () => saved, setItem: vi.fn() } });
    expect(modelChoices(restored)[0]).toMatchObject({ favorite: true, label: "two", api: false });
    expect(restored.activeModel()?.ref).toBe("ollama/two");
    expect(restored.taskModel()?.ref).toBe("ollama/one");
    expect(modelChoices(restored).filter(row => row.level)).toHaveLength(3);
    restored.setProvider("ollama", { models: ["two"] });
    expect(restored.taskModel()).toBeUndefined();
  });
});
