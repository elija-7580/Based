// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it, vi } from "vitest";
import { addCompanyPolicySource, checkCompanyPolicy, MODEL_CATALOG, ModelEngine, ModelPolicyError, type CompanyPolicy } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { anthropicAgentEngine, ServerAgents } from "../src/agent-engine.js";

it("requires a metered run for paid streams under a cap and checks revocation before sending", async () => {
  const store = new WorkspaceStore({ node: "rules", persistence: new MemoryPersistence() });
  const fetch = vi.fn(async () => { throw new Error("unexpected network"); });
  const env = { BASED_ANTHROPIC_API_KEY: "test", BASED_AGENT_MODEL: "anthropic/claude-test" };
  const server = new ServerAgents(store, { env, fetch });
  let execution: NonNullable<CompanyPolicy["execution"]> = {};
  const stop = addCompanyPolicySource(() => ({ v: 1, execution }), store);
  try {
    const policy = { mode: "free" as const };
    const engine = await server.engine()({ policy, runID: "one" });
    expect(engine).toBeInstanceOf(ModelEngine);
    const route = await server.chatProvider(env.BASED_AGENT_MODEL);
    expect(route).toBeDefined();
    execution = { monthlyBudgetEUR: 10 };
    await expect(route!.provider.stream([], { model: route!.model, tools: [], maxTokens: 10 })).rejects.toThrow("metered");
    await expect(server.chatProvider(env.BASED_AGENT_MODEL)).rejects.toThrow("metered");
    await expect(server.engine()({ policy })).rejects.toThrow("metered");
    execution = { providers: [] };
    await expect((engine as ModelEngine).textOnlyOnce("test", "test", new AbortController().signal)).rejects.toThrow(ModelPolicyError);
    expect(() => anthropicAgentEngine(store, { apiKey: "test", fetch })({ policy })).toThrow(ModelPolicyError);
    expect(fetch).not.toHaveBeenCalled();
  } finally { stop(); }
});

it("never authorises API credits as a subscription fallback", () => {
  for (const subscriptionFallback of ["openai/auto", "claude/opus", "chatgpt/auto ", true]) {
    expect(checkCompanyPolicy({ execution: { subscriptionFallback } }).ok).toBe(false);
  }
});

it("reports estimates only for configured models without adding catalogue routes", async () => {
  const store = new WorkspaceStore({ node: "models", persistence: new MemoryPersistence() });
  const server = new ServerAgents(store, { env: { BASED_OPENAI_API_KEY: "test", BASED_AGENT_MODEL: "openai/gpt-4.1" } });
  const status = await server.status();
  expect(status.filter(p => p.details)).toHaveLength(1);
  expect(status.find(p => p.id === "openai")?.details).toMatchObject([{ provider: "openai", access: "api", model: "gpt-4.1",
    estimate: { input: 2, output: 8, currency: "USD" }, version: MODEL_CATALOG.version }]);
  expect(await server.chatProvider("anthropic/claude-sonnet-5-5")).toBeUndefined();
});
