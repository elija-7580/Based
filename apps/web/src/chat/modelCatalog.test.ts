// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it, vi } from "vitest";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { AiConfig } from "./aiConfig.js";
import { KEY_NEEDS_HTTPS, keyNeedsHttps, loadModels, modelServer, needsFreshKey } from "./modelCatalog.js";

const signal = new AbortController().signal;
const key = "example-secret-for-tests";
const server = "https://mock.invalid";
const api = { models: ["first", "second"], baseURL: server + "/v1" };

describe("model connections", () => {
  it("does not store URL credentials or permit silently changing the target of a saved key", () => {
    expect(modelServer("https://user:pass@mock.invalid/v1")).toBeUndefined();
    expect(modelServer("https://mock.invalid/v1?key=abc")).toBeUndefined();
    expect(modelServer("file:///example")).toBeUndefined();
    expect(needsFreshKey(server, server + "/", true)).toBe(false);
    expect(needsFreshKey(server, "https://other.invalid", true)).toBe(true);
    expect(needsFreshKey(server, server + "/other", true)).toBe(true);
  });

  it("lists models with provider headers only, disallows redirects and removes duplicates", async () => {
    const request = vi.fn(async () => Response.json({ data: [{ id: "second" }, { id: "first" }, { id: "first" }, { id: key }, null] }));
    const ids = await loadModels({ kind: "anthropic", server, key, signal }, request);
    expect(ids).toEqual(["first", "second"]);
    expect(request).toHaveBeenCalledWith(server + "/v1/models", expect.objectContaining({
      headers: expect.objectContaining({ "x-api-key": key }), credentials: "omit", redirect: "error", cache: "no-store",
    }));
    await loadModels({ kind: "openai", server: api.baseURL, key, signal }, request);
    expect(request).toHaveBeenLastCalledWith(server + "/v1/models", expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "Bearer " + key }),
    }));
  });

  it("does not expose error documents or make requests without a required key", async () => {
    const request = vi.fn(async () => new Response(key, { status: 403 }));
    await expect(loadModels({ kind: "openai", server, signal }, request)).rejects.toThrow("Enter your API key");
    expect(request).not.toHaveBeenCalled();
    await expect(loadModels({ kind: "openai", server, signal, key }, request)).rejects.toThrow("denied access");
  });

  it("saves keys and models together and preserves explicit choices when adding a provider", async () => {
    const vault = new SecretStore(memoryKV());
    const store = new Map<string, string>();
    const config = new AiConfig({ storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, v); } }, secrets: () => vault });
    await config.saveProvider("openai", api, key);
    expect(config.activeModel()?.ref).toBe("openai/first");
    expect(await config.key("openai")).toBe(key);
    config.setModel("openai/second");
    await config.saveProvider("ollama", { baseURL: "http://localhost:11434/v1", models: ["local"] }, "");
    expect(config.activeModel()?.ref).toBe("openai/second");
    expect(config.isLocal(config.models().find((m) => m.kind === "ollama")!)).toBe(true);
    config.setProvider("ollama", { baseURL: server });
    expect(config.isLocal(config.models().find((m) => m.kind === "ollama")!)).toBe(false);
    expect([...store.values()].join("")).not.toContain(key);
    await expect(config.saveProvider("openai", { ...api, baseURL: "https://other.invalid/" }, "")).rejects.toThrow("API key");
    expect(config.getState().settings.providers.openai.baseURL).toBe(api.baseURL);
  });

  it("leaves the existing selection untouched on encrypted storage failure", async () => {
    const vault = new SecretStore(memoryKV());
    const config = new AiConfig({ storage: undefined, secrets: () => vault });
    await config.saveProvider("openai", api, key);
    const snapshot = config.getState();
    vi.spyOn(vault, "setSecret").mockRejectedValue(new Error("unavailable"));
    await expect(config.saveProvider("openai", { ...api, models: ["different"] }, "replacement")).rejects.toThrow("unavailable");
    expect(config.getState()).toBe(snapshot);
  });

  it("keeps endpoint and key paired when the settings cannot be stored", async () => {
    const vault = new SecretStore(memoryKV()), store = new Map<string, string>();
    let full = false;
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { if (full) throw new Error("full"); store.set(k, v); } };
    const config = new AiConfig({ storage, secrets: () => vault });
    await config.saveProvider("openai", api, key);
    full = true;
    await expect(config.saveProvider("openai", { ...api, baseURL: "https://other.invalid/v1" }, "synthetic-new")).rejects.toThrow("full");
    expect(config.getState().settings.providers.openai.baseURL).toBe(api.baseURL);
    // After a restart the old endpoint still gets the old key, never the new one.
    const again = new AiConfig({ storage, secrets: () => vault });
    expect(again.getState().settings.providers.openai.baseURL).toBe(api.baseURL);
    expect(await again.key("openai")).toBe(key);
  });
});

describe("a key travels encrypted, or stays in the own network", () => {
  const own = ["http://localhost:1234/v1", "http://127.0.0.1:11434", "http://127.1:11434", "http://[::1]:1234", "http://0.0.0.0:1234", "http://10.0.0.5:8000/v1",
    "http://172.16.0.2", "http://172.31.9.9", "http://192.168.178.20:1234/v1", "http://169.254.1.1", "http://100.64.0.1:1234", "http://100.127.255.254", "http://[fd7a:115c:a1e0::42]:1234",
    "http://[fe80::1]", "http://[::ffff:192.168.1.4]", "http://studio.local:1234/v1", "http://studio.local.", "http://box.tail1234.ts.net:1234", "http://nas:11434", "http://nas.fritz.box", "http://ai.home.arpa", "http://pc.lan"];
  const open = ["http://api.example.com/v1", "http://93.184.216.34", "http://172.32.0.1", "http://172.15.0.1", "http://100.63.255.255", "http://100.128.0.1", "http://192.169.0.1", "http://[2606:4700::1111]",
    "http://[::ffff:1.1.1.1]", "http://ts.net.example.com", "http://10.0.0.5.example.com", "http://evil-local.com", "http://fd00.example.com", "http://notts.net"];

  it("tells the own network and the tailnet from public hosts", () => {
    for (const url of own) expect(keyNeedsHttps(url), url).toBe(false);
    for (const url of open) expect(keyNeedsHttps(url), url).toBe(true);
    for (const url of open) expect(keyNeedsHttps(url.replace("http:", "https:")), url).toBe(false);
    expect(keyNeedsHttps("")).toBe(false);
  });

  it("lists models over http with a key only there, and without a key anywhere", async () => {
    const request = vi.fn(async () => Response.json({ data: [{ id: "one" }] }));
    await expect(loadModels({ kind: "compatible", server: "http://api.example.com/v1", key, signal }, request)).rejects.toThrow(KEY_NEEDS_HTTPS);
    expect(request).not.toHaveBeenCalled();
    expect(await loadModels({ kind: "compatible", server: "http://api.example.com/v1", signal }, request)).toEqual(["one"]);
    expect(await loadModels({ kind: "compatible", server: "http://192.168.1.4:1234/v1", key, signal }, request)).toEqual(["one"]);
  });

  it("applies to saving and to the model call itself, also for an address saved earlier", async () => {
    const vault = new SecretStore(memoryKV());
    const config = new AiConfig({ storage: undefined, secrets: () => vault });
    await config.load();
    await expect(config.saveProvider("compatible", { baseURL: "http://api.example.com/v1", models: ["one"] }, key)).rejects.toThrow(KEY_NEEDS_HTTPS);
    expect(await config.key("compatible")).toBeUndefined();
    await config.saveProvider("compatible", { baseURL: "http://192.168.1.4:1234/v1", models: ["one"] }, key);
    const choice = () => config.models().find((m) => m.ref === "compatible/one")!;
    expect((await config.provider(choice())).id).toBe("compatible");
    config.setProvider("compatible", { baseURL: "http://api.example.com/v1" });
    await expect(config.provider(choice())).rejects.toThrow(KEY_NEEDS_HTTPS);
    await config.setKey("compatible", undefined);
    expect((await config.provider(choice())).id).toBe("compatible");
  });
});

it("previews the precise API route without enabling it or transferring its price to another provider", async () => {
  const { modelPreview } = await import("./modelChoices.js");
  const config = new AiConfig({ storage: { getItem: () => null, setItem: () => {} }, secrets: () => new SecretStore(memoryKV()) });
  const choice = { kind: "openai" as const, model: "gpt-4.1", ref: "openai/gpt-4.1", usable: true, source: "server" as const };
  const preview = modelPreview(config, choice);
  expect(preview).toContain("Images: yes · Tools: yes · Context: 1,047,576 · Max output: 32,768");
  expect(preview).toContain("2 USD input, 8 USD output");
  expect(preview).toContain("OpenAI GPT-4.1 API model page (2027-01-01)");
  expect(modelPreview(config, { ...choice, kind: "compatible", ref: "compatible/gpt-4.1" })).toContain("API price unknown");
  // The server's Ollama can run anywhere. Only the server's own statement proves that it has no price per token.
  const ollama = { ...choice, kind: "ollama" as const, model: "llama-synthetic", ref: "ollama/llama-synthetic" };
  expect(modelPreview(config, ollama)).toMatch(/Max output: unknown · API price unknown$/);
  vi.spyOn(config, "providers").mockReturnValue([{ id: "ollama", name: "Ollama", kind: "key", ready: true, summary: "Test", isDefault: false, local: true }]);
  expect(modelPreview(config, ollama)).toMatch(/Max output: unknown · Local$/);
  const claude = { ...choice, kind: "anthropic" as const, model: "claude-opus-5-6", ref: "anthropic/claude-opus-5-6" };
  const limits = modelPreview(config, claude);
  expect(limits).toContain("Context: 1,000,000 · Max output: 128,000 · Based chats use up to 200,000");
  expect(limits).toContain("4 USD input, 20 USD output, 0.2 USD cached input");
  expect(limits).toContain("Claude API pricing and model pages (2027-01-02)");
  // A tiered price cannot be stated as one rate, so it stays unknown.
  expect(modelPreview(config, { ...claude, model: "claude-haiku-5-5", ref: "anthropic/claude-haiku-5-5" }))
    .toBe("Images: unknown · Tools: unknown · Context: unknown · Max output: unknown · API price unknown");
  expect(config.models().some(m => m.ref === choice.ref)).toBe(false);
});
