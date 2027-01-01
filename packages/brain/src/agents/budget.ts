// BSD-160 / BSD-51 (Swift `AgentBudget`): Budget pro Agent. Ausgaben = Summe der €-Kosten seiner Runs im laufenden
// Kalendermonat (API-Kosten aus den usage-Ereignissen). Abo-Anteile (Claude/ChatGPT über CLI) stehen nur als Feld am
// Run und werden nicht in € umgerechnet oder geschätzt. Ab 80 % Warnung, ab 100 % erschöpft: neue Unteragenten und
// geplante Läufe brauchen dann eine Bestätigung (Vorschlag-Karte) bzw. pausieren.
import type { AgentData, Rec, RunData } from "./records.js";
import { toMs } from "./basics.js";

export type BudgetLevel = "ok" | "warning" | "exhausted";
export const BUDGET_BUSY = "Waiting for budget reserved by another run.";

/** USD → € mit dem Kurs des Agenten (Standard 0.92, in den Einstellungen änderbar). */
export const usdToEUR = (usd: number, agent?: Pick<AgentData, "eurPerUSD">) => usd * (agent?.eurPerUSD ?? 0.92);

const monthKey = (d: Date) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");

/** Alte Läufe zählen wie bisher im Startmonat. Neue Buchungen merken den Monat des tatsächlichen Verbrauchs. */
function monthCost(run: RunData, month: string): number {
  if (!run.costByMonthEUR) return monthKey(new Date(toMs(run.startedAt))) === month ? run.costEUR || 0 : 0;
  // Ein älterer Client kennt nur die Gesamtsumme. Dessen Anteil bleibt dem Startmonat zugeordnet.
  const extra = monthKey(new Date(toMs(run.startedAt))) === month
    ? Math.max(0, run.costEUR - Object.values(run.costByMonthEUR).reduce((n, v) => n + v, 0)) : 0;
  return (run.costByMonthEUR[month] ?? 0) + extra;
}

export function bookCost(run: RunData, eur: number, nowMs: number): void {
  if (!eur) return;
  const start = monthKey(new Date(toMs(run.startedAt)));
  const current = monthKey(new Date(nowMs));
  const months = run.costByMonthEUR ??= run.costEUR ? { [start]: run.costEUR } : {};
  months[current] = (months[current] ?? 0) + eur;
  run.costEUR = (run.costEUR ?? 0) + eur;
}

/** € dieses Agenten im Monat von `nowMs` (lokale Zeit). */
export function spentThisMonth(runs: readonly Rec<RunData>[], agentID: string, nowMs: number): number {
  const month = monthKey(new Date(nowMs));
  let sum = 0;
  for (const r of runs) {
    if (r.data.agentID !== agentID) continue;
    sum += monthCost(r.data, month);
  }
  return Math.round(sum * 10_000) / 10_000;
}

/** € eines Projekts im Monat. */
export function projectSpentThisMonth(runs: readonly Rec<RunData>[], projectID: string, nowMs: number): number {
  const month = monthKey(new Date(nowMs));
  return runs.reduce((n, r) => r.data.projectID === projectID ? n + monthCost(r.data, month) : n, 0);
}

export function budgetLevel(spent: number, budget: number | undefined): BudgetLevel {
  if (budget === undefined || budget < 0) return "ok";
  if (spent >= budget) return "exhausted";
  if (spent >= 0.8 * budget) return "warning";
  return "ok";
}

/** BSD-392 (Swift `AgentBudget.tokensToday`): Tokens (Ein- + Ausgabe) der Läufe des Agenten, die am Tag von `nowMs` (lokal) begannen. */
export function tokensToday(runs: readonly Rec<RunData>[], agentID: string, nowMs: number): number {
  const now = new Date(nowMs);
  let sum = 0;
  for (const r of runs) {
    if (r.data.agentID !== agentID) continue;
    const d = new Date(toMs(r.data.startedAt));
    if (d.getFullYear() !== now.getFullYear() || d.getMonth() !== now.getMonth() || d.getDate() !== now.getDate()) continue;
    sum += (r.data.usage?.inputTokens || 0) + (r.data.usage?.outputTokens || 0);
  }
  return sum;
}

/**
 * BSD-392 (Swift `AgentBudget.forceLow`, BSD-126): ab 80 % des Monatsbudgets ODER des Tages-Token-Budgets läuft der
 * Agent auf Low. `reason` steht im Routing-Text bzw. am Lauf.
 */
export function budgetForceLow(agent: Pick<AgentData, "monthlyBudgetEUR" | "dailyTokenBudget"> | undefined, runs: readonly Rec<RunData>[], agentID: string, nowMs: number): { forceLow: boolean; reason?: string } {
  const daily = agent?.dailyTokenBudget;
  if (daily !== undefined && daily > 0) {
    const used = tokensToday(runs, agentID, nowMs);
    if (used >= 0.8 * daily) return { forceLow: true, reason: `daily token budget at ${Math.round((used / daily) * 100)} %` };
  }
  const budget = agent?.monthlyBudgetEUR;
  const spent = spentThisMonth(runs, agentID, nowMs);
  if (budgetLevel(spent, budget) !== "ok") return { forceLow: true, reason: `monthly budget at ${Math.round((spent / Math.max(budget!, 1e-9)) * 100)} %` };
  return { forceLow: false };
}

/**
 * BSD-392 (Swift `AgentBudget.decide` → skipBudget): Grund, warum ein geplanter Lauf nicht startet – Tages-Token-Budget
 * erreicht oder Monatsbudget aufgebraucht; `undefined` = darf laufen (ab 80 % dann auf Low).
 */
export function scheduleBudgetStop(agent: Pick<AgentData, "monthlyBudgetEUR" | "dailyTokenBudget"> | undefined, runs: readonly Rec<RunData>[], agentID: string, nowMs: number): string | undefined {
  const daily = agent?.dailyTokenBudget;
  if (daily !== undefined && daily >= 0) {
    const used = tokensToday(runs, agentID, nowMs);
    if (used >= daily) return `daily token budget used up (${used} of ${daily} tokens)`;
  }
  const budget = agent?.monthlyBudgetEUR;
  const spent = spentThisMonth(runs, agentID, nowMs);
  if (budget !== undefined && spent >= budget) return `monthly budget used up (${spent.toFixed(2)} € of ${budget.toFixed(2)} €)`;
  return undefined;
}

/** Was vom Monatsbudget übrig ist (`undefined` = unbegrenzt). */
export function remaining(spent: number, budget: number | undefined): number | undefined {
  return budget === undefined ? undefined : Math.max(0, budget - spent);
}

/** Darf ein laufender Unteragent weitermachen? (Kosten des Laufs gegen seine Obergrenze und das Monatsbudget.) */
export function mayContinue(run: RunData, spentWithoutRun: number, agent: AgentData | undefined): { ok: true } | { ok: false; reason: string } {
  if (run.budgetEUR !== undefined && run.costEUR >= run.budgetEUR) return { ok: false, reason: `run budget of ${run.budgetEUR.toFixed(2)} € reached` };
  const monthly = agent?.monthlyBudgetEUR;
  if (monthly !== undefined && spentWithoutRun + run.costEUR >= monthly) return { ok: false, reason: `monthly budget of ${monthly.toFixed(2)} € reached` };
  return { ok: true };
}

/** „0.42 €“, „0.0031 €“. */
export function formatEUR(eur: number): string {
  if (eur === 0) return "0 €";
  if (eur < 0.01) return eur.toFixed(4) + " €";
  return eur.toFixed(2) + " €";
}

/** Restbetrag vor einer Anfrage. Alle Grenzen gelten zugleich. Plan und Lauf zählen über die gesamte Laufzeit,
 * Projekt (alle Agenten) und Agent jeweils im laufenden Monat. Reservierungen sind keine Ausgaben. */
export function runAllowance(run: Rec<RunData>, runs: readonly Rec<RunData>[], nowMs: number, agentLimit?: number, projectLimit?: number, planLimit?: number, workspaceLimit?: number) {
  let available = Infinity;
  let reason = "";
  let reserved = false;
  const month = monthKey(new Date(nowMs));
  const limit = (name: string, cap: number | undefined, belongs: (other: Rec<RunData>) => boolean, monthly: boolean) => {
    if (cap === undefined || cap < 0) return;
    let spent = 0, pending = 0;
    for (const other of runs) {
      if (!belongs(other)) continue;
      spent += monthly ? monthCost(other.data, month) : other.data.costEUR || 0;
      const hold = other.data.budgetHold;
      if (other.id !== run.id && hold && toMs(hold.until) > nowMs) pending += hold.eur;
    }
    // Euro werden hier genauer als ein Zehntel Mikrocent verglichen, ohne Fließkomma-Reste an Centgrenzen.
    const left = Math.max(0, Math.round((cap - spent - pending) * 1e10) / 1e10);
    if (left < available) {
      available = left;
      reserved = pending > 0 && spent < cap;
      reason = name + " budget of " + formatEUR(cap);
    }
  };
  limit("run", run.data.budgetEUR, (r) => r.id === run.id, false);
  limit("workspace monthly", workspaceLimit, () => true, true);
  limit("monthly", agentLimit, (r) => r.data.agentID === run.data.agentID, true);
  if (run.data.projectID) limit("project monthly", projectLimit, (r) => r.data.projectID === run.data.projectID, true);
  if (run.data.planID && planLimit && planLimit > 0) limit("plan", planLimit, (r) => r.data.planID === run.data.planID, false);
  return { available, reason, reserved };
}
