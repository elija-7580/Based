// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { ModelEngine, type ChatEngine } from "../engine.js";
import { ContextBudget } from "../context.js";
import { AbortError } from "../messages.js";
import { costBasis, estimateCost } from "../pricing.js";
import type { Rec, RunData, Usage3 } from "./records.js";
import type { RunPatch } from "./store.js";

/**
 * Vor der Anfrage synchron im gemeinsamen Store reservieren. Nur eine abgelehnte erste Anfrage darf wieder in die
 * Warteschlange. Nach einer Werkzeugwirkung würde ein automatischer Neustart bereits ausgeführte Schritte wiederholen.
 * Preise sind wie in der Anzeige Schätzungen, keine Garantie des externen Anbieters.
 */
export function meteredEngine(
  engine: ChatEngine,
  update: (patch: RunPatch) => Promise<Rec<RunData> | undefined>,
  /** `settled`: die Anfrage ist zu Ende, ihre Reservierung kann mit der Buchung in einem Schreiben enden. */
  book: (usage: Usage3, model: string, settled?: boolean) => Promise<unknown>,
) {
  const state = { started: false, refusal: "" };
  const reserve = async (usd: number | "remaining", model = engine.modelRef) => {
    try {
      if (!await update({ reserveUSD: usd, ...(model && { reserveModel: model }) })) throw new Error("The run has stopped.");
      state.refusal = "";
    } catch (e) {
      state.refusal = e instanceof Error ? e.message : String(e);
      throw e;
    }
  };
  const release = () => update({ reserveUSD: null });
  if (engine instanceof ModelEngine) {
    const metered = engine.withStream((provider) => async (messages, opts) => {
      const model = provider.id + "/" + opts.model;
      // Konservativ ein Eingabe-Token pro UTF-8-Byte plus Platz für die Nachrichten-Hülle. Einschließlich der
      // Werkzeuge und des gesamten zulässigen Antwortumfangs. Explizit lokale Modelle brauchen kein €-Budget.
      // Base64 bytes are transport overhead. Use the same image allowance as the chat context.
      const count = messages.reduce((sum, m) => sum + (m.images?.length ?? 0), 0);
      const billable = count ? messages.map(m => m.images ? { ...m, images: undefined } : m) : messages;
      const inputTokens = new TextEncoder().encode(JSON.stringify([billable, opts.tools])).length + 256 + count * ContextBudget.imageTokens;
      // Cache hits are unknown before dispatch. Reserve for a full write on supported routes.
      const amount = estimateCost(model, { inputTokens, outputTokens: opts.maxTokens,
        ...(opts.cache && provider.id === "anthropic" && { cacheWriteTokens: inputTokens }) }, provider.local);
      await reserve(amount, model);
      try {
        if (opts.signal?.aborted) throw new AbortError();
        state.started = true;
        const response = await provider.stream(messages, opts);
        // Vor dem nächsten Tool oder Modellaufruf verbuchen, nicht erst beim späteren Auslesen des Ereignisstroms.
        const usage = response.usage;
        await book({ ...usage, costUSD: estimateCost(model, usage, provider.local), costBasis: costBasis(model, provider.local) }, model, true);
        return response;
      } finally {
        if (amount > 0) await release();
      }
    });
    return { engine: metered, state, resume: undefined };
  }
  // Engines ohne kontrollierbare Einzelanfragen dürfen den verfügbaren Betrag nicht gleichzeitig ausgeben.
  const metered: ChatEngine = {
    label: engine.label,
    async *run(request, signal) {
      await reserve("remaining");
      try {
        if (signal.aborted) throw new AbortError();
        state.started = true;
        for await (const e of engine.run(request, signal)) {
          if (e.type === "usage") {
            await book({ inputTokens: e.inputTokens, outputTokens: e.outputTokens, costUSD: e.costUSD ?? 0,
              ...(e.costBasis && { costBasis: e.costBasis }) }, e.model ?? engine.label);
          }
          yield e;
          if (e.type === "usage" && e.costUSD) await reserve("remaining");
        }
      } finally {
        await release();
      }
    },
  };
  return { engine: metered, state, resume: () => reserve("remaining") };
}
