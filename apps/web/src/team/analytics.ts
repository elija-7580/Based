// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Team“ → Analytics (Elija 11.12.2026): was die Agenten in den letzten Tagen getan und gekostet haben –
// rein, ohne DOM. Gerechnet aus den Läufen im Workspace (agentRun): Summen, Läufe je Tag, je Agent und je Modell.
// Der Hauptagent im Chat zählt nicht mit (das sind Gespräche, keine Aufgaben).
import { agentName, isRunFinished, MAIN_AGENT_ID, toMs, type AgentSnapshot, type Rec, type RunData } from "@based/brain";
import { dayStart } from "@based/brain/home";

export const ANALYTICS_DAYS = 14;

export interface AnalyticsDay { startMs: number; label: string; count: number; today: boolean }
export interface AnalyticsRow { key: string; name: string; runs: number; done: number; failed: number; costEUR: number; tokens: number }
export interface Analytics {
  /** Läufe im Zeitraum. */
  runs: number;
  done: number;
  failed: number;
  /** Warten, laufen oder brauchen eine Freigabe (unabhängig vom Zeitraum). */
  open: number;
  costEUR: number;
  tokens: number;
  /** Anteil erledigter an den beendeten Läufen (0…1), ohne beendete Läufe `undefined`. */
  successRate?: number;
  days: AnalyticsDay[];
  peak: number;
  byAgent: AnalyticsRow[];
  byModel: AnalyticsRow[];
  empty: boolean;
}

const isWork = (r: Rec<RunData>) => r.data.kind !== "chat";
const tokensOf = (r: Rec<RunData>) => (r.data.usage?.inputTokens ?? 0) + (r.data.usage?.outputTokens ?? 0);

function rows(runs: readonly Rec<RunData>[], keyOf: (r: Rec<RunData>) => { key: string; name: string }): AnalyticsRow[] {
  const map = new Map<string, AnalyticsRow>();
  for (const r of runs) {
    const { key, name } = keyOf(r);
    let row = map.get(key);
    if (!row) map.set(key, (row = { key, name, runs: 0, done: 0, failed: 0, costEUR: 0, tokens: 0 }));
    row.runs++;
    if (r.data.status === "done") row.done++;
    if (r.data.status === "failed") row.failed++;
    row.costEUR += r.data.costEUR || 0;
    row.tokens += tokensOf(r);
  }
  return [...map.values()].sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name));
}

export function analytics(snap: AgentSnapshot, nowMs: number, dayCount = ANALYTICS_DAYS): Analytics {
  const from = dayStart(nowMs, -(dayCount - 1));
  const work = snap.runs.filter(isWork);
  const inRange = work.filter((r) => toMs(r.data.startedAt) >= from);
  const days: AnalyticsDay[] = Array.from({ length: dayCount }, (_, i) => {
    const startMs = dayStart(nowMs, i - (dayCount - 1));
    return { startMs, label: new Date(startMs).toLocaleDateString("en-GB", { day: "numeric", month: "short" }), count: 0, today: i === dayCount - 1 };
  });
  for (const r of inRange) {
    const at = toMs(r.data.startedAt);
    for (let i = days.length - 1; i >= 0; i--) if (at >= days[i]!.startMs) { days[i]!.count++; break; }
  }
  const done = inRange.filter((r) => r.data.status === "done").length;
  const failed = inRange.filter((r) => r.data.status === "failed").length;
  const agents = snap.agents ?? [];
  return {
    runs: inRange.length, done, failed,
    open: work.filter((r) => !isRunFinished(r.data.status)).length,
    costEUR: Math.round(inRange.reduce((n, r) => n + (r.data.costEUR || 0), 0) * 100) / 100,
    tokens: inRange.reduce((n, r) => n + tokensOf(r), 0),
    ...(done + failed > 0 ? { successRate: done / (done + failed) } : {}),
    days, peak: Math.max(1, ...days.map((d) => d.count)),
    byAgent: rows(inRange, (r) => { const id = r.data.agentID ?? MAIN_AGENT_ID; return { key: id, name: agentName(id, agents) }; }),
    byModel: rows(inRange.filter((r) => r.data.model), (r) => ({ key: r.data.model!, name: r.data.model! })),
    empty: inRange.length === 0,
  };
}

/** „1.2k“, „3.4M“ für Token-Zahlen. */
export function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}
export const euro = (n: number) => `€${n.toFixed(2)}`;
export const chartLabel = (a: Analytics) => `Runs per day, last ${a.days.length} days: ${a.days.map((d) => `${d.label} ${d.count}`).join(", ")}`;
