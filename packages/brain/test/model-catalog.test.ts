// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { MODEL_CATALOG, modelDetails, priceFor, updateModelCatalog } from "../src/pricing.js";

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
  expect(prior.estimate?.input).toBe(3);
  for (const invalid of [undefined, old, { ...next, version: next.version + 1, entries: [entry] },
    { ...next, version: next.version + 1, entries: [...next.entries, entry] }, { ...next, version: next.version + 1, asOf: "invalid" }])
    expect(updateModelCatalog(next, invalid)).toBe(next);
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
