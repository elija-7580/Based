// Grobe Kostenschätzung aus dem Modellnamen (Swift `ModelPricing`, BasedBrain/Agent/AgentBudget.swift): Preisklassen
// in USD je Million Tokens. Nur eine Schätzung – im Chat als solche gekennzeichnet; lokale Modelle kosten nichts.
import { MODEL_CATALOG } from "./modelCatalog.js";
export { loadModelCatalog, MODEL_CATALOG, modelDetails, updateModelCatalog } from "./modelCatalog.js";
import type { Usage } from "./messages.js";

export interface Price {
  cachedInput?: number | undefined;
  input: number;
  output: number;
}

export const PRICE_CLASSES = {
  free: { input: 0, output: 0 },
  small: { input: 1, output: 5 },
  balanced: { input: 3, output: 15 },
  strong: { input: 5, output: 25 },
} as const satisfies Record<string, Price>;

/** Where a shown amount comes from. Only `api` rests on a checked catalogue price. */
export const COST_BASES = ["api", "unknown", "subscription", "local"] as const;
export type CostBasis = (typeof COST_BASES)[number];

const cataloguePrice = (model: string): Price | undefined =>
  MODEL_CATALOG.entries.find(e => e.access === "api" && e.provider + "/" + e.model === model)?.estimate ?? undefined;

/** Apple's model runs on the device itself. Every other provider can also be reached at a remote address. */
function onDevice(model: string): boolean {
  const ref = model.toLowerCase(), slash = ref.indexOf("/");
  return slash < 0 ? ref.includes("on-device") : ref.slice(0, slash) === "apple";
}

/** Ollama passes models with this tag on to its own cloud, even from an address on this computer. */
const CLOUD_TAG = /[:-]cloud$/i;

/** Runs without a price per token. Needs the provider's own statement (`AIProvider.local`), a provider name is no proof. */
export const runsLocally = (model: string, local: boolean | undefined): boolean =>
  onDevice(model) || (local === true && !CLOUD_TAG.test(model));

/** Preisklasse aus dem Modellnamen (Anbieter-Präfix erlaubt, z. B. „ollama/llama3“). Nur eine Schätzung, kein Beleg. */
export function priceFor(model: string): Price {
  const exact = cataloguePrice(model);
  if (exact) return { ...exact };
  // Neither a model name nor a provider name proves that a call costs nothing.
  if (onDevice(model)) return PRICE_CLASSES.free;
  const ref = model.toLowerCase();
  const m = ref.slice(ref.indexOf("/") + 1);
  if (["haiku", "mini", "flash", "nano", "small"].some((s) => m.includes(s))) return PRICE_CLASSES.small;
  if (["opus", "gpt-5", "-pro", "ultra"].some((s) => m.includes(s))) return PRICE_CLASSES.strong;
  return PRICE_CLASSES.balanced;
}

/**
 * The cost basis of one model call. `local` is the provider's own statement, see `AIProvider.local`. Names prove
 * neither a price nor free use. Only a checked login proves a subscription, so `CodexChatEngine` states that one.
 */
export function costBasis(model: string, local?: boolean): CostBasis {
  if (runsLocally(model, local)) return "local";
  return cataloguePrice(model) ? "api" : "unknown";
}

export interface CountedUsage {
  inputTokens: number;
  outputTokens: number;
  costUSD?: number | undefined;
  costBasis?: CostBasis | undefined;
}

export interface UsageSum {
  inputTokens: number;
  outputTokens: number;
  costUSD: number;
  /** What the amount rests on. Absent as soon as one part does not say. */
  costBasis?: CostBasis;
}

const isEmpty = (u: CountedUsage): boolean => !u.inputTokens && !u.outputTokens && !u.costUSD;

/**
 * The basis of a sum. One guessed part makes the whole amount a guess. A part without a recorded basis (older runs,
 * programs that only report an amount) leaves the sum without one instead of giving it a later label.
 */
function sumBasis(total: CountedUsage, added: CountedUsage): CostBasis | undefined {
  if (isEmpty(added)) return total.costBasis ?? (isEmpty(total) ? added.costBasis : undefined);
  if (isEmpty(total)) return added.costBasis;
  const parts = [total.costBasis, added.costBasis];
  if (parts.includes("unknown")) return "unknown";
  if (parts.includes(undefined)) return undefined;
  return parts.includes("api") ? "api" : parts.includes("subscription") ? "subscription" : "local";
}

export const NO_USAGE: UsageSum = { inputTokens: 0, outputTokens: 0, costUSD: 0 };

export function sumUsage(total: CountedUsage, added: CountedUsage): UsageSum {
  const basis = sumBasis(total, added);
  return {
    inputTokens: total.inputTokens + added.inputTokens,
    outputTokens: total.outputTokens + added.outputTokens,
    costUSD: (total.costUSD ?? 0) + (added.costUSD ?? 0),
    ...(basis && { costBasis: basis }),
  };
}

const BASIS_NOTES: Record<CostBasis, string | undefined> = {
  api: undefined, unknown: "API price unknown", subscription: "Subscription", local: "Local",
};

/** What stands next to an amount in chat, comparison and run details. A catalogue price needs no note. */
export const costNote = (basis: CostBasis | undefined): string | undefined => basis && BASIS_NOTES[basis];

/** Prompt-Cache (Anthropic, 5 Minuten): Ablegen kostet 1,25× des Eingabepreises. Lesen nach Katalog, sonst 0,1×. */
const CACHE_WRITE = 1.25;
const CACHE_READ = 0.1;

/** `local`: the provider's own statement, see `AIProvider.local`. Without it the amount stays a guess above zero, also in budgets. */
export function estimateCost(model: string, usage: Usage, local?: boolean): number {
  if (runsLocally(model, local)) return 0;
  const p = priceFor(model);
  // The provider must report cache hits as part of the total input count.
  const read = usage.cacheReadTokens ?? 0, write = usage.cacheWriteTokens ?? 0;
  const matched = Number.isSafeInteger(read) && Number.isSafeInteger(write)
    && read >= 0 && write >= 0 && read + write <= usage.inputTokens;
  // Only Anthropic has a known price for cache writes. Any other reported write keeps the full input price.
  const cached = matched && (model.startsWith("anthropic/") || (p.cachedInput !== undefined && write === 0));
  const input = cached
    ? (usage.inputTokens - read - write) * p.input + read * (p.cachedInput ?? p.input * CACHE_READ) + write * p.input * CACHE_WRITE
    : usage.inputTokens * p.input;
  return (input + usage.outputTokens * p.output) / 1_000_000;
}

/** „1.2k“, „34k“, „1.1M“. */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 10_000) return (n / 1000).toFixed(1).replace(/\.0$/, "") + "k";
  if (n < 1_000_000) return Math.round(n / 1000) + "k";
  return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
}

/** „$0.0042“, „$0.13“, „$2.40“. */
export function formatCost(usd: number): string {
  if (usd === 0) return "$0";
  if (usd < 0.01) return "$" + usd.toFixed(4);
  return "$" + usd.toFixed(2);
}
