// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { MODEL_CATALOG_RELEASES } from "../src/modelCatalogReleases.js";
import { costBasis, costNote, estimateCost, loadModelCatalog, MODEL_CATALOG, modelDetails, NO_USAGE, priceFor, sumUsage, updateModelCatalog } from "../src/pricing.js";
import { addUsage, ZERO_USAGE } from "../src/turn.js";

it("keeps access, provider, client restrictions and unknown capabilities separate", () => {
  const model = "gpt-4.1";
  expect(modelDetails("openai", model, "api")).toMatchObject({ images: true, contextTokens: 1047576, outputTokens: 32768,
    estimate: { ...priceFor("openai/" + model), currency: "USD", unit: "millionTokens" } });
  expect(modelDetails("openai", model, "api", { images: false }).images).toBe(false);
  for (const other of [modelDetails("openai", model, "subscription"), modelDetails("ollama", model, "local"),
    modelDetails("compatible", model, "api"), modelDetails("openai", model, "unknown")])
    expect(other).toMatchObject({ images: null, tools: null, estimate: null });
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

it("loads the newest shipped release and stays on the last valid one when a release is faulty", () => {
  const releases = MODEL_CATALOG_RELEASES as { version: number; asOf: string; entries: { model: string; estimate: object }[] }[];
  const newest = releases.at(-1)!, before = releases.slice(0, -1);
  expect(MODEL_CATALOG.version).toBe(newest.version);
  expect(releases.every((r, i) => i === 0 || loadModelCatalog(releases.slice(0, i + 1)).version === r.version)).toBe(true);
  const claude = (catalog = MODEL_CATALOG) => modelDetails("anthropic", "claude-opus-5-6", "api", {}, catalog);
  expect(claude()).toMatchObject({ estimate: { input: 4 }, version: newest.version });
  const faulty = [
    { ...newest, entries: newest.entries.map(e => ({ ...e, estimate: { ...e.estimate, input: -1 } })) },
    { ...newest, entries: newest.entries.filter(e => e.model !== "gpt-4.1") },
    { ...newest, version: before.at(-1)!.version }, { ...newest, asOf: "2026-01-01" }, { ...newest, extra: true }, undefined,
  ];
  for (const release of faulty) {
    const kept = loadModelCatalog([...before, release]);
    expect(kept.version).toBe(before.at(-1)!.version);
    expect(claude(kept)).toEqual(claude(loadModelCatalog(before)));
    expect(modelDetails("openai", "gpt-4.1", "api", {}, kept).estimate).toMatchObject({ input: 2, output: 8 });
    // The next valid release still applies.
    expect(loadModelCatalog([...before, release, newest]).version).toBe(newest.version);
  }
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

it.each([
  ["openai/gpt-4.1", undefined, "api"], ["anthropic/claude-opus-5-6", false, "api"],
  // A familiar model name on another route, or one without an entry, is no proof of a price.
  ["openai/gpt-5", undefined, "unknown"], ["compatible/gpt-4.1", undefined, "unknown"], ["compatible/gpt-4.1", false, "unknown"],
  ["anthropic/claude-haiku-5-5", undefined, "unknown"],
  // These programs also run with an API account. Only a checked login proves the subscription, see reconnect.test.ts.
  ["claude/claude-opus-5-6", undefined, "unknown"], ["chatgpt/auto", undefined, "unknown"],
  ["apple/on-device", undefined, "local"], ["compatible/gpt-4.1", true, "local"], ["ollama/llama3.1", true, "local"],
  // Ollama at a remote address may charge, and so may one whose address nobody checked.
  ["ollama/llama3.1", false, "unknown"], ["ollama/llama3.1", undefined, "unknown"],
  // Ollama on this computer passes these on to its own cloud.
  ["ollama/gpt-oss:120b-cloud", true, "unknown"], ["ollama/glm-4.6:cloud", true, "unknown"],
] as const)("records the cost basis of %s (own server: %s) as %s", (model, local, basis) => {
  expect(costBasis(model, local)).toBe(basis);
});

it("charges nothing for the user's own server, whatever the model is called", () => {
  const usage = { inputTokens: 1000000, outputTokens: 100000 };
  for (const ref of ["compatible/gpt-4.1", "compatible/claude-opus-5-6", "ollama/llama3.1"]) expect(estimateCost(ref, usage, true)).toBe(0);
  expect(estimateCost("compatible/gpt-4.1", usage, false)).toBe(estimateCost("compatible/gpt-4.1", usage));
  for (const ref of ["compatible/gpt-4.1", "ollama/llama3.1"]) expect(estimateCost(ref, usage)).toBeGreaterThan(0);
  expect(estimateCost("ollama/gpt-oss:120b-cloud", usage, true)).toBeGreaterThan(0);
});

it("states a basis for a sum only when every part has one", () => {
  const call = { inputTokens: 10, outputTokens: 5, costUSD: 0.01 };
  const sum = (...parts: (ReturnType<typeof costBasis> | undefined)[]) =>
    parts.reduce((total, basis) => sumUsage(total, { ...call, ...(basis && { costBasis: basis }) }), NO_USAGE);
  expect(sum("local", "local")).toEqual({ inputTokens: 20, outputTokens: 10, costUSD: 0.02, costBasis: "local" });
  expect(sum("local", "subscription").costBasis).toBe("subscription");
  expect(sum("subscription", "api", "local").costBasis).toBe("api");
  for (const parts of [["api", "unknown"], ["unknown", "local", "api"], [undefined, "unknown"]] as const) expect(sum(...parts).costBasis).toBe("unknown");
  // Usage counted before the basis was recorded does not get one from later calls.
  for (const parts of [[undefined, "api"], ["local", undefined], [undefined, undefined, "subscription"]] as const)
    expect(sum(...parts)).not.toHaveProperty("costBasis");
  // An empty report, such as a pure context reading, changes nothing.
  expect(sumUsage(sum("api"), { inputTokens: 0, outputTokens: 0 }).costBasis).toBe("api");
  expect(sumUsage(sum(undefined), { inputTokens: 0, outputTokens: 0, costBasis: "subscription" })).not.toHaveProperty("costBasis");
  expect(NO_USAGE).toEqual({ inputTokens: 0, outputTokens: 0, costUSD: 0 });
});

it("adds a note only where an amount alone would mislead", () => {
  expect((["api", undefined, "unknown", "subscription", "local"] as const).map(costNote))
    .toEqual([undefined, undefined, "API price unknown", "Subscription", "Local"]);
});

it("keeps an unknown price visible in a chat total without adding the field to known ones", () => {
  const call = { inputTokens: 10, outputTokens: 5, costUSD: 0.01, estimated: true };
  const known = addUsage(ZERO_USAGE, call);
  expect(known).toEqual(call);
  const mixed = addUsage(addUsage(known, { ...call, costBasis: "unknown" }), call);
  expect(mixed).toMatchObject({ inputTokens: 30, estimated: true, costBasis: "unknown" });
});

it("reserves for a full cache write only on the matching API route", async () => {
  const { ModelEngine } = await import("../src/engine.js");
  const { meteredEngine } = await import("../src/agents/meteredEngine.js");
  const reserve = async (id: string, local?: boolean) => {
    let amount = 0;
    const engine = new ModelEngine({ model: "same", system: "test", maxTokensPerReply: 1,
      provider: { id, displayName: "test", models: [], local, stream: async () => { throw new Error("never reached"); } },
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
  expect(await reserve("compatible", true)).toBe(0);
  // Without a statement about its address, Ollama reserves from the budget like any other provider.
  expect(await reserve("ollama")).toBe(regular);
  expect(await reserve("ollama", false)).toBe(regular);
  expect(await reserve("ollama", true)).toBe(0);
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
