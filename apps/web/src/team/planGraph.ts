// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agents → Plans (Agenten-Graph, 11.12.2026; Elijá: „die Orchestrierung der Agenten soll sichtbar sein“): was die
// Liste der Pläne und der Graph eines Plans zeigen – rein, ohne DOM. Spalten = Wellen, Kacheln = Schritte (vor dem
// Start die Knoten des Plans, danach ihre Läufe), Pfeile = Abhängigkeiten. Positionen in Rastereinheiten
// (1 = `--space-1`), damit Kacheln (HTML) und Pfeile (SVG) mit derselben Rechnung auf derselben Stelle landen.
import {
  agentName, computeWaves, MAIN_AGENT_ID, dependencyState, planBudget, planProgress, runsByID,
  type AgentData, type AgentPlanData, type AgentPlanStatus, type AgentSnapshot, type DependencyState, type Rec, type RunData, type RunStatus,
} from "@based/brain";

// MARK: Liste der Pläne

export const PLAN_STATUS_LABEL: Record<AgentPlanStatus, string> = { draft: "Draft", running: "Running", needsYou: "Needs you", done: "Done", failed: "Failed", cancelled: "Cancelled" };

export interface PlanRow {
  id: string;
  name: string;
  goal?: string;
  status: AgentPlanStatus;
  total: number;
  done: number;
  costEUR: number;
  budgetEUR?: number;
  /** Schritte, die auf einen Menschen warten (Freigabe oder blockiert). */
  needsYou: number;
  /** „Running · 3 of 7 done · €0.42 of €5.00“. */
  detail: string;
  createdAt: number;
}

const euro = (n: number) => `€${n.toFixed(2)}`;
/** Aktive Pläne zuerst, dann Entwürfe, dann Abgeschlossenes; innerhalb jeweils der neueste oben. */
const RANK: Record<AgentPlanStatus, number> = { needsYou: 0, running: 1, failed: 2, draft: 3, done: 4, cancelled: 5 };

export function planRows(snap: Pick<AgentSnapshot, "plans" | "runs">): PlanRow[] {
  return (snap.plans ?? []).map((p) => {
    const pr = planProgress(p.data, snap.runs);
    const cost = pr.costEUR || p.data.budgetEUR ? ` · ${euro(pr.costEUR)}${p.data.budgetEUR ? ` of ${euro(p.data.budgetEUR)}` : ""}` : "";
    return {
      id: p.id, name: p.name || "Untitled plan", status: pr.status, total: pr.total, done: pr.done, costEUR: pr.costEUR, needsYou: pr.needsYou.length, createdAt: p.data.createdAt,
      ...(p.data.goal ? { goal: p.data.goal } : {}), ...(p.data.budgetEUR ? { budgetEUR: p.data.budgetEUR } : {}),
      detail: `${PLAN_STATUS_LABEL[pr.status]} · ${pr.done} of ${pr.total} done${cost}`,
    };
  }).sort((a, b) => RANK[a.status] - RANK[b.status] || b.createdAt - a.createdAt);
}

// MARK: Budget, Name, Löschen

/** Was der Plan zum Budget zeigt: Stand, und ob ein Hinweis nötig ist (Low-Modell ab 80 %, Stopp bei 100 %). */
export interface PlanBudgetView {
  spentEUR: number;
  budgetEUR?: number;
  /** `low`: weitere Schritte laufen auf dem Low-Modell; `stop`: Budget aufgebraucht, `waiting` Schritte warten. */
  notice?: "low" | "stop";
  /** Schritte, die noch warten (Lauf „queued“). */
  waiting: number;
}

export function planBudgetView(plan: Rec<AgentPlanData>, runs: readonly Rec<RunData>[]): PlanBudgetView {
  const b = planBudget(plan.id, plan.data.budgetEUR, runs);
  const byID = runsByID(runs);
  const waiting = plan.data.status === "started" ? plan.data.nodes.filter((n) => n.runID && byID.get(n.runID)?.data.status === "queued").length : 0;
  const pr = planProgress(plan.data, runs);
  const open = plan.data.status === "started" && pr.status !== "done";
  const notice = !open || b.budgetEUR === undefined ? undefined : pr.budgetStop || (b.level === "stop" && waiting) ? "stop" : b.level === "low" ? "low" : undefined;
  return { spentEUR: b.spentEUR, waiting, ...(b.budgetEUR !== undefined ? { budgetEUR: b.budgetEUR } : {}), ...(notice ? { notice } : {}) };
}

/**
 * Betrag aus dem Budget-Feld: „5“, „5.50“, „5,50“, „€ 5“. Leer heißt kein Budget (`null`); was keine Zahl ≥ 0 ist,
 * `undefined`. 0 entfernt das Budget wie leer.
 */
export function parseEuro(text: string): number | null | undefined {
  if (!text.trim()) return null;
  const t = text.trim().replace(/^€\s*|\s*€$/g, "").replace(/\s/g, "");
  if (!t) return undefined; // nur ein „€“: angefangen, nicht „kein Budget“
  if (!/^\d+([.,]\d{1,2})?$/.test(t)) return undefined;
  const n = Number(t.replace(",", "."));
  return n > 0 ? Math.round(n * 100) / 100 : null;
}

/** Vorschlag für „Raise budget“: das Doppelte des alten Budgets, mindestens 1 € über dem Verbrauchten. */
export function raisedBudget(spentEUR: number, budgetEUR: number | undefined): number {
  return Math.ceil(Math.max((budgetEUR ?? 0) * 2, spentEUR + 1));
}

/** Name eines neuen Plans aus dem Ziel: der Anfang bis zum Wortende, höchstens 60 Zeichen. */
export function planNameFromGoal(goal: string): string {
  const g = goal.trim().replace(/\s+/g, " ").replace(/[.!?]+$/, "");
  if (g.length <= 60) return g;
  const cut = g.slice(0, 60);
  const space = cut.lastIndexOf(" ");
  return `${(space > 30 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Löschen gibt es für Entwürfe und Pläne, an denen nichts mehr arbeitet; ein laufender Plan wird erst abgebrochen. */
export const planDeletable = (status: AgentPlanStatus) => status === "draft" || status === "done" || status === "failed" || status === "cancelled";

// MARK: Spalten (Wellen) und Kacheln (Schritte)

/** Stand einer Kachel: vor dem Start „draft“, danach der Status ihres Laufs. */
export type TileStatus = RunStatus | "draft";
/** Wie die Kachel aussieht: der Status, bei wartenden Läufen genauer, worauf sie warten. */
export type TileTone = "draft" | "queued" | "waiting" | "blocked" | "running" | "needsYou" | "done" | "failed" | "cancelled";

export const TILE_LABEL: Record<TileTone, string> = {
  draft: "Not started", queued: "Queued", waiting: "Waiting", blocked: "Blocked", running: "Running", needsYou: "Needs you", done: "Done", failed: "Failed", cancelled: "Stopped",
};

export interface PlanTile {
  /** Knoten-ID im Plan. */
  key: string;
  runID?: string;
  title: string;
  agent: string;
  role?: string;
  status: TileStatus;
  state: DependencyState | "draft";
  tone: TileTone;
  costEUR: number;
  /** Knoten, von denen dieser abhängt (nur solche im Plan). */
  deps: string[];
  /** Knoten, die ihn blockieren (fehlgeschlagen, abgebrochen, Lauf fehlt). */
  blockedBy: string[];
}

export interface PlanColumn {
  wave: number;
  costEUR: number;
  done: number;
  tiles: PlanTile[];
}

function toneOf(status: TileStatus, state: DependencyState | "draft"): TileTone {
  if (status === "queued") return state === "blocked" ? "blocked" : state === "waiting" ? "waiting" : "queued";
  return status;
}

/**
 * Spalten eines Plans. Gebaut aus den Knoten (nicht nur aus den Läufen), damit Entwürfe und Läufe, die nicht mehr im
 * Snapshot stehen, ihren Platz behalten. Wellen wie beim Start (`computeWaves`), Reihenfolge in einer Spalte nach
 * der mittleren Zeile der Vorgänger – so kreuzen sich die Pfeile selten.
 */
export function planColumns(plan: AgentPlanData, runs: readonly Rec<RunData>[], agents: readonly Rec<AgentData>[] = []): PlanColumn[] {
  const byID = runsByID(runs);
  const ids = new Set(plan.nodes.map((n) => n.id));
  const waves = computeWaves(plan.nodes);
  const runOfNode = new Map(plan.nodes.map((x) => [x.id, x.runID]));
  const tiles = plan.nodes.map((n, order): PlanTile & { order: number; wave: number } => {
    const run = plan.status !== "draft" && n.runID ? byID.get(n.runID) : undefined;
    const deps = (n.dependsOn ?? []).filter((d) => ids.has(d) && d !== n.id);
    const status: TileStatus = run ? run.data.status : plan.status === "draft" ? "draft" : "cancelled";
    const state = run ? dependencyState(run.data, byID) : "draft";
    const blockedBy = run && state === "blocked" ? deps.filter((d) => { const r = byID.get(runOfNode.get(d) ?? ""); return !r || r.data.status === "failed" || r.data.status === "cancelled"; }) : [];
    const role = (typeof run?.data.role === "string" && run.data.role) || n.role;
    return {
      key: n.id, title: n.title || run?.data.title || n.id, agent: agentName(run?.data.agentID ?? n.agentID ?? MAIN_AGENT_ID, agents),
      status, state, tone: toneOf(status, state), costEUR: run?.data.costEUR ?? 0, deps, blockedBy, order, wave: waves.get(n.id) ?? 1,
      ...(run ? { runID: run.id } : {}), ...(role ? { role } : {}),
    };
  });
  const cols = new Map<number, typeof tiles>();
  for (const t of tiles) cols.set(t.wave, [...(cols.get(t.wave) ?? []), t]);
  const row = new Map<string, number>();
  return [...cols.entries()].sort((a, b) => a[0] - b[0]).map(([wave, list]) => {
    const weight = (t: (typeof tiles)[number]) => {
      const placed = t.deps.map((d) => row.get(d)).filter((r): r is number => r !== undefined);
      return placed.length ? placed.reduce((s, r) => s + r, 0) / placed.length : Number.POSITIVE_INFINITY;
    };
    const sorted = [...list].sort((a, b) => {
      const wa = weight(a), wb = weight(b);
      return wa === wb ? a.order - b.order : wa === Number.POSITIVE_INFINITY ? 1 : wb === Number.POSITIVE_INFINITY ? -1 : wa - wb;
    });
    sorted.forEach((t, i) => row.set(t.key, i));
    return {
      wave,
      costEUR: sorted.reduce((s, t) => s + t.costEUR, 0),
      done: sorted.filter((t) => t.status === "done").length,
      tiles: sorted.map(({ order: _o, wave: _w, ...t }) => t),
    };
  });
}

/** Schritte, die „Retry“ wieder einreiht: fehlgeschlagen oder einzeln gestoppt – nicht in einem abgebrochenen Plan. */
export function retryable(plan: AgentPlanData, cols: readonly PlanColumn[]): PlanTile[] {
  if (plan.status !== "started") return [];
  return cols.flatMap((c) => c.tiles).filter((t) => t.runID && (t.status === "failed" || t.status === "cancelled"));
}

// MARK: Lage auf der Fläche

/** Maße in Rastereinheiten (1 = `--space-1`). */
export const GRID = { tileW: 52, tileH: 19, colGap: 10, rowGap: 3, head: 9 } as const;

export type EdgeTone = "done" | "open" | "blocked";

export interface TileBox { key: string; col: number; row: number; x: number; y: number }
export interface Edge {
  from: string;
  to: string;
  tone: EdgeTone;
  /** SVG-Pfad der Linie (Kubik-Bogen vom rechten Rand des Vorgängers zum linken Rand des Schritts). */
  path: string;
  /** SVG-Pfad der Pfeilspitze am Ziel. */
  head: string;
}
export interface GraphLayout {
  width: number;
  height: number;
  headers: { wave: number; x: number }[];
  tiles: TileBox[];
  edges: Edge[];
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Schmaler wird eine Kachel nicht: darunter bliebe vom Titel eines Schritts zu wenig. */
const MIN_TILE_W = 36;

/**
 * Kachelbreite, mit der alle Wellen in `room` Rastereinheiten passen (Astra, 26.12.2026, Befund 62). Geht das nicht,
 * behalten die Kacheln ihre volle Breite, und man geht mit Knöpfen durch die Wellen.
 */
export function fitTileW(waves: number, room: number | undefined): number {
  if (!waves || !room) return GRID.tileW;
  const w = Math.floor((room - (waves - 1) * GRID.colGap) / waves);
  return w < MIN_TILE_W ? GRID.tileW : Math.min(GRID.tileW, w);
}

/** Welche Wellen bei diesem Rollstand ganz zu sehen sind (Rastereinheiten), ab 0; mindestens eine. */
export function wavesInView(waves: number, tileW: number, left: number, room: number): { first: number; last: number } {
  const step = tileW + GRID.colGap;
  const first = Math.min(Math.max(0, waves - 1), Math.max(0, Math.ceil((left - 1) / step)));
  return { first, last: Math.min(waves - 1, Math.max(first, Math.floor((left + room - tileW + 1) / step))) };
}

export function layoutGraph(cols: readonly PlanColumn[], tileW: number = GRID.tileW): GraphLayout {
  const { tileH, colGap, rowGap, head } = GRID;
  const tiles: TileBox[] = [];
  const at = new Map<string, TileBox>();
  const tile = new Map<string, PlanTile>();
  cols.forEach((c, col) => c.tiles.forEach((t, row) => {
    const box = { key: t.key, col, row, x: col * (tileW + colGap), y: head + row * (tileH + rowGap) };
    tiles.push(box);
    at.set(t.key, box);
    tile.set(t.key, t);
  }));
  const rows = Math.max(0, ...cols.map((c) => c.tiles.length));
  const edges: Edge[] = [];
  for (const c of cols) for (const t of c.tiles) for (const d of t.deps) {
    const a = at.get(d), b = at.get(t.key);
    if (!a || !b) continue;
    const x1 = a.x + tileW, y1 = a.y + tileH / 2, x2 = b.x, y2 = b.y + tileH / 2;
    const dx = Math.max(colGap / 2, (x2 - x1) / 2);
    const src = tile.get(d)!.status;
    edges.push({
      from: d, to: t.key,
      tone: src === "done" ? "done" : src === "failed" || src === "cancelled" ? "blocked" : "open",
      path: `M${r1(x1)} ${r1(y1)} C${r1(x1 + dx)} ${r1(y1)} ${r1(x2 - dx)} ${r1(y2)} ${r1(x2)} ${r1(y2)}`,
      head: `M${r1(x2 - 2)} ${r1(y2 - 1.5)} L${r1(x2)} ${r1(y2)} L${r1(x2 - 2)} ${r1(y2 + 1.5)}`,
    });
  }
  return {
    width: cols.length ? cols.length * tileW + (cols.length - 1) * colGap : 0,
    height: head + (rows ? rows * tileH + (rows - 1) * rowGap : 0),
    headers: cols.map((c, col) => ({ wave: c.wave, x: col * (tileW + colGap) })),
    tiles,
    edges,
  };
}

// MARK: Tastatur im Graphen

/** Nächste Kachel für h/j/k/l und die Pfeile: Spalten wechseln behält die Zeile (so weit es sie gibt). */
export function moveInGraph(sizes: readonly number[], at: { col: number; row: number }, key: string): { col: number; row: number } | undefined {
  const k = key.length === 1 ? key.toLowerCase() : key;
  const clampRow = (col: number, row: number) => Math.max(0, Math.min((sizes[col] ?? 1) - 1, row));
  if (k === "h" || k === "ArrowLeft") return at.col > 0 ? { col: at.col - 1, row: clampRow(at.col - 1, at.row) } : at;
  if (k === "l" || k === "ArrowRight") return at.col < sizes.length - 1 ? { col: at.col + 1, row: clampRow(at.col + 1, at.row) } : at;
  if (k === "j" || k === "ArrowDown") return { col: at.col, row: clampRow(at.col, at.row + 1) };
  if (k === "k" || k === "ArrowUp") return { col: at.col, row: clampRow(at.col, at.row - 1) };
  return undefined;
}

/** Wo die Tastatur im Graphen anfängt: beim ersten Schritt, der Aufmerksamkeit braucht, sonst beim ersten offenen. */
export function graphStart(cols: readonly PlanColumn[]): { col: number; row: number } {
  const find = (f: (t: PlanTile) => boolean) => {
    for (let col = 0; col < cols.length; col++) {
      const row = cols[col]!.tiles.findIndex(f);
      if (row >= 0) return { col, row };
    }
    return undefined;
  };
  return find((t) => t.tone === "needsYou" || t.tone === "failed" || t.tone === "blocked") ?? find((t) => t.status !== "done") ?? { col: 0, row: 0 };
}
