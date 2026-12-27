// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Modelle der Abos in der Auswahl: Liste vom Server, Modell und Denkstufe getrennt, alte Wahl bleibt gültig.
import { describe, expect, it } from "vitest";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { AiConfig } from "./aiConfig.js";
import { accountRows } from "./ModelPicker.js";
import { currentChoice, modelChoices, modelText } from "./modelChoices.js";

const SERVER = "http://127.0.0.1:1";
const LIST = {
  agent: "codex", current: "gpt-a", at: Date.now(),
  models: [
    { id: "gpt-a", name: "GPT A", description: "Best for most tasks", effort: "medium", efforts: [{ id: "low", name: "Low" }, { id: "medium", name: "Medium" }, { id: "high", name: "High" }, { id: "xhigh", name: "Extra high" }] },
    { id: "gpt-a-mini", name: "GPT A mini", effort: "low", efforts: [{ id: "low", name: "Low" }, { id: "medium", name: "Medium" }] },
    { id: "gpt-plain", name: "GPT Plain" },
  ],
};

function setup(o: { model?: string; lists?: boolean; calls?: string[] } = {}) {
  const local = new Map<string, string>();
  local.set("based.ai", JSON.stringify({ v: 1, providers: { chatgpt: { baseURL: "", models: ["auto", "low", "high"] } }, ...(o.model ? { model: o.model } : {}), permission: "ask" }));
  if (o.lists !== false) local.set("based.ai.planModels", JSON.stringify({ server: SERVER, lists: { chatgpt: LIST } }));
  const storage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) };
  const fetch = (async (u: string) => { o.calls?.push(String(u)); return new Response(JSON.stringify({ ...LIST, at: 5 }), { headers: { "content-type": "application/json" } }); }) as typeof globalThis.fetch;
  const config = new AiConfig({ storage, secrets: () => new SecretStore(memoryKV()), server: () => ({ url: SERVER, token: "t" }) });
  return { config, local, fetch };
}

describe("Modelle der Abos in der Auswahl", () => {
  it("ohne Liste bleiben die drei festen Stufen", () => {
    const { config } = setup({ lists: false });
    expect(config.models().filter((m) => m.kind === "chatgpt").map((m) => m.ref)).toEqual(["chatgpt/auto", "chatgpt/low", "chatgpt/high"]);
    expect(modelText(config, config.models()[0]!).name).toBe("ChatGPT · Standard");
    expect(config.thinking(config.activeModel())).toBeUndefined();
    expect(config.rowRef("chatgpt/high")).toBe("chatgpt/high");
  });

  it("mit Liste: „auto“ und jedes Modell der CLI als eigene Zeile, mit Namen", () => {
    const { config } = setup();
    expect(config.models().filter((m) => m.kind === "chatgpt").map((m) => m.ref)).toEqual(["chatgpt/auto", "chatgpt/gpt-a", "chatgpt/gpt-a-mini", "chatgpt/gpt-plain"]);
    const rows = modelChoices(config);
    expect(rows.filter((r) => r.id.startsWith("chatgpt/")).map((r) => r.label)).toEqual(["ChatGPT · Default", "ChatGPT · GPT A", "ChatGPT · GPT A mini", "ChatGPT · GPT Plain"]);
  });

  it("alte Wahl „chatgpt/high“ bleibt gespeichert und heißt jetzt: Modell der CLI, Denkstufe High", () => {
    const { config } = setup({ model: "chatgpt/high" });
    const active = config.activeModel()!;
    expect(active.ref).toBe("chatgpt/high");
    expect(config.getState().settings.model).toBe("chatgpt/high");
    expect(config.rowRef(active.ref)).toBe("chatgpt/auto");
    expect(currentChoice(config, modelChoices(config))).toBe("chatgpt/auto");
    expect(config.thinking(active)).toMatchObject({ value: "high", standard: { id: "medium" } });
    expect(config.thinking(active)!.efforts.map((e) => e.id)).toEqual(["low", "medium", "high", "xhigh"]);
  });

  it("Denkstufe wählen: alte Form, wo sie reicht; neue Stufen und Modelle in der neuen Form", () => {
    const { config } = setup({ model: "chatgpt/auto" });
    expect(config.withThinking("chatgpt/auto", "low")).toBe("chatgpt/low");
    expect(config.withThinking("chatgpt/high", "")).toBe("chatgpt/auto");
    expect(config.withThinking("chatgpt/auto", "xhigh")).toBe("chatgpt/auto@xhigh");
    expect(config.withThinking("chatgpt/gpt-a-mini", "medium")).toBe("chatgpt/gpt-a-mini@medium");
    expect(config.withThinking("chatgpt/gpt-a-mini@medium", "")).toBe("chatgpt/gpt-a-mini");
    expect(config.withThinking("openai/gpt-x", "high")).toBe("openai/gpt-x");

    expect(config.keepThinking("chatgpt/gpt-a-mini", "chatgpt/gpt-a@medium")).toBe("chatgpt/gpt-a-mini@medium");
    expect(config.keepThinking("chatgpt/gpt-a-mini", "chatgpt/gpt-a@xhigh")).toBe("chatgpt/gpt-a-mini");
    expect(config.keepThinking("chatgpt/gpt-a", "chatgpt/high")).toBe("chatgpt/gpt-a@high");
    expect(config.keepThinking("claude/auto", "chatgpt/high")).toBe("claude/auto");
    config.setModel("chatgpt/gpt-a-mini@medium");
    expect(config.activeModel()).toMatchObject({ ref: "chatgpt/gpt-a-mini@medium", kind: "chatgpt", model: "gpt-a-mini@medium" });
    expect(config.thinking(config.activeModel())).toMatchObject({ value: "medium", standard: { id: "low" } });
    expect(modelText(config, config.activeModel()!).name).toBe("ChatGPT · GPT A mini");
    // Stufe, die das Modell nicht kennt, zählt als „die des Modells“; ein Modell ohne Stufen hat keine Wahl.
    expect(config.thinking({ kind: "chatgpt", model: "gpt-a-mini@xhigh" })!.value).toBe("");
    expect(config.thinking({ kind: "chatgpt", model: "gpt-plain" })).toBeUndefined();
    expect(config.taskModel("chatgpt/gpt-a@xhigh")).toMatchObject({ ref: "chatgpt/gpt-a@xhigh" });
  });

  it("Engine bekommt Modell und Denkstufe; alte Stufen laufen wie bisher", async () => {
    const { config } = setup();
    const engine = async (ref: string) => (await config.engine(config.taskModel(ref)!, {})).label;
    expect(await engine("chatgpt/gpt-a@xhigh")).toContain("gpt-a");
    expect(await engine("chatgpt/gpt-a@xhigh")).toContain("xhigh");
    expect(await engine("chatgpt/high")).toBe("ChatGPT (Codex, high)");
  });

  it("Liste vom Server: geholt, gemerkt, eine halbe Stunde nicht noch einmal", async () => {
    const calls: string[] = [];
    const { config, local, fetch } = setup({ lists: false, calls });
    await Promise.all([config.loadPlanModels(false, fetch), config.loadPlanModels(false, fetch)]);
    expect(calls).toEqual([SERVER + "/coding/models?agent=codex"]);
    expect(config.planModels("chatgpt")?.models.map((m) => m.id)).toEqual(["gpt-a", "gpt-a-mini", "gpt-plain"]);
    expect(JSON.parse(local.get("based.ai.planModels")!)).toMatchObject({ server: SERVER, lists: { chatgpt: { current: "gpt-a" } } });
    await config.loadPlanModels(false, fetch);
    expect(calls).toHaveLength(1);
    await config.loadPlanModels(true, fetch);
    expect(calls).toEqual([SERVER + "/coding/models?agent=codex", SERVER + "/coding/models?agent=codex&refresh=1"]);
  });

  it("andere Anmeldung am selben Server: die Liste, die noch unterwegs ist, zählt nicht, und die neue wird geholt", async () => {
    let token = "first";
    const waiting = new Map<string, (r: Response) => void>();
    const config = new AiConfig({ storage: undefined, secrets: () => new SecretStore(memoryKV()), server: () => ({ url: SERVER, token }) });
    config.setProvider("chatgpt", { models: ["auto"] });
    const fetch = ((_u: string, init?: RequestInit) => new Promise<Response>((done) => waiting.set(new Headers(init?.headers).get("authorization")!, done))) as typeof globalThis.fetch;
    const reply = (id: string) => new Response(JSON.stringify({ ...LIST, models: [{ id, name: id }] }), { headers: { "content-type": "application/json" } });
    const old = config.loadPlanModels(false, fetch);
    token = "second";
    const next = config.loadPlanModels(false, fetch);
    expect([...waiting.keys()]).toEqual(["Bearer first", "Bearer second"]);
    waiting.get("Bearer second")!(reply("mine"));
    await next;
    waiting.get("Bearer first")!(reply("theirs"));
    await old;
    expect(config.planModels("chatgpt")?.models.map((m) => m.id)).toEqual(["mine"]);
  });

  it("gewähltes Abo-Modell bleibt über einen Neustart gewählt", () => {
    const { config, local } = setup();
    config.setModel("chatgpt/gpt-a@xhigh");
    const storage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) };
    const again = new AiConfig({ storage, secrets: () => new SecretStore(memoryKV()), server: () => ({ url: SERVER, token: "t" }) });
    expect(again.getState().settings).toMatchObject({ model: "chatgpt/gpt-a@xhigh", pinnedPlan: true });
    expect(again.followsServer()).toBe(false);
  });

  it("Liste eines anderen Servers zählt nicht", () => {
    const { local } = setup();
    const storage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) };
    const other = new AiConfig({ storage, secrets: () => new SecretStore(memoryKV()), server: () => ({ url: "http://other", token: "t" }) });
    expect(other.planModels("chatgpt")).toBeUndefined();
  });

  it("eine Abo-Wahl mit Modell gilt auch ohne gelesene Liste (anderes Gerät, vor dem Laden)", () => {
    const { config } = setup({ lists: false, model: "chatgpt/gpt-a@high" });
    expect(config.taskModel("chatgpt/gpt-a@high")).toMatchObject({ ref: "chatgpt/gpt-a@high", kind: "chatgpt", model: "gpt-a@high", usable: true });
    expect(config.activeModel()?.ref).toBe("chatgpt/gpt-a@high");
    expect(config.taskModel("claude/opus")).toBeUndefined();
  });

  it("nach einem Serverwechsel kommt die gemerkte Liste dieses Servers wieder", () => {
    const { config } = setup({ model: "chatgpt/gpt-a@high" });
    config.serverChanged();
    expect(config.planModels("chatgpt")?.models.length).toBe(3);
    expect(config.taskModel("chatgpt/gpt-a@high")?.ref).toBe("chatgpt/gpt-a@high");
  });
});


describe("Named subscription choices", () => {
  const account = "11111111-2222-4333-8444-555555555555";
  const other = "77777777-2222-4333-8444-555555555555";
  const ref = "chatgpt/auto";
  const work = { ...LIST, current: "work", models: [
    { ...LIST.models[0]!, id: "work", name: "Work model" },
    { ...LIST.models[1]!, id: "second", name: "Second model" },
  ] };

  it("only offers the chosen account's models and keeps its ID through model and thinking changes", async () => {
    const { config, local } = setup();
    config.setModel(ref, account);
    const chatRows = () => accountRows(config, modelChoices(config), config.activeModel());
    expect(chatRows().map(r => r.label)).toEqual(["ChatGPT · Default"]);
    expect(config.thinking(config.activeModel())).toBeUndefined();
    await config.loadAccountModels(ref, account, async (target, path) => {
      expect(target.url).toBe(SERVER);
      expect(path).toBe("accounts/" + account + "/models");
      return work;
    });
    expect(chatRows().map(r => r.label)).toEqual(["ChatGPT · Default", "ChatGPT · Work model", "ChatGPT · Second model"]);
    expect(config.thinking(config.activeModel())?.standard?.name).toBe("Medium");
    const first = config.keepThinking("chatgpt/work", ref);
    const medium = config.withThinking(first, "medium");
    expect(medium).toBe("chatgpt/work@medium");
    expect(config.keepThinking("chatgpt/second", medium, account)).toBe("chatgpt/second@medium");
    expect(config.keepThinking("chatgpt/second", config.withThinking(first, "high"), account)).toBe("chatgpt/second");
    expect(config.keepThinking("claude/auto", medium)).toBe("claude/auto");
    expect(config.planModels("chatgpt")?.current).toBe("gpt-a");
    expect(local.get("based.ai.planModels")).not.toContain("work");
    const draft = config.taskModel("chatgpt/auto", other);
    expect(accountRows(config, modelChoices(config), draft).map(r => r.label)).toEqual(["ChatGPT · Default"]);
    expect(config.activeModel()).toMatchObject({ ref, account });
  });

  it("drops a late reply after switching servers and never replaces an unavailable account", async () => {
    let token = "first";
    const config = new AiConfig({ storage: undefined, server: () => ({ url: SERVER, token }) });
    config.setProvider("chatgpt", { models: ["auto"] });
    config.setModel(ref, account);
    const request = config.loadAccountModels(ref, account, async () => work);
    token = "second";
    await request;
    expect(config.planModels("chatgpt", account)).toBeUndefined();
    expect(config.activeModel()).toMatchObject({ ref, account });
  });
});

it("stores the account beside the previous model format and restores it independently", () => {
  const { config, local } = setup();
  const account = "11111111-2222-4333-8444-555555555555";
  const model = "chatgpt/gpt-a@medium";
  config.setModel(model, account);
  const stored = JSON.parse(local.get("based.ai.models")!);
  expect(stored).toMatchObject({ model, account });
  expect(stored.taskDefault).not.toContain(account);
  const restored = new AiConfig({ storage: { getItem: k => local.get(k) ?? null, setItem: () => {} }, secrets: () => new SecretStore(memoryKV()), server: () => ({ url: SERVER, token: "t" }) });
  expect(restored.activeModel()).toMatchObject({ ref: model, model: "gpt-a@medium", account });
  expect(restored.taskModel(model, account)).toMatchObject({ ref: model, account });
  expect(restored.taskModel(model)?.account).toBeUndefined();
  config.setModel(model);
  expect(JSON.parse(local.get("based.ai.models")!).account).toBeUndefined();
});
