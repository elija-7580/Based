// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { AgentStore, ChatTurnBuilder, runTurn, type StoredChatEvent } from "@based/brain";
import { agentDetail } from "@based/brain/home";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import type { ServerProvider } from "../connections/serverAgents.js";
import type { StoreClient } from "../worker/client.js";
import { AiConfig, type ModelChoice, type ProviderKind } from "./aiConfig.js";
import { usageLine } from "./ChatMessages.js";
import { compareAnswer, metrics } from "./compare.js";
import { modelPreview, modelText } from "./modelChoices.js";
import { recordChatRun } from "./runtime.js";
import { ServerRuntime } from "./serverRuntime.js";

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

/** The same call answered by a synthetic Based server. */
const serverAnswering = (async () => new Response(JSON.stringify({
  result: { message: { role: "assistant", content: "Done" }, usage: { inputTokens: 1000, outputTokens: 100 }, thinking: "" },
}) + "\n")) as unknown as typeof globalThis.fetch;

async function everywhere(kind: ProviderKind, baseURL: string, model: string) {
  const secrets = new SecretStore(memoryKV());
  const config = new AiConfig({ storage: undefined, secrets: () => secrets });
  config.setProvider(kind, { baseURL, models: [model] });
  await config.setKey(kind, "synthetic");
  return follow(config, config.models().find((m) => m.ref === `${kind}/${model}`)!, answering);
}

/** The server's own default model, with what this server reports about its Ollama. */
async function throughServer(ref: string, report: Partial<ServerProvider>) {
  const server = () => ({ url: "https://based.example.com", token: "synthetic" });
  const runtime = new ServerRuntime({ server });
  runtime.note({ providers: [{ id: "ollama", ready: true, summary: "Test", ...report }], model: { ready: true, source: "server", ref } });
  const secrets = new SecretStore(memoryKV());
  const config = new AiConfig({ storage: undefined, secrets: () => secrets, server, runtime: () => runtime });
  return follow(config, config.serverDefault()!, serverAnswering);
}

/** One model through every place that states its cost: selection, chat, comparison and the details of the stored run. */
async function follow(config: AiConfig, choice: ModelChoice, fetch: typeof globalThis.fetch) {
  const signal = new AbortController().signal;

  const engine = await config.engine(choice, { fetch });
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
    compared: metrics(await compareAnswer(await config.engine(choice, { fetch }), choice.ref, "Hi", signal)),
    run: agents.run(id)!.data.usage,
    details: agentDetail(id, agents.snapshot(), Date.now())!.metrics.find((m) => m.label === "Cost")!.sub,
  };
}

describe("cost basis from the selection to the run details", () => {
  it("calls the user's own Ollama local everywhere, whatever its model is named", async () => {
    const shown = await everywhere("ollama", LOOPBACK, "gpt-4.1");
    expect(shown.selected).toBe("Local");
    expect(shown.preview).toMatch(/Local$/);
    expect(shown.chat).toMatch(/tokens · Local$/);
    expect(shown.compared).toMatch(/1100 tokens · Local$/);
    expect(shown.run).toEqual({ inputTokens: 1000, outputTokens: 100, costUSD: 0, costBasis: "local" });
    expect(shown.details).toBe("Local");
  });

  it("does not claim a cost for a compatible server on this computer, which can be a proxy to a paid service", async () => {
    const shown = await everywhere("compatible", LOOPBACK, "gpt-4.1");
    expect(shown.selected).toBe("Local · Billing unknown");
    for (const text of [shown.preview, shown.chat, shown.compared, shown.details]) expect(text).toMatch(/API price unknown$/);
    expect(shown.compared).toContain("≈ $");
    expect(shown.run.costUSD).toBeGreaterThan(0);
    expect(shown.run.costBasis).toBe("unknown");
  });

  it("marks the amount for a remote compatible server as a guess, even with a known model name", async () => {
    const shown = await everywhere("compatible", REMOTE, "gpt-4.1");
    expect(shown.selected).toBe("Remote · May charge");
    for (const text of [shown.preview, shown.chat, shown.compared, shown.details]) expect(text).toMatch(/API price unknown$/);
    expect(shown.run.costBasis).toBe("unknown");
  });

  it.each([["a remote Ollama server", REMOTE, "llama-synthetic"], ["a model from Ollama's cloud", LOOPBACK, "llama-synthetic:120b-cloud"]])("does not call %s free", async (_name, baseURL, model) => {
    const shown = await everywhere("ollama", baseURL, model);
    expect(shown.selected).toBe("Remote · May charge");
    for (const text of [shown.preview, shown.chat, shown.compared, shown.details]) expect(text).toMatch(/API price unknown$/);
    // Budget rules count this estimate. A blanket zero would let the call pass any limit.
    expect(shown.compared).toContain("≈ $");
    expect(shown.run.costUSD).toBeGreaterThan(0);
    expect(shown.run.costBasis).toBe("unknown");
  });

  it("calls the server's Ollama local only when the server says it runs on its own computer", async () => {
    const own = await throughServer("ollama/llama-synthetic", { local: true });
    expect(own.selected).toBe("Local · Server");
    for (const text of [own.preview, own.chat, own.compared, own.details]) expect(text).toMatch(/Local$/);
    expect(own.run).toEqual({ inputTokens: 1000, outputTokens: 100, costUSD: 0, costBasis: "local" });

    const elsewhere = await throughServer("ollama/llama-synthetic", {});
    expect(elsewhere.selected).toBe("Ollama API");
    for (const text of [elsewhere.preview, elsewhere.chat, elsewhere.compared, elsewhere.details]) expect(text).toMatch(/API price unknown$/);
    expect(elsewhere.run.costUSD).toBeGreaterThan(0);
    expect(elsewhere.run.costBasis).toBe("unknown");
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
