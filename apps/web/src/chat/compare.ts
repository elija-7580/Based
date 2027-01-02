// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { costNote, NO_USAGE, runTurn, sumUsage, type ChatEngine, type ChatEventOf } from "@based/brain";

export interface Comparison {
  model: string;
  text: string;
  ms: number;
  usage: ChatEventOf<"usage">[];
  cost?: number;
}

export async function compareAnswer(engine: ChatEngine, model: string, prompt: string, signal: AbortSignal): Promise<Comparison> {
  const start = performance.now();
  const usage: Comparison["usage"] = [];
  let text = "";
  let cost: number | undefined;
  signal.throwIfAborted();
  for await (const event of runTurn(engine, { prompt, system: "Answer the question directly. Do not use tools or change files." }, signal)) {
    if (event.type === "failed") throw new Error(event.message);
    if (event.type === "usage") usage.push(event);
    if (event.type === "text") text += (text ? "\n\n" : "") + event.text;
    if (event.type === "result") {
      if (event.isError) throw new Error(event.text || "Model failed");
      text = event.text || text;
      cost = event.costUSD;
    }
  }
  signal.throwIfAborted();
  if (!text.trim()) throw new Error("No answer returned.");
  if (cost === undefined && usage.length && usage.every(u => u.costUSD !== undefined)) cost = usage.reduce((n, u) => n + u.costUSD!, 0);
  return { model, text, ms: performance.now() - start, usage, ...(cost !== undefined ? { cost } : {}) };
}

export function metrics(answer: Comparison) {
  const total = answer.usage.reduce(sumUsage, NO_USAGE), tokens = total.inputTokens + total.outputTokens, note = costNote(total.costBasis);
  // "$0.00000 · Local" would say the same thing twice, and a free remote call is not proven to be free.
  const amount = answer.cost !== undefined && (answer.cost > 0 || !note);
  return [(answer.ms / 1000).toFixed(1) + " s", tokens && tokens + " tokens",
    amount && (answer.usage.some(u => u.estimated) ? "≈ $" : "$") + answer.cost!.toFixed(5), note].filter(Boolean).join(" · ");
}
