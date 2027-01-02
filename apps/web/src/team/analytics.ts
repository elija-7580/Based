// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Team“ → Analytics (Elija 11.12.2026): was die Agenten in den letzten Tagen getan und gekostet haben –
// rein, ohne DOM. Gerechnet aus den Läufen im Workspace (agentRun): Summen, Läufe je Tag, je Agent und je Modell.
// Der Hauptagent im Chat zählt nicht mit (das sind Gespräche, keine Aufgaben).
import { dateText } from "@based/core";
import { agentName, isRunFinished, MAIN_AGENT_ID, runActorName, runOwnerID, toMs, type AgentSnapshot, type Rec, type RunData } from "@based/brain";
import { dayStart } from "@based/brain/home";

export const ANALYTICS_DAYS = 14;

export interface AnalyticsDay { startMs: number; label: string; count: number; today: boolean; done: number; failed: number; costEUR: number; tokens: number; runMs: number }
export interface AnalyticsRow { key: string; name: string; runs: number; done: number; failed: number; costEUR: number; tokens: number; runMs: number }
/** Was Verlauf und Rangliste zeigen. */
export type Metric = "runs" | "cost" | "tokens" | "time";
export const METRICS: readonly { id: Metric; label: string }[] = [{ id: "runs", label: "Runs" }, { id: "cost", label: "Cost" }, { id: "tokens", label: "Tokens" }, { id: "time", label: "Run time" }];
/** Größen, zu denen es im Zeitraum etwas zu zeigen gibt. „Runs“ und die gewählte stehen immer da. */
export const analyticsMetrics = (a: Pick<Analytics, "costEUR" | "tokens" | "runMs">, chosen: Metric) =>
  METRICS.filter((m) => m.id === "runs" || m.id === chosen || (m.id === "cost" ? a.costEUR : m.id === "tokens" ? a.tokens : a.runMs) > 0);
export const PERIODS: readonly { id: string; label: string; days: number }[] = [{ id: "7", label: "7 days", days: 7 }, { id: "14", label: "14 days", days: 14 }, { id: "30", label: "30 days", days: 30 }, { id: "90", label: "90 days", days: 90 }];
/** Warum ein Lauf scheiterte – grob, aus dem Ergebnistext gelesen. */
export type FailureClass = "auth" | "rateLimit" | "timeout" | "budget" | "credits" | "provider" | "declined" | "interrupted" | "other";
export const FAILURE_LABEL: Record<FailureClass, string> = {
  auth: "Sign-in or key", rateLimit: "Rate limit", timeout: "Timeout", budget: "Budget", credits: "Provider credits used up",
  provider: "Provider error", declined: "Declined by you", interrupted: "Interrupted by a restart", other: "Other",
};
export interface FailureSlice { key: FailureClass; label: string; count: number; share: number }
export interface Bucket { startMs: number; label: string; value: number; failed: number; today: boolean }
export interface HeatCell { startMs: number; count: number; level: 0 | 1 | 2 | 3 | 4; future: boolean }
export interface Analytics {
  /** Läufe im Zeitraum. */
  runs: number;
  done: number;
  failed: number;
  /** Warten, laufen oder brauchen eine Freigabe (unabhängig vom Zeitraum). */
  open: number;
  costEUR: number;
  tokens: number;
  /** Davon noch nicht beendet: laufen, warten in der Reihe oder brauchen dich. */
  unfinished: number;
  /** Anteil erledigter an den beendeten Läufen (0…1), ohne beendete Läufe `undefined`. */
  successRate?: number;
  days: AnalyticsDay[];
  peak: number;
  byAgent: AnalyticsRow[];
  byModel: AnalyticsRow[];
  empty: boolean;
  /** Summe der Laufzeiten beendeter Läufe im Zeitraum. */
  runMs: number;
  /** Anteil gescheiterter an den beendeten Läufen (0…1). */
  failureRate?: number;
  /** Gescheiterte Läufe nach Grund, häufigster zuerst. */
  failures: FailureSlice[];
  /** Agent mit den meisten gescheiterten Läufen. */
  worst?: { name: string; failed: number };
}

const isWork = (r: Rec<RunData>) => r.data.kind !== "chat";
const tokensOf = (r: Rec<RunData>) => (r.data.usage?.inputTokens ?? 0) + (r.data.usage?.outputTokens ?? 0);
const runMsOf = (r: Rec<RunData>) => (r.data.endedAt !== undefined ? Math.max(0, toMs(r.data.endedAt) - toMs(r.data.startedAt)) : 0);

export function failureClass(result: string | undefined): FailureClass {
  const t = (result ?? "").toLowerCase();
  // Abnahme 22. 12. 2026: Fast alles stand unter „Other“. Was man selbst abgelehnt hat, ein Neustart mitten im Lauf,
  // ein leeres Guthaben beim Anbieter und dessen eigene Fehler sind vier verschiedene Dinge.
  if (/^stopped: you declined\b/.test(t)) return "declined";
  if (/^interrupted\b/.test(t)) return "interrupted";
  if (/credit balance|insufficient_quota|billing|payment required|\b402\b/.test(t)) return "credits";
  if (/\b(401|403|unauthori[sz]ed|forbidden|api key|sign(ed)? ?in|log ?in|credential|auth)/.test(t)) return "auth";
  if (/\b(429|rate.?limit|quota|overloaded|too many requests)/.test(t)) return "rateLimit";
  if (/\b(timed? ?out|timeout|deadline)/.test(t)) return "timeout";
  if (/\b(budget|limit of €|spending)/.test(t)) return "budget";
  if (/\bhttp 5\d\d\b|internal server error|bad gateway|service unavailable|api_error/.test(t)) return "provider";
  return "other";
}

function rows(runs: readonly Rec<RunData>[], keyOf: (r: Rec<RunData>) => { key: string; name: string }): AnalyticsRow[] {
  const map = new Map<string, AnalyticsRow>();
  for (const r of runs) {
    const { key, name } = keyOf(r);
    let row = map.get(key);
    if (!row) map.set(key, (row = { key, name, runs: 0, done: 0, failed: 0, costEUR: 0, tokens: 0, runMs: 0 }));
    row.runs++;
    if (r.data.status === "done") row.done++;
    if (r.data.status === "failed") row.failed++;
    row.costEUR += r.data.costEUR || 0;
    row.tokens += tokensOf(r);
    row.runMs += runMsOf(r);
  }
  return [...map.values()].sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name));
}

export function analytics(snap: AgentSnapshot, nowMs: number, dayCount = ANALYTICS_DAYS): Analytics {
  const from = dayStart(nowMs, -(dayCount - 1));
  const work = snap.runs.filter(isWork);
  const inRange = work.filter((r) => toMs(r.data.startedAt) >= from);
  const days: AnalyticsDay[] = Array.from({ length: dayCount }, (_, i) => {
    const startMs = dayStart(nowMs, i - (dayCount - 1));
    return { startMs, label: dateText(startMs, { day: "numeric", month: "short" }), count: 0, today: i === dayCount - 1, done: 0, failed: 0, costEUR: 0, tokens: 0, runMs: 0 };
  });
  for (const r of inRange) {
    const at = toMs(r.data.startedAt);
    for (let i = days.length - 1; i >= 0; i--) if (at >= days[i]!.startMs) {
      const d = days[i]!;
      d.count++; d.costEUR += r.data.costEUR || 0; d.tokens += tokensOf(r); d.runMs += runMsOf(r);
      if (r.data.status === "done") d.done++;
      if (r.data.status === "failed") d.failed++;
      break;
    }
  }
  const done = inRange.filter((r) => r.data.status === "done").length;
  const failed = inRange.filter((r) => r.data.status === "failed").length;
  const agents = snap.agents ?? [];
  const byAgent = rows(inRange, (r) => { const d = { ...r.data, agentID: r.data.agentID ?? MAIN_AGENT_ID }; return { key: runOwnerID(d), name: runActorName(d, (id) => agentName(id, agents)) }; });
  const mix = new Map<FailureClass, number>();
  for (const r of inRange) if (r.data.status === "failed") { const c = failureClass(r.data.result); mix.set(c, (mix.get(c) ?? 0) + 1); }
  const worst = [...byAgent].sort((a, b) => b.failed - a.failed)[0];
  return {
    runs: inRange.length, done, failed,
    unfinished: inRange.filter((r) => !isRunFinished(r.data.status)).length,
    open: work.filter((r) => !isRunFinished(r.data.status)).length,
    costEUR: Math.round(inRange.reduce((n, r) => n + (r.data.costEUR || 0), 0) * 100) / 100,
    tokens: inRange.reduce((n, r) => n + tokensOf(r), 0),
    ...(done + failed > 0 ? { successRate: done / (done + failed) } : {}),
    days, peak: Math.max(1, ...days.map((d) => d.count)),
    byAgent,
    runMs: inRange.reduce((n, r) => n + runMsOf(r), 0),
    ...(done + failed > 0 ? { failureRate: failed / (done + failed) } : {}),
    failures: [...mix].map(([key, count]) => ({ key, label: FAILURE_LABEL[key], count, share: count / failed })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    ...(worst && worst.failed > 0 ? { worst: { name: worst.name, failed: worst.failed } } : {}),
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

/** Wert einer Zeile oder eines Tages in der gewählten Größe. */
export const metricOf = (x: { runs?: number; count?: number; costEUR: number; tokens: number; runMs: number }, m: Metric): number =>
  m === "runs" ? (x.runs ?? x.count ?? 0) : m === "cost" ? x.costEUR : m === "tokens" ? x.tokens : x.runMs;
/** „12 s“, „4 min“, „2.5 h“ für Laufzeiten. */
export function duration(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min`;
  return `${(ms / 3_600_000).toFixed(1).replace(/\.0$/, "")} h`;
}
export const metricText = (n: number, m: Metric): string => (m === "runs" ? String(n) : m === "cost" ? euro(n) : m === "tokens" ? compact(n) : duration(n));

/** Balken des Verlaufs: je Tag, ab 31 Tagen je Woche (sieben Tage, die letzte endet heute). */
export function buckets(a: Analytics, m: Metric): Bucket[] {
  const day = (d: AnalyticsDay): Bucket => ({ startMs: d.startMs, label: d.label, value: metricOf(d, m), failed: m === "runs" ? d.failed : 0, today: d.today });
  if (a.days.length <= 31) return a.days.map(day);
  const out: Bucket[] = [];
  for (let end = a.days.length; end > 0; end -= 7) {
    const week = a.days.slice(Math.max(0, end - 7), end).map(day);
    out.unshift({ startMs: week[0]!.startMs, label: week[0]!.label, value: week.reduce((n, d) => n + d.value, 0), failed: week.reduce((n, d) => n + d.failed, 0), today: end === a.days.length });
  }
  return out;
}
export const bucketsLabel = (a: Analytics, m: Metric, b: readonly Bucket[]) =>
  `${METRICS.find((x) => x.id === m)!.label} per ${a.days.length <= 31 ? "day" : "week"}, last ${a.days.length} days: ${b.map((d) => `${d.label} ${metricText(d.value, m)}`).join(", ")}`;

export const HEAT_WEEKS = 26;
/** Aktivität als Kalender: Läufe je Tag über 26 Wochen, Spalten sind Wochen ab Montag, die letzte enthält heute. */
export function heatmap(snap: AgentSnapshot, nowMs: number, weeks = HEAT_WEEKS): { weeks: HeatCell[][]; total: number; busiest?: { startMs: number; count: number }; label: string } {
  const weekday = (new Date(nowMs).getDay() + 6) % 7; // Montag = 0
  const first = dayStart(nowMs, -(weekday + (weeks - 1) * 7));
  const counts = new Map<number, number>();
  for (const r of snap.runs) {
    if (!isWork(r)) continue;
    const at = toMs(r.data.startedAt);
    if (at < first) continue;
    const key = dayStart(at);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const peak = Math.max(1, ...counts.values());
  const today = dayStart(nowMs);
  let total = 0, busiest: { startMs: number; count: number } | undefined;
  const grid = Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d): HeatCell => {
    const startMs = dayStart(first, w * 7 + d), future = startMs > today, count = future ? 0 : counts.get(startMs) ?? 0;
    total += count;
    if (count > (busiest?.count ?? 0)) busiest = { startMs, count };
    return { startMs, count, future, level: count === 0 ? 0 : (Math.min(4, Math.ceil((count / peak) * 4)) as 1 | 2 | 3 | 4) };
  }));
  const day = (ms: number) => dateText(ms, { day: "numeric", month: "short" });
  return { weeks: grid, total, ...(busiest ? { busiest } : {}), label: `Activity, last ${weeks} weeks: ${total} ${total === 1 ? "run" : "runs"}${busiest ? `, busiest day ${day(busiest.startMs)} with ${busiest.count}` : ""}` };
}
export const chartLabel = (a: Analytics) => `Runs per day, last ${a.days.length} days: ${a.days.map((d) => `${d.label} ${d.count}`).join(", ")}`;
