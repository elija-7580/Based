// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
// Wohin ein Foto oder PDF der Notiz ginge (Issue #1026). Modelle, Konten und Server sind erfunden; gefragt wird niemand.
import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { aiConfig, type ModelChoice } from "../chat/aiConfig.js";
import { serverRuntime } from "../chat/serverRuntime.js";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";
import { handoverTarget } from "./handoverTarget.js";

const HOME = { url: "https://workspace.example/", token: "test" };
const choice = (ref: string, more: Partial<ModelChoice> = {}): ModelChoice => ({ ref, kind: "anthropic", model: ref.split("/")[1]!, usable: true, ...more });
/** Was an diesem Gerät für „kein eigenes Modell“ gilt. */
let standard: ModelChoice | undefined, server: typeof HOME | undefined, serverModel: string | undefined, runs = false;

function workspace(main: { model?: string; account?: string } = {}): StoreClient {
  const agent = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  agent.saveMain((d) => { Object.assign(d, main); });
  return { getState: () => ({ agents: agent.snapshot() }) } as unknown as StoreClient;
}
beforeEach(() => {
  standard = choice("anthropic/one"); server = undefined; serverModel = undefined; runs = false;
  vi.spyOn(aiConfig(), "taskModel").mockImplementation((ref, account) => {
    const is = ref ? choice(ref) : standard;
    return is && account ? { ...is, account } : is;
  });
  vi.spyOn(syncConfig, "get").mockImplementation(() => server);
  const runtime = serverRuntime();
  vi.spyOn(runtime, "reservesQueue").mockImplementation(() => runs);
  vi.spyOn(runtime, "owns").mockImplementation(() => runs);
  vi.spyOn(runtime, "serverModel").mockImplementation(() => (serverModel ? { ref: serverModel } as ReturnType<typeof runtime.serverModel> : undefined));
  vi.spyOn(runtime, "providerList").mockReturnValue([]);
});
afterEach(() => { vi.restoreAllMocks(); });

it("ohne eigenes Modell am Main Agent ändert ein neues Standardmodell das Ziel", () => {
  const client = workspace(), before = handoverTarget(client);
  expect([before.model, before.place]).toEqual(["anthropic/one", "This device"]);
  expect(handoverTarget(client).key, "ohne Änderung bleibt es dasselbe").toBe(before.key);
  standard = choice("openai/two");
  const after = handoverTarget(client);
  expect(after.model).toBe("openai/two");
  expect(after.key).not.toBe(before.key);
  expect(after.stamp).not.toBe(before.stamp);
});

it("ein anderes Konto oder ein anderer Weg zum selben Modell ist ein anderes Ziel", () => {
  const client = workspace(), before = handoverTarget(client);
  standard = choice("anthropic/one", { account: "work" });
  const other = handoverTarget(client);
  expect([other.model, other.account]).toEqual(["anthropic/one", "work"]);
  expect(other.key).not.toBe(before.key);
  standard = choice("anthropic/one", { source: "plan" });
  expect(handoverTarget(client).key).not.toBe(before.key);
  expect(handoverTarget(workspace({ model: "anthropic/one", account: "home" })).account).toBe("home");
});

it("gibt dem Auftrag das gezeigte Modell und Konto mit und was am Main Agent selbst eingestellt ist", () => {
  const bare = workspace();
  expect(handoverTarget(bare).selection).toEqual({ model: "anthropic/one", main: {} });
  standard = choice("claude/plan", { account: "work" });
  expect(handoverTarget(bare).selection).toEqual({ model: "claude/plan", account: "work", main: {} });
  const own = { model: "chatgpt/own", account: "home" };
  expect(handoverTarget(workspace(own)).selection).toEqual({ ...own, main: own });
  // Ein Konto, das noch aus der Zeit mit einem Abo am Main Agent steht, gehört nicht zu diesem Modell.
  const left = { model: "anthropic/one", account: "home" };
  expect(handoverTarget(workspace(left)).selection).toEqual({ model: "anthropic/one", main: left });
  server = HOME; runs = true; serverModel = "openai/server";
  expect(handoverTarget(bare).selection).toEqual({ model: "openai/server", main: {} });
});

it("sagt nichts zu, wenn hier niemand das Modell kennt", () => {
  standard = undefined;
  expect(handoverTarget(workspace()).selection).toBeUndefined();
  standard = choice("auto");
  expect(handoverTarget(workspace()).selection).toBeUndefined();
  server = HOME; runs = true;
  expect(handoverTarget(workspace()).selection).toBeUndefined();
});

it("ein anderer Workspace ist auch mit demselben Modell ein anderes Ziel", () => {
  const one = workspace({ model: "anthropic/one" }), two = workspace({ model: "anthropic/one" });
  expect(handoverTarget(one).workspace).toBe(one);
  expect(handoverTarget(two).key).not.toBe(handoverTarget(one).key);
});

it("nennt den Server, der die Nachricht ausführt, und dessen Modell", () => {
  const client = workspace(), here = handoverTarget(client);
  server = HOME; runs = true; serverModel = "openai/server";
  const there = handoverTarget(client);
  expect([there.model, there.place]).toEqual(["openai/server", "https://workspace.example"]);
  expect(there.key).not.toBe(here.key);
  expect(there.refused).toBeUndefined();
  serverModel = "openai/next";
  expect(handoverTarget(client).key, "auch ein neues Modell am Server").not.toBe(there.key);
  // Dieselbe Adresse mit einer anderen Anmeldung.
  serverModel = "openai/server"; server = { ...HOME, token: "other" };
  expect(handoverTarget(client).key).not.toBe(there.key);
});

it("nennt den Grund, wenn dort keine Bilder ankommen, und verrät im Ziel keine Anmeldung", () => {
  const client = workspace({ model: "anthropic/one" });
  expect(handoverTarget(client).refused).toBe("Connect a server that runs your agents. Pictures kept.");
  server = { ...HOME, token: "secret-token" }; runs = true;
  const there = handoverTarget(client);
  expect(there.refused).toBeUndefined();
  expect(there.key + there.stamp).not.toContain("secret-token");
  vi.mocked(serverRuntime().providerList).mockReturnValue([{ id: "anthropic", ready: false }] as ReturnType<ReturnType<typeof serverRuntime>["providerList"]>);
  expect(handoverTarget(client).refused).toBe("Reconnect the selected provider. Pictures kept.");
});
