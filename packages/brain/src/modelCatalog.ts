// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { z } from "zod";

// Reviewed snapshots ship with Based. Never fetch a catalogue using account or request data.
const capability = z.boolean().nullable();
const limit = z.number().int().positive().nullable();
const rate = z.number().finite().positive();
const snapshot = z.strictObject({
  version: z.number().int().positive(),
  asOf: z.iso.date(),
  source: z.string().trim().min(1),
  currency: z.literal("USD"),
  unit: z.literal("millionTokens"),
  entries: z.array(z.strictObject({
    provider: z.string().regex(/^[a-z0-9._-]+$/),
    model: z.string().regex(/^\S+$/),
    access: z.enum(["api", "subscription", "local"]),
    source: z.string().trim().min(1).optional(),
    contextTokens: limit, outputTokens: limit, images: capability, tools: capability,
    estimate: z.strictObject({ input: rate, output: rate, cachedInput: rate.optional() }).nullable(),
  })).min(1),
});
type Snapshot = z.infer<typeof snapshot>;
type Entry = Snapshot["entries"][number];
const key = (entry: Entry) => entry.access + ":" + entry.provider + "/" + entry.model;

/** Atomic replacement from trusted release data only. No entry grants a connection or selects a model. */
export function updateModelCatalog(previous: Snapshot, candidate: unknown): Snapshot {
  const result = snapshot.safeParse(candidate);
  if (!result.success || result.data.version <= previous.version || result.data.asOf < previous.asOf) return previous;
  const keys = new Set(result.data.entries.map(key));
  if (keys.size !== result.data.entries.length || previous.entries.some(e => !keys.has(key(e)))
    || result.data.entries.some(e => (e.access === "api") !== !!e.estimate)) return previous;
  return result.data;
}

// Internal planning estimates from ContextBudget, ModelEngine and the two native API adapters.
// GPT-4.1 standard API rates and limits: https://developers.openai.com/api/docs/models/gpt-4.1
// Other provider output limits remain unknown. The engine's default reply size is not such a limit.
export const MODEL_CATALOG = snapshot.parse({
  version: 2, asOf: "2027-01-01", source: "Based / ContextBudget, API adapters and ModelPricing",
  currency: "USD", unit: "millionTokens",
  entries: [
    { provider: "anthropic", model: "claude-sonnet-5-5", access: "api", contextTokens: 200000,
      outputTokens: null, images: true, tools: true, estimate: { input: 3, output: 15 } },
    { provider: "anthropic", model: "claude-opus-5-5", access: "api", contextTokens: 200000,
      outputTokens: null, images: true, tools: true, estimate: { input: 5, output: 25 } },
    { provider: "openai", model: "gpt-4.1", access: "api", contextTokens: 1047576,
      source: "OpenAI GPT-4.1 API model page",
      outputTokens: 32768, images: true, tools: true, estimate: { input: 2, output: 8, cachedInput: 0.5 } },
  ],
});

export function modelDetails(provider: string, model: string, access: Entry["access"],
  client: { images?: boolean; tools?: boolean } = {}, catalog = MODEL_CATALOG) {
  const entry = catalog.entries.find(e => e.provider === provider && e.model === model && e.access === access);
  return {
    provider, model, access,
    images: client.images === false ? false : entry?.images ?? null,
    tools: client.tools === false ? false : entry?.tools ?? null,
    contextTokens: entry?.contextTokens ?? null, outputTokens: entry?.outputTokens ?? null,
    estimate: entry?.estimate ? { ...entry.estimate, currency: catalog.currency, unit: catalog.unit } : null,
    source: entry?.source ?? (entry ? catalog.source : null), asOf: entry ? catalog.asOf : null, version: catalog.version,
  };
}
