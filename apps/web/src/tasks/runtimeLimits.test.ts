// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Hat ein anderes Konto am Auftrag mitgeschrieben, führt die App den Lauf aus, aber ohne das Postfach dieses Kontos.
import { MAIN_AGENT_ID } from "@based/brain";
import { afterEach, expect, it, vi } from "vitest";
import type { AiConfig } from "../chat/aiConfig.js";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";
import { TasksRuntime } from "./runtime.js";

const read = vi.hoisted(() => vi.fn(async () => ({ text: "Private offer" })));
vi.mock("../mail/store.js", async (original) => ({
  ...(await original<object>()),
  mailStore: () => ({ ready: async () => undefined, tools: () => ({ specs: [{ name: "mail_list", description: "", inputSchema: { type: "object" } }], isWrite: () => false, call: read }) }),
}));
afterEach(() => { syncConfig.set(undefined); vi.unstubAllGlobals(); read.mockClear(); });

it.each([[true, 0], [false, 1]])("limited %s: reads the mailbox %i times", async (limited, times) => {
  syncConfig.set({ url: "https://s", token: "t" });
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ granted: true, ...(limited && { personal: false }) })));
  const client = {
    getState: () => ({ agents: { main: {}, runs: [] } }), subscribe: () => () => undefined, chatToolSpecs: async () => ({ specs: [], write: [] }), agents: async () => undefined,
  } as unknown as StoreClient;
  const runtime = new TasksRuntime(client, { subscribe: () => () => undefined, taskModel: () => undefined } as unknown as AiConfig, () => undefined);
  runtime["runScript"] = { script: [{ tool: "mail_list", input: {} }, { text: "Done." }] as never, delayMs: 0 };
  expect(await runtime["reserve"]("r", "0.0", "a")).toBe(true);
  const engine = await runtime["agentEngine"]({ runID: "r", agentID: MAIN_AGENT_ID, policy: { mode: "free" } });
  for await (const event of engine!.run({ system: "", prompt: "Look" }, new AbortController().signal)) void event;
  expect(read).toHaveBeenCalledTimes(times);
});
