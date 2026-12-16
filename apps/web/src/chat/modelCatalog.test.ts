// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it, vi } from "vitest";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { AiConfig } from "./aiConfig.js";
import { loadModels, modelServer, needsFreshKey } from "./modelCatalog.js";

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
});
