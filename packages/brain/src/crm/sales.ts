// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vertrieb (Elija 11.12.2026): Ein Deal ist eine Zeile einer Pipeline (customers.ts) mit Stage, Outcome, Revenue,
// Close date, Next step und Next step date – mehr wird nicht gespeichert. Alles Weitere wird gerechnet:
// - Wahrscheinlichkeit kommt von der Stage (bekannte Namen haben einen Wert, sonst die Lage auf dem Board);
// - Prognose = Betrag × Wahrscheinlichkeit der offenen Deals;
// - „braucht Aufmerksamkeit“: nächster Schritt überfällig, Abschlussdatum vorbei oder gar kein nächster Schritt.
//   Es zählen Kalendertage: Was heute fällig ist, ist erst morgen überfällig (wie die Anzeige „Due today“).
import { dbops, derivedID, isTrashed, plainText, type Block, type WorkspaceStore } from "@based/core";
import { P, addEntry, dateMs, dateValue, ensureDealColumns, isRow, listPipelines, liveRows, pv, raw, related, selected, textOf, textValue, type PipelineInfo, type Tracks } from "./customers.js";

const KNOWN: Record<string, number> = {
  lead: 0.1, new: 0.1, opportunity: 0.2, qualified: 0.25, screening: 0.25, meeting: 0.4, demo: 0.4, proposal: 0.5, "proposal sent": 0.5, trial: 0.6,
  negotiation: 0.8, "in negotiation": 0.8, customer: 1, won: 1, "closed won": 1, churned: 0, lost: 0, "closed lost": 0, declined: 0,
};

/** Wahrscheinlichkeit einer Stage (0–1): bekannter Name, sonst gleichmäßig nach der Lage (erste niedrig, letzte hoch). */
export function stageProbability(stages: readonly { name: string }[], index: number): number {
  const known = KNOWN[stages[index]?.name.trim().toLowerCase() ?? ""];
  if (known !== undefined) return known;
  return Math.round(((index + 1) / (stages.length + 1)) * 100) / 100;
}

export type DealState = "open" | "won" | "lost";
export type Attention = "overdue" | "close" | "none";

export interface SalesScope { team?: string; owner?: string; fromMs?: number; untilMs?: number }

export interface DealItem {
  currency?: string;
  owner?: string;
  team?: string;
  rowID: string;
  pipelineID: string;
  pipelineName: string;
  title: string;
  /** Firma bzw. Person, um die es geht. */
  recordID?: string;
  stage?: string;
  state: DealState;
  /** 0–1; gewonnen 1, verloren 0. */
  probability: number;
  amount?: number;
  closeMs?: number;
  next?: string;
  nextMs?: number;
  /** Nur bei offenen Deals: warum er Aufmerksamkeit braucht. */
  attention?: Attention;
  /** Nur bei gewonnenen Deals in der Liste (`detail`): das schon angelegte Projekt. */
  projectID?: string;
}

export interface StageTotal { name: string; count: number; amount: number; weighted: number }

export interface PipelineSummary {
  currency?: string;
  id: string;
  name: string;
  tracks: Tracks;
  /** Offene Deals je Stage, in der Reihenfolge des Boards. */
  stages: StageTotal[];
  open: { count: number; amount: number; weighted: number };
  won: { count: number; amount: number };
  lost: { count: number };
  overdue: number;
}

export interface DealFilter {
  currency?: string;
  pipelineID: string;
  state: DealState | "overdue";
  limit: number;
}

export interface SalesSummary {
  teams: string[];
  owners: string[];
  detail?: DealFilter & { rows: DealItem[]; total: number };
  pipelines: PipelineSummary[];
  /** Offene Deals, die etwas brauchen; überfällige Schritte zuerst. Höchstens `ATTENTION_MAX`. */
  attention: DealItem[];
  attentionTotal: number;
}

export const ATTENTION_MAX = 25;

/** Feste Kennung des Projekts zu einem Deal: Zwei Geräte legen ohne Verbindung dasselbe Projekt an. */
export const dealProjectID = (rowID: string): string => derivedID("crm-deal-project-v1", rowID);

const startOfDay = (ms: number): number => new Date(ms).setHours(0, 0, 0, 0);

function dealOf(store: WorkspaceStore, p: PipelineInfo, row: Block, todayMs: number): DealItem {
  const db = store.databases.get(p.id)!;
  const stageIndex = p.stages.findIndex((s) => s.id === selected(row, P.stage));
  const outcome = db.properties.find((x) => x.id === P.outcome)?.options?.find((o) => o.id === selected(row, P.outcome))?.name.trim().toLowerCase();
  const byStage = stageIndex >= 0 ? stageProbability(p.stages, stageIndex) : 0.1;
  const stageName = stageIndex >= 0 ? p.stages[stageIndex]!.name : undefined;
  const closedStage = stageName !== undefined && KNOWN[stageName.trim().toLowerCase()] !== undefined && (byStage === 0 || byStage === 1);
  const state: DealState = outcome === "won" || (outcome !== "lost" && outcome !== "declined" && closedStage && byStage === 1) ? "won"
    : outcome === "lost" || outcome === "declined" || (closedStage && byStage === 0) ? "lost" : "open";
  const d: DealItem = { rowID: row.id, pipelineID: p.id, pipelineName: p.name, title: plainText(row.text ?? "").trim() || "Untitled", state, probability: state === "won" ? 1 : state === "lost" ? 0 : byStage };
  // Optional user-defined pipeline columns. Keep unmapped amounts separate.
  for (const key of ["currency", "team", "owner"] as const) {
    const field = db.properties.find(prop => prop.name.trim().toLowerCase() === key);
    if (!field) continue;
    const value = field.options?.find(o => o.id === selected(row, field.id))?.name.trim() || textOf(row, field.id);
    if (key === "currency") d.currency = value.toUpperCase() || "Unspecified";
    else if (value) d[key] = value;
  }
  if (d.currency) d.pipelineName += " · " + d.currency;
  const recordID = related(row, P.record)[0];
  if (recordID) d.recordID = recordID;
  if (stageName) d.stage = stageName;
  const amount = raw(row.values?.[P.revenue], "number");
  if (typeof amount === "number" && Number.isFinite(amount)) d.amount = amount;
  const close = dateMs(row, P.close), next = textOf(row, P.next), nextMs = dateMs(row, P.nextDate);
  if (close !== undefined) d.closeMs = close;
  if (next) d.next = next;
  if (nextMs !== undefined) d.nextMs = nextMs;
  if (state === "open") {
    if (nextMs !== undefined && nextMs < todayMs) d.attention = "overdue";
    else if (close !== undefined && close < todayMs) d.attention = "close";
    else if (!next && nextMs === undefined) d.attention = "none";
  }
  return d;
}

/** Alle Deals einer Pipeline (oder aller), in der Reihenfolge der Datenbank. */
export function deals(store: WorkspaceStore, nowMs: number, pipelineID?: string): DealItem[] {
  const out: DealItem[] = [];
  const todayMs = startOfDay(nowMs);
  for (const p of listPipelines(store)) {
    if (pipelineID && p.id !== pipelineID) continue;
    for (const row of liveRows(store, p.id)) out.push(dealOf(store, p, row, todayMs));
  }
  return out;
}

function withProject(store: WorkspaceStore, d: DealItem): DealItem {
  if (d.state !== "won") return d;
  const projectID = dealProjectID(d.rowID);
  return store.blocks.has(projectID) && !isTrashed(store, projectID) ? { ...d, projectID } : d;
}

const ORDER: Record<Attention, number> = { overdue: 0, close: 1, none: 2 };

/** Zahlen je Pipeline und was als Nächstes dran ist. Rechnet nur, speichert nichts. */
export function salesSummary(store: WorkspaceStore, nowMs: number, filter?: DealFilter, scope: SalesScope = {}): SalesSummary {
  const teams = new Set<string>(), owners = new Set<string>();
  const detail = filter ? { ...filter, rows: [] as DealItem[], total: 0 } : undefined;
  const pipelines: PipelineSummary[] = [];
  const attention: DealItem[] = [];
  const todayMs = startOfDay(nowMs);
  for (const p of listPipelines(store)) {
    const groups = new Map<string, PipelineSummary>();
    const group = (currency?: string): PipelineSummary => ({
      ...(currency ? { currency } : {}),
      id: p.id, name: currency ? p.name + " · " + currency : p.name, tracks: p.tracks, stages: p.stages.map((x) => ({ name: x.name, count: 0, amount: 0, weighted: 0 })),
      open: { count: 0, amount: 0, weighted: 0 }, won: { count: 0, amount: 0 }, lost: { count: 0 }, overdue: 0,
    });
    for (const row of liveRows(store, p.id)) {
      const d = dealOf(store, p, row, todayMs);
      if (d.team) teams.add(d.team);
      if (d.owner) owners.add(d.owner);
      if ((scope.team && d.team !== scope.team) || (scope.owner && d.owner !== scope.owner)
        || (scope.fromMs !== undefined && (d.closeMs === undefined || d.closeMs < scope.fromMs))
        || (scope.untilMs !== undefined && (d.closeMs === undefined || d.closeMs >= scope.untilMs))) continue;
      const key = d.currency ?? "";
      let s = groups.get(key);
      if (!s) { s = group(d.currency); groups.set(key, s); }
      if (detail?.pipelineID === p.id && detail.currency === d.currency && (detail.state === "overdue" ? d.attention === "overdue" : d.state === detail.state)) {
        detail.total += 1;
        if (detail.rows.length < detail.limit) detail.rows.push(withProject(store, d));
      }
      const amount = d.amount ?? 0;
      if (d.state === "won") { s.won.count += 1; s.won.amount += amount; continue; }
      if (d.state === "lost") { s.lost.count += 1; continue; }
      s.open.count += 1; s.open.amount += amount; s.open.weighted += amount * d.probability;
      const st = s.stages.find((x) => x.name === d.stage);
      if (st) { st.count += 1; st.amount += amount; st.weighted += amount * d.probability; }
      if (d.attention === "overdue") s.overdue += 1;
      if (d.attention) attention.push(d);
    }
    if (!groups.size) pipelines.push(group());
    for (const summary of groups.values()) pipelines.push(summary);
  }
  attention.sort((a, b) => ORDER[a.attention!] - ORDER[b.attention!] || (a.nextMs ?? a.closeMs ?? Infinity) - (b.nextMs ?? b.closeMs ?? Infinity) || (b.amount ?? 0) - (a.amount ?? 0));
  return { teams: [...teams].sort(), owners: [...owners].sort(), ...(detail ? { detail } : {}), pipelines, attention: attention.slice(0, ATTENTION_MAX), attentionTotal: attention.length };
}

export interface DealPatch {
  title?: string;
  /** Name oder ID der Stage. */
  stage?: string;
  /** „Open“, „Won“, „Lost“, „Declined“. */
  outcome?: string;
  amount?: number | null;
  closeMs?: number | null;
  next?: string;
  nextMs?: number | null;
}

export type SaveDealResult = { rowID: string; created: boolean } | { error: "missing" | "exists" | "stage" | "outcome" };

/** Deal anlegen (`pipelineID` + `recordID`) oder ändern (`rowID`). Eine Transaktion. */
export function saveDeal(store: WorkspaceStore, o: { rowID?: string; pipelineID?: string; recordID?: string }, patch: DealPatch): SaveDealResult {
  const existing = o.rowID ? store.blocks.get(o.rowID) : undefined;
  const pipelineID = existing ? existing.parent.replace(/^d:/, "") : o.pipelineID;
  const p = listPipelines(store).find((x) => x.id === pipelineID);
  const db = p ? store.databases.get(p.id) : undefined;
  if (!p || !db || (o.rowID ? !isRow(existing) : !o.recordID)) return { error: "missing" };
  const find = (list: readonly { id: string; name: string }[], q: string) => list.find((x) => x.id === q) ?? list.find((x) => x.name.toLowerCase() === q.trim().toLowerCase());
  const stage = patch.stage !== undefined ? find(p.stages, patch.stage) : undefined;
  if (patch.stage !== undefined && !stage) return { error: "stage" };
  const outcome = patch.outcome !== undefined ? find(db.properties.find((x) => x.id === P.outcome)?.options ?? [], patch.outcome) : undefined;
  if (patch.outcome !== undefined && !outcome) return { error: "outcome" };
  if (patch.next !== undefined || patch.nextMs !== undefined) ensureDealColumns(store, p.id);
  return store.atomic(o.rowID ? "Edit deal" : "New deal", (): SaveDealResult => {
    let rowID = o.rowID;
    if (!rowID) {
      const made = addEntry(store, p.id, o.recordID!, stage?.id);
      if ("error" in made) return { error: made.error };
      rowID = made.rowID;
    } else if (stage) dbops.setValue(store, rowID, P.stage, pv("select", stage.id));
    if (patch.title?.trim()) dbops.setRowTitle(store, rowID, patch.title.trim());
    if (outcome) dbops.setValue(store, rowID, P.outcome, pv("select", outcome.id));
    if (patch.amount !== undefined) dbops.setValue(store, rowID, P.revenue, patch.amount === null ? null : pv("number", patch.amount));
    if (patch.closeMs !== undefined) dbops.setValue(store, rowID, P.close, patch.closeMs === null ? null : dateValue(patch.closeMs));
    if (patch.next !== undefined) dbops.setValue(store, rowID, P.next, textValue(patch.next));
    if (patch.nextMs !== undefined) dbops.setValue(store, rowID, P.nextDate, patch.nextMs === null ? null : dateValue(patch.nextMs));
    return { rowID, created: !o.rowID };
  });
}
