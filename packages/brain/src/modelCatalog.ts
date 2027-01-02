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
    /** Only when this entry was reviewed earlier than the rest of the catalogue. */
    asOf: z.iso.date().optional(),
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
    || result.data.entries.some(e => (e.access === "api") !== !!e.estimate || (e.asOf ?? "") > result.data.asOf)) return previous;
  return result.data;
}

// Claude standard API rates (cachedInput is a cache read): https://platform.claude.com/docs/en/about-claude/pricing
// Claude IDs and limits: https://platform.claude.com/docs/en/models/<name>/overview
// Claude Haiku 5.5 has no entry because its price depends on the prompt length, which one rate cannot express.
// GPT-4.1 standard API rates and limits: https://developers.openai.com/api/docs/models/gpt-4.1
const claude = (model: string, input: number, output: number, cachedInput: number) => ({
  provider: "anthropic", model, access: "api", contextTokens: 1000000, outputTokens: 128000,
  images: true, tools: true, estimate: { input, output, cachedInput },
});

export const MODEL_CATALOG = snapshot.parse({
  version: 3, asOf: "2027-01-02", source: "Claude API pricing and model pages",
  currency: "USD", unit: "millionTokens",
  entries: [
    claude("claude-sonnet-5-5", 2, 10, 0.1),
    claude("claude-opus-5-5", 4, 20, 0.2),
    claude("claude-sonnet-5-6", 2, 10, 0.1),
    claude("claude-opus-5-6", 4, 20, 0.2),
    claude("claude-opus-5", 5, 25, 0.5),
    claude("claude-fable-5-1", 10, 50, 0.25),
    claude("claude-fable-5-2", 8, 40, 0.2),
    { provider: "openai", model: "gpt-4.1", access: "api", contextTokens: 1047576,
      source: "OpenAI GPT-4.1 API model page", asOf: "2027-01-01",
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
    source: entry?.source ?? (entry ? catalog.source : null), asOf: entry ? entry.asOf ?? catalog.asOf : null, version: catalog.version,
  };
}
