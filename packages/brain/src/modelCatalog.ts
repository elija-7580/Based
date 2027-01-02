// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { z } from "zod";
import { MODEL_CATALOG_RELEASES } from "./modelCatalogReleases.js";

// Reviewed snapshots ship with Based (modelCatalogReleases.ts). Never fetch a catalogue using account or request data.
const capability = z.boolean().nullable();
const limit = z.number().int().positive().nullable();
const rate = z.number().finite().positive();
const shape = z.strictObject({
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
type Snapshot = z.infer<typeof shape>;
type Entry = Snapshot["entries"][number];
const key = (entry: Entry) => entry.access + ":" + entry.provider + "/" + entry.model;
/** One entry per access and model, an estimate exactly for API access, and no entry reviewed after its release. */
const snapshot = shape.refine(({ entries, asOf }) => new Set(entries.map(key)).size === entries.length
  && entries.every(e => (e.access === "api") === !!e.estimate && (e.asOf ?? "") <= asOf));

/** Atomic replacement from trusted release data only. No entry grants a connection or selects a model. */
export function updateModelCatalog(previous: Snapshot, candidate: unknown): Snapshot {
  const result = snapshot.safeParse(candidate);
  if (!result.success || result.data.version <= previous.version || result.data.asOf < previous.asOf) return previous;
  const keys = new Set(result.data.entries.map(key));
  return previous.entries.every(e => keys.has(key(e))) ? result.data : previous;
}

/** Applies the shipped releases in order. A faulty release is skipped as a whole, the last valid one stays in use. */
export function loadModelCatalog(releases: readonly unknown[]): Snapshot {
  const [first, ...later] = releases;
  return later.reduce<Snapshot>((current, release) => updateModelCatalog(current, release), snapshot.parse(first));
}

export const MODEL_CATALOG = loadModelCatalog(MODEL_CATALOG_RELEASES);

/** `unknown`: nobody knows how this access is billed. No entry matches it, so every fact stays open. */
export function modelDetails(provider: string, model: string, access: Entry["access"] | "unknown",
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
