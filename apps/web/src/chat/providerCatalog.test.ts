// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Auswahl nach Anbieter: Modelllisten verbundener Anbieter, Wählen trägt ein, Anbieter ohne Zugang mit dem fehlenden Schritt.
import { describe, expect, it, vi } from "vitest";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { AiConfig } from "./aiConfig.js";
import { modelChoices } from "./modelChoices.js";

async function setup(o: { key?: boolean; ollama?: string[] } = {}) {
  const local = new Map<string, string>();
  local.set("based.ai", JSON.stringify({ v: 1, providers: { openai: { baseURL: "https://api.openai.com/v1", models: ["gpt-mine"] }, ollama: { baseURL: "http://localhost:11434/v1", models: o.ollama ?? [] } }, model: "openai/gpt-mine", permission: "ask" }));
  const storage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) };
  const secrets = new SecretStore(memoryKV());
  if (o.key !== false) await secrets.setSecret("ai:openai", "sk-test-secret");
  const calls: { url: string; auth: string | null }[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), auth: new Headers(init?.headers).get("authorization") });
    if (String(url).startsWith("http://localhost:11434")) return new Response(JSON.stringify({ data: [{ id: "llama-big" }, { id: "llama-small" }] }));
    return new Response(JSON.stringify({ data: [{ id: "gpt-mine" }, { id: "gpt-other" }, { id: "text-embedding-3" }, { id: "whisper-1" }, { id: "gpt-image-1" }] }));
  }) as typeof globalThis.fetch;
  const config = new AiConfig({ storage, secrets: () => secrets });
  await config.load();
  return { config, local, calls, fetch, storage, secrets };
}
const groups = (config: AiConfig, connect = true) => modelChoices(config, undefined, connect).map((r) => `${r.group}: ${r.label}`);

describe("Auswahl nach Anbieter", () => {
  it("ohne geholte Liste: eingetragene Modelle bei ihrem Anbieter, der Rest als „Not connected“ mit dem fehlenden Schritt", async () => {
    const { config } = await setup();
    expect(groups(config)).toEqual([
      "OpenAI: gpt-mine",
      "Not connected: Anthropic", "Not connected: Google Gemini", "Not connected: Mistral", "Not connected: DeepSeek", "Not connected: Ollama", "Not connected: ChatGPT", "Not connected: Claude", "Not connected: OpenRouter", "Not connected: OpenAI-compatible server",
    ]);
    expect(modelChoices(config, undefined, true).filter((r) => r.connect).map((r) => r.detail)).toEqual([
      "Add an API key…", "Add an API key…", "Add an API key…", "Add an API key…", "Add a local server…", "Sign in with your subscription…", "Sign in with your subscription…", "Add an API key…", "Add your own server…",
    ]);
    // Ohne Weg zum Verbinden (Agenten-Dialog) stehen sie nicht da.
    expect(groups(config, false)).toEqual(["OpenAI: gpt-mine"]);
  });

  it("Liste nur von verbundenen Anbietern, mit deren eigenem Schlüssel; keine Chat-fremden Modelle; 30 Minuten gemerkt", async () => {
    const { config, calls, fetch, local } = await setup({ ollama: ["llama-big"] });
    await Promise.all([config.loadCatalogs(false, fetch), config.loadCatalogs(false, fetch)]);
    expect(calls.sort((a, b) => b.url.localeCompare(a.url))).toEqual([{ url: "https://api.openai.com/v1/models", auth: "Bearer sk-test-secret" }, { url: "http://localhost:11434/v1/models", auth: null }]);
    expect(config.catalogModels().map((m) => m.ref)).toEqual(["openai/gpt-other", "ollama/llama-small"]);
    expect(groups(config, false).filter((g) => !g.startsWith("Choose per task"))).toEqual(["OpenAI: gpt-mine", "OpenAI: gpt-other", "Ollama: llama-big", "Ollama: llama-small"]);
    expect(local.get("based.ai.catalog")).not.toContain("sk-test-secret");
    await config.loadCatalogs(false, fetch);
    expect(calls).toHaveLength(2);
    await config.loadCatalogs(true, fetch);
    expect(calls).toHaveLength(4);
  });

  it("neuer Schlüssel: weder die gemerkte noch die gerade kommende Liste des alten bleibt", async () => {
    const { config, fetch } = await setup();
    await config.loadCatalogs(false, fetch);
    expect(config.catalogModels().map((m) => m.ref)).toEqual(["openai/gpt-other"]);
    let reply: (() => void) | undefined;
    const slow = (async (url: string, init?: RequestInit) => { await new Promise<void>((r) => { reply = r; }); return fetch(url, init); }) as typeof globalThis.fetch;
    const loading = config.loadCatalogs(true, slow);
    // Vor der Anfrage liest er den Schlüssel; wie lange das dauert, hängt vom Rechner ab.
    await vi.waitFor(() => expect(reply).toBeDefined());
    await config.saveProvider("openai", { baseURL: "https://api.openai.com/v1", models: ["gpt-mine"] }, "synthetic-new-key");
    expect(config.catalogModels()).toEqual([]);
    reply!();
    await loading;
    expect(config.catalogModels()).toEqual([]);
  });

  it("nicht lesbare Ablage heißt nicht „kein Schlüssel“", async () => {
    let locked = true;
    const store = new SecretStore(memoryKV());
    await store.setSecret("ai:openai", "synthetic-key");
    const config = new AiConfig({ storage: undefined, secrets: () => ({ hasSecret: async (k: string) => { if (locked) throw new Error("locked"); return store.hasSecret(k); } }) as unknown as SecretStore });
    await config.load();
    expect(config.getState()).toMatchObject({ keysUnreadable: true, hasKey: { openai: false } });
    locked = false;
    await config.load();
    expect(config.getState()).toMatchObject({ keysUnreadable: false, hasKey: { openai: true } });
  });

  it("ohne Schlüssel keine Anfrage; Ollama ohne eingetragenes Modell wird nicht von selbst angesprochen", async () => {
    const { config, calls, fetch } = await setup({ key: false });
    await config.loadCatalogs(false, fetch);
    expect(calls).toEqual([]);
    expect(config.catalogModels()).toEqual([]);
  });

  it("Wählen trägt das Modell ein; danach ist es ein eingetragenes Modell wie von Hand", async () => {
    const { config, fetch } = await setup();
    await config.loadCatalogs(false, fetch);
    expect(modelChoices(config).find((r) => r.id === "openai/gpt-other")).toMatchObject({ catalog: true, api: true, group: "OpenAI" });
    expect(config.addModel("openai/nope")).toBe(false);
    expect(config.addModel("openai/gpt-other")).toBe(true);
    config.setModel("openai/gpt-other");
    expect(config.getState().settings.providers.openai.models).toEqual(["gpt-mine", "gpt-other"]);
    expect(config.activeModel()).toMatchObject({ ref: "openai/gpt-other", usable: true });
    expect(config.catalogModels()).toEqual([]);
    expect(modelChoices(config).find((r) => r.id === "openai/gpt-other")?.catalog).toBeUndefined();
  });

  it("andere Adresse: die alte Liste zählt nicht mehr", async () => {
    const { config, fetch } = await setup();
    await config.loadCatalogs(false, fetch);
    config.setProvider("openai", { baseURL: "https://other.example/v1" });
    expect(config.catalogModels()).toEqual([]);
  });

  it("Favorit steht oben, nicht noch einmal bei seinem Anbieter", async () => {
    const { config, fetch } = await setup();
    await config.loadCatalogs(false, fetch);
    config.toggleFavorite("openai/gpt-other");
    expect(groups(config, false)).toEqual(["Favorites: gpt-other", "OpenAI: gpt-mine"]);
  });
});
