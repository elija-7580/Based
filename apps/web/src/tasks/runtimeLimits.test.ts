// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Hat ein anderes Konto am Auftrag mitgeschrieben, führt die App den Lauf aus, aber ohne das Postfach dieses Kontos.
import { MAIN_AGENT_ID } from "@based/brain";
import { afterEach, expect, it, vi } from "vitest";
import type { AiConfig } from "../chat/aiConfig.js";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";
import { waitReason } from "../home/waitReason.js";
import { RUN_UNSEEN } from "./runClaims.js";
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

it("says at a waiting run that the server does not know it yet", async () => {
  vi.useFakeTimers();
  syncConfig.set({ url: "https://s", token: "t" });
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ granted: false, unknown: true })));
  const agents = vi.fn(async () => undefined);
  const client = { getState: () => ({ agents: { main: {}, runs: [] } }), subscribe: () => () => undefined, agents } as unknown as StoreClient;
  const runtime = new TasksRuntime(client, { subscribe: () => () => undefined, taskModel: () => undefined } as unknown as AiConfig, () => undefined);
  for (let round = 0; round < 2; round++) {
    const asked = runtime["reserve"]("r", "0.0", "a");
    await vi.runAllTimersAsync();
    expect(await asked).toBe(false);
  }
  vi.useRealTimers();
  const notes = (agents.mock.calls as unknown as [{ op: string }][]).map(([call]) => call).filter(call => call.op === "updateRun");
  expect(notes).toEqual([{ op: "updateRun", id: "r", patch: { expectedQueuedStep: "0.0", result: RUN_UNSEEN } }]);
  expect(waitReason({ status: "queued", result: RUN_UNSEEN }, Date.now())).toBe(RUN_UNSEEN);
});
