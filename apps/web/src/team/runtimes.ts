// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Runtimes (Elija 11.12.2026, Multica-Abgleich): wo Agenten laufen können – je Anbieter (API-Schlüssel, Ollama auf
// diesem Gerät, Claude- und ChatGPT-Abo über den Server) ob er bereit ist, welche Modelle, welche Agenten ihn nutzen und
// wie viele Läufe der letzten sieben Tage darauf liefen. Gerechnet aus der KI-Einstellung des Geräts und dem Agenten-Stand.
import { MAIN_AGENT_ID, toMs, type AgentSnapshot } from "@based/brain";
import { PROVIDERS, type ModelChoice, type ProviderKind } from "../chat/aiConfig.js";

export type RuntimeState = "ready" | "setup";

export interface RuntimeRow {
  kind: ProviderKind;
  name: string;
  hint: string;
  /** „Your API key“, „This computer“, „Your server“. */
  where: string;
  state: RuntimeState;
  models: string[];
  /** Agenten, deren Modell hier läuft (eigenes Modell oder das des Hauptagenten). */
  agents: string[];
  runs: number;
  failed: number;
  /** Letzter Lauf (ms). */
  lastMs?: number;
}

const WEEK = 7 * 86_400_000;
const kindOf = (ref: string | undefined): string | undefined => (ref && ref.includes("/") ? ref.slice(0, ref.indexOf("/")) : undefined);

/** Zu welchem Anbieter ein gespeicherter Modellname eines Laufs gehört („anthropic/claude-…“ oder nur der Modellname). */
function runKind(model: string | undefined, models: readonly ModelChoice[]): string | undefined {
  if (!model) return undefined;
  const k = kindOf(model);
  if (k && PROVIDERS.some((p) => p.kind === k)) return k;
  return models.find((m) => m.model === model || model.includes(m.model))?.kind;
}

export function runtimeRows(models: readonly ModelChoice[], snap: AgentSnapshot | undefined, nowMs: number): RuntimeRow[] {
  const mainModel = snap?.main.model || models.find((m) => m.usable)?.ref;
  const agents = [{ id: MAIN_AGENT_ID, name: "Main agent", model: mainModel }, ...(snap?.agents ?? []).map((a) => ({ id: a.id, name: a.name, model: a.data.model || mainModel }))];
  return PROVIDERS.flatMap((p) => {
    const mine = models.filter((m) => m.kind === p.kind);
    if (!mine.length && !p.viaServer) return [];
    const runs = (snap?.runs ?? []).filter((r) => nowMs - toMs(r.data.startedAt) <= WEEK && runKind(r.data.model, models) === p.kind);
    const last = runs.reduce((m, r) => Math.max(m, toMs(r.data.startedAt)), 0);
    const row: RuntimeRow = {
      kind: p.kind, name: p.name, hint: p.hint,
      where: p.viaServer ? "Your server" : p.kind === "ollama" ? "This computer" : p.kind === "compatible" ? "Your endpoint" : "Your API key",
      state: mine.some((m) => m.usable) ? "ready" : "setup",
      models: mine.map((m) => m.model),
      agents: agents.filter((a) => kindOf(a.model) === p.kind).map((a) => a.name),
      runs: runs.length, failed: runs.filter((r) => r.data.status === "failed").length,
      ...(last ? { lastMs: last } : {}),
    };
    return [row];
  }).sort((a, b) => (a.state === b.state ? b.runs - a.runs : a.state === "ready" ? -1 : 1));
}
