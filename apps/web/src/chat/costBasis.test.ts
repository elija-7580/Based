// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { AgentStore, ChatTurnBuilder, runTurn, type StoredChatEvent } from "@based/brain";
import { agentDetail } from "@based/brain/home";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import type { StoreClient } from "../worker/client.js";
import { AiConfig, type ProviderKind } from "./aiConfig.js";
import { usageLine } from "./ChatMessages.js";
import { compareAnswer, metrics } from "./compare.js";
import { modelPreview, modelText } from "./modelChoices.js";
import { recordChatRun } from "./runtime.js";

const LOOPBACK = "http://localhost:1234/v1";
const REMOTE = "https://models.example.com/v1";

/** A synthetic model server: one text and 1,000 input and 100 output tokens per call. */
const answering = (async () => {
  const frames = [
    { choices: [{ index: 0, delta: { content: "Done" }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
    { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100 } },
  ];
  return new Response(frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
}) as unknown as typeof globalThis.fetch;

/** The same model through every place that states its cost: selection, chat, comparison and the details of the stored run. */
async function everywhere(kind: ProviderKind, baseURL: string, model: string) {
  const secrets = new SecretStore(memoryKV());
  const config = new AiConfig({ storage: undefined, secrets: () => secrets });
  config.setProvider(kind, { baseURL, models: [model] });
  await config.setKey(kind, "synthetic");
  const choice = config.models().find((m) => m.ref === `${kind}/${model}`)!;
  const signal = new AbortController().signal;

  const engine = await config.engine(choice, { fetch: answering });
  const events: StoredChatEvent[] = [];
  const turn = new ChatTurnBuilder();
  for await (const event of runTurn(engine, { prompt: "Hi" }, signal)) {
    events.push(event);
    turn.apply(event);
  }

  const agents = new AgentStore(new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() }));
  const client = { agents: async (op: { data: Parameters<AgentStore["createRun"]>[0]; id: string }) => agents.createRun(op.data, op.id) };
  const { id } = await recordChatRun(client as unknown as Pick<StoreClient, "agents">, { prompt: "Hi", events }, []);

  return {
    selected: modelText(config, choice).detail,
    preview: modelPreview(config, choice),
    chat: usageLine(turn.usage),
    compared: metrics(await compareAnswer(await config.engine(choice, { fetch: answering }), choice.ref, "Hi", signal)),
    run: agents.run(id)!.data.usage,
    details: agentDetail(id, agents.snapshot(), Date.now())!.metrics.find((m) => m.label === "Cost")!.sub,
  };
}

describe("cost basis from the selection to the run details", () => {
  it.each(["compatible", "ollama"] as const)("calls the user's own %s server local everywhere, whatever its model is named", async (kind) => {
    const shown = await everywhere(kind, LOOPBACK, "gpt-4.1");
    expect(shown.selected).toBe("Local");
    expect(shown.preview).toMatch(/Local$/);
    expect(shown.chat).toMatch(/tokens · Local$/);
    expect(shown.compared).toMatch(/1100 tokens · Local$/);
    expect(shown.run).toEqual({ inputTokens: 1000, outputTokens: 100, costUSD: 0, costBasis: "local" });
    expect(shown.details).toBe("Local");
  });

  it("marks the amount for a remote compatible server as a guess, even with a known model name", async () => {
    const shown = await everywhere("compatible", REMOTE, "gpt-4.1");
    expect(shown.selected).toBe("Remote · May charge");
    for (const text of [shown.preview, shown.chat, shown.compared, shown.details]) expect(text).toMatch(/API price unknown$/);
    expect(shown.run.costBasis).toBe("unknown");
  });

  it("does not call a remote Ollama server free", async () => {
    const shown = await everywhere("ollama", REMOTE, "llama-synthetic");
    expect(shown.selected).toBe("Remote · May charge");
    for (const text of [shown.preview, shown.chat, shown.compared, shown.details]) expect(text).toMatch(/API price unknown$/);
    expect(shown.compared).not.toContain("$");
    expect(shown.run.costBasis).toBe("unknown");
  });

  it.each([["the provider itself", "https://api.openai.com/v1"], ["a proxy on this computer", LOOPBACK]])("keeps the catalogue price for an API through %s", async (_name, baseURL) => {
    const shown = await everywhere("openai", baseURL, "gpt-4.1");
    expect(shown.selected).toBe("OpenAI API");
    expect(shown.preview).toContain("2 USD input, 8 USD output");
    expect(shown.compared).toMatch(/≈ \$0\.00280$/);
    expect(shown.run.costUSD).toBeCloseTo(0.0028, 8);
    expect(shown.run.costBasis).toBe("api");
    for (const text of [shown.chat, shown.compared]) expect(text).not.toMatch(/unknown|Local|Subscription/);
    expect(shown.details).toBeUndefined();
  });

  it("marks an API model without a catalogue entry as unknown", async () => {
    const shown = await everywhere("openai", "https://api.openai.com/v1", "gpt-synthetic");
    expect(shown.selected).toBe("OpenAI API");
    for (const text of [shown.preview, shown.chat, shown.compared, shown.details]) expect(text).toMatch(/API price unknown$/);
  });
});
