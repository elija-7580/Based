// Grobe Kostenschätzung aus dem Modellnamen (Swift `ModelPricing`, BasedBrain/Agent/AgentBudget.swift): Preisklassen
// in USD je Million Tokens. Nur eine Schätzung – im Chat als solche gekennzeichnet; lokale Modelle kosten nichts.
import { MODEL_CATALOG } from "./modelCatalog.js";
export { MODEL_CATALOG, modelDetails, updateModelCatalog } from "./modelCatalog.js";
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

/** Preisklasse aus dem Modellnamen (Anbieter-Präfix erlaubt, z. B. „ollama/llama3“). */
export function priceFor(model: string): Price {
  const exact = MODEL_CATALOG.entries.find(e => e.access === "api" && e.provider + "/" + e.model === model);
  if (exact?.estimate) return { ...exact.estimate };
  const ref = model.toLowerCase();
  const slash = ref.indexOf("/");
  const provider = slash < 0 ? undefined : ref.slice(0, slash);
  const m = ref.slice(slash + 1);
  // A remote model name is not evidence of local execution. Subscription use has no per-token API charge.
  if (provider === "ollama" || provider === "apple" || provider === "claude" || provider === "chatgpt"
    || (!provider && m.includes("on-device"))) return PRICE_CLASSES.free;
  if (["haiku", "mini", "flash", "nano", "small"].some((s) => m.includes(s))) return PRICE_CLASSES.small;
  if (["opus", "gpt-5", "-pro", "ultra"].some((s) => m.includes(s))) return PRICE_CLASSES.strong;
  return PRICE_CLASSES.balanced;
}

/** Without a catalogue entry a price above zero is only a guess from the model name. */
export function priceUnknown(model: string): boolean {
  return priceFor(model).input > 0 && !MODEL_CATALOG.entries.some(e => e.access === "api" && e.provider + "/" + e.model === model);
}

/** Prompt-Cache (Anthropic, 5 Minuten): Ablegen kostet 1,25× des Eingabepreises. Lesen nach Katalog, sonst 0,1×. */
const CACHE_WRITE = 1.25;
const CACHE_READ = 0.1;

export function estimateCost(model: string, usage: Usage): number {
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
