// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { MODEL_CATALOG, modelDetails, priceFor, priceUnknown, updateModelCatalog } from "../src/pricing.js";
import { addUsage, ZERO_USAGE } from "../src/turn.js";

it("keeps access, provider, client restrictions and unknown capabilities separate", () => {
  const model = "gpt-4.1";
  expect(modelDetails("openai", model, "api")).toMatchObject({ images: true, contextTokens: 1047576, outputTokens: 32768,
    estimate: { ...priceFor("openai/" + model), currency: "USD", unit: "millionTokens" } });
  expect(modelDetails("openai", model, "api", { images: false }).images).toBe(false);
  for (const other of [modelDetails("openai", model, "subscription"), modelDetails("ollama", model, "local"),
    modelDetails("compatible", model, "api")]) expect(other).toMatchObject({ images: null, tools: null, estimate: null });
});

it("retains the last good offline snapshot and keeps previous estimates on a price change", () => {
  const old = MODEL_CATALOG;
  const entry = old.entries[0]!;
  const prior = modelDetails(entry.provider, entry.model, entry.access);
  const next = updateModelCatalog(old, { ...old, version: old.version + 1, entries: [
    { ...entry, estimate: { input: 7, output: 25 } }, ...old.entries.slice(1), { ...entry, provider: "other", images: false },
  ] });
  expect(modelDetails(entry.provider, entry.model, entry.access, {}, next).estimate?.input).toBe(7);
  expect(modelDetails("other", entry.model, entry.access, {}, next).images).toBe(false);
  expect(prior.estimate?.input).toBe(entry.estimate?.input);
  for (const invalid of [undefined, old, { ...next, version: next.version + 1, entries: [entry] },
    { ...next, version: next.version + 1, entries: [...next.entries, entry] }, { ...next, version: next.version + 1, asOf: "invalid" },
    { ...next, version: next.version + 1, entries: [{ ...entry, asOf: "2999-01-01" }, ...next.entries.slice(1)] }])
    expect(updateModelCatalog(next, invalid)).toBe(next);
});

// Reviewed on 2027-01-02: https://platform.claude.com/docs/en/about-claude/pricing and the model pages.
it.each([
  ["claude-sonnet-5-5", 2, 10, 0.1], ["claude-sonnet-5-6", 2, 10, 0.1],
  ["claude-opus-5-5", 4, 20, 0.2], ["claude-opus-5-6", 4, 20, 0.2], ["claude-opus-5", 5, 25, 0.5],
  ["claude-fable-5-1", 10, 50, 0.25], ["claude-fable-5-2", 8, 40, 0.2],
])("matches the published API rates and limits of %s", (model, input, output, cachedInput) => {
  expect(modelDetails("anthropic", model, "api")).toMatchObject({ contextTokens: 1000000, outputTokens: 128000,
    images: true, tools: true, estimate: { input, output, cachedInput }, asOf: "2027-01-02" });
  expect(modelDetails("anthropic", model, "subscription").estimate).toBeNull();
});

it("dates every entry by its own review", () => {
  expect(modelDetails("openai", "gpt-4.1", "api")).toMatchObject({ source: "OpenAI GPT-4.1 API model page", asOf: "2027-01-01" });
  expect(modelDetails("openai", "missing", "api")).toMatchObject({ source: null, asOf: null });
});

it("calls a price unknown only when a paid route has no catalogue entry", () => {
  for (const ref of ["openai/gpt-5", "compatible/gpt-4.1", "anthropic/claude-haiku-5-5"]) expect(priceUnknown(ref)).toBe(true);
  for (const ref of ["openai/gpt-4.1", "anthropic/claude-opus-5-6", "claude/claude-opus-5-6", "chatgpt/auto", "ollama/llama3.1"])
    expect(priceUnknown(ref)).toBe(false);
});

it("keeps an unknown price visible in a chat total without adding the field to known ones", () => {
  const call = { inputTokens: 10, outputTokens: 5, costUSD: 0.01, estimated: true };
  const known = addUsage(ZERO_USAGE, call);
  expect(known).toEqual(call);
  const mixed = addUsage(addUsage(known, { ...call, priceUnknown: true }), call);
  expect(mixed).toMatchObject({ inputTokens: 30, priceUnknown: true });
});

it("reserves for a full cache write only on the matching API route", async () => {
  const { ModelEngine } = await import("../src/engine.js");
  const { meteredEngine } = await import("../src/agents/meteredEngine.js");
  const reserve = async (id: string) => {
    let amount = 0;
    const engine = new ModelEngine({ model: "same", system: "test", maxTokensPerReply: 1,
      provider: { id, displayName: "test", models: [], stream: async () => { throw new Error("never reached"); } },
      tools: { specs: [{ name: "test", description: "test", inputSchema: {} }], isWrite: () => false, call: async () => ({ text: "", isError: false }) },
    });
    const guarded = meteredEngine(engine, async patch => {
      if (typeof patch.reserveUSD === "number") amount = patch.reserveUSD;
      return undefined;
    }, async () => {});
    await expect(async () => {
      for await (const event of guarded.engine.run({ prompt: "test" }, new AbortController().signal)) {
        if (event.type === "failed") break;
      }
    }).rejects.toThrow("The run has stopped.");

    expect(guarded.state.started).toBe(false);
    return amount;
  };
  const regular = await reserve("compatible");
  expect(regular).toBeGreaterThan(0);
  const output = 15 / 1000000;
  expect(await reserve("anthropic")).toBeCloseTo((regular - output) * 1.25 + output, 12);
});

it("discounts only confirmed inclusive cache reads on a matching API price", async () => {
  const { OpenAIStream } = await import("../src/providers/openai.js");
  const { estimateCost } = await import("../src/pricing.js");
  const usage = (cached_tokens: number) => {
    const stream = new OpenAIStream();
    stream.apply({ data: JSON.stringify({ choices: [{ finish_reason: "stop" }], usage: {
      prompt_tokens: 1000000, completion_tokens: 100000, prompt_tokens_details: { cached_tokens },
    } }) }, () => {});
    return stream.response().usage;
  };
  expect(estimateCost("openai/gpt-4.1", usage(500000))).toBeCloseTo(2.05);
  expect(estimateCost("openai/gpt-4.1", usage(1000001))).toBeCloseTo(2.8);
  expect(estimateCost("compatible/gpt-4.1", usage(500000))).toBeCloseTo(4.5);
});
