// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Home zeigt den Stand der Arbeit je Projekt statt eines Chatverlaufs (Elija, 21./22.12.2026).
// Schritte sind Läufe der Agenten und Anfragen an den Main Agent, die ohne eigenen Lauf fertig wurden – und die offenen
// Aufgaben des Projekts aus dem Tracker (22.12.2026, „ein Projekt“). Eine Aufgabe, für die ein Lauf arbeitet
// (`taskRowID`), ist ein Schritt, nicht zwei: der Schritt der Aufgabe trägt dann den Stand des Laufs.

import { agentName, runActorName, requestTitle, toMs, untouchedIssue, type AgentSnapshot, type domain, isCheckIn } from "@based/brain";
import { taskCard } from "@based/brain/home";

export type StepState = "done" | "running" | "needs" | "queued" | "failed";
export interface MapStep { id: string; title: string; who: string; state: StepState; atMs: number; runID?: string; taskID?: string; startMs?: number; projectID?: string;
  /** Läufe, auf die dieser Schritt wartet. */
  after?: string[];
  /** Aufgabe im Tracker (Zeile). Mit `runID`: ein Lauf arbeitet gerade für sie. */
  rowID?: string;
  /** Wort für den Stand, wenn es nicht das des Zeichens ist: der Status der Aufgabe („In progress“). */
  label?: string;
  /** Alle Zuständigen einer Aufgabe (sonst `who`). */
  people?: string[];
  /** Geplanter Zeitraum einer Aufgabe (Beginn bis Ende des Fälligkeitstags) für die Zeitachse. */
  span?: { fromMs: number; toMs: number } }
export interface MapProject {
  /** Leer: Arbeit ohne Projekt. */
  id: string; name: string; goal: string; status: "needs" | "running" | "queued" | "ready" | "paused" | "done";
  steps: MapStep[]; done: number; total: number; atMs: number;
}

const DAY = 86_400_000;
const RUN_STATE: Record<string, StepState | undefined> = { queued: "queued", running: "running", needsYou: "needs", done: "done", failed: "failed" };
const PHASE_STATE: Record<string, StepState | undefined> = {
  received: "queued", understanding: "running", executing: "running", question: "needs", proposal: "needs", done: "done", answered: "done", fallback: "failed",
};
const RANK: Record<MapProject["status"], number> = { needs: 0, running: 1, queued: 2, ready: 3, paused: 4, done: 5 };

/** Aufgaben je Projekt, wie `domain.projectsWork` sie liefert. */
export type ProjectsWork = Readonly<Record<string, domain.ProjectWork>>;
const OPEN_RUN: ReadonlySet<StepState> = new Set<StepState>(["running", "needs", "queued"]);

/** `omit`: die Anfrage, die gerade groß als Ablauf im Projekt steht. `work`: Aufgaben der Projekte aus dem Tracker. */
export function projectMap(snap: AgentSnapshot, nowMs: number, omit?: string, work: ProjectsWork = {}): MapProject[] {
  const byProject = new Map<string, MapStep[]>();
  const add = (project: string | undefined, step: MapStep) => {
    const id = project && known.has(project) ? project : "";
    // Ohne Projekt zählt nur, was offen oder von heute ist: das Bild zeigt den Stand, nicht das Archiv.
    if (!id && (step.state === "done" || step.state === "failed") && nowMs - step.atMs > DAY) return;
    const steps = byProject.get(id);
    if (steps) steps.push(step);
    else byProject.set(id, [step]);
  };
  const known = new Set(snap.projects.map((p) => p.id));
  // Offene Aufgaben nach Zeile; ihr Lauf wird kein eigener Schritt. Erledigte: ihr Lauf bleibt der Schritt.
  const openRow = new Map<string, MapStep>();
  const doneRows = new Map<string, Set<string>>();
  for (const [projectID, w] of Object.entries(work)) {
    if (!known.has(projectID)) continue;
    doneRows.set(projectID, new Set(w.doneIDs));
    for (const t of w.open) {
      if (openRow.has(t.id)) continue;
      const end = t.endMs ?? t.dueMs;
      openRow.set(t.id, {
        id: "row:" + t.id, rowID: t.id, title: t.title, state: "queued", atMs: t.updatedAtMs, projectID,
        who: t.assignees[0] ?? "", people: t.assignees, ...(t.status ? { label: t.status } : {}),
        ...(end !== undefined ? { span: { fromMs: t.startMs ?? end, toMs: end + DAY } } : {}),
      });
    }
  }
  const covered = new Set<string>();
  for (const r of snap.runs) {
    const state = RUN_STATE[r.data.status];
    if (r.data.kind === "chat" || r.data.kind === "main" || isCheckIn(r.data) || !state) continue;
    if (r.data.taskID) covered.add(r.data.taskID);
    if (omit && r.data.taskID === omit) continue;
    const row = typeof r.data.taskRowID === "string" ? openRow.get(r.data.taskRowID) : undefined;
    if (row) {
      // Eine Aufgabe, ein Schritt: arbeitet oder wartet ein Lauf für sie, zeigt der Schritt dessen Stand und führt dorthin.
      const at = toMs(r.data.endedAt ?? r.data.startedAt);
      if (OPEN_RUN.has(state) && (!row.runID || at >= row.atMs)) {
        Object.assign(row, { runID: r.id, state, atMs: at, startMs: toMs(r.data.startedAt) });
        delete row.label;
        const who = runActorName(r.data, (id) => agentName(id, snap.agents ?? []));
        if (!row.people?.includes(who)) row.people = [...(row.people ?? []), who];
      }
      continue;
    }
    if (typeof r.data.taskRowID === "string") for (const [projectID, ids] of doneRows) if (ids.delete(r.data.taskRowID) && !ids.size) doneRows.delete(projectID);
    add(r.data.projectID, {
      id: "run:" + r.id, runID: r.id, title: r.data.title || r.name, state, atMs: toMs(r.data.endedAt ?? r.data.startedAt),
      startMs: toMs(r.data.startedAt), ...(r.data.dependsOn?.length ? { after: r.data.dependsOn } : {}),
      ...(r.data.projectID ? { projectID: r.data.projectID } : {}),
      who: runActorName(r.data, (id) => agentName(id, snap.agents ?? [])),
    });
  }
  for (const t of snap.tasks) {
    if (t.id === omit || covered.has(t.id) || untouchedIssue(t.data)) continue; // das Issue steht als Aufgabe da
    const state = PHASE_STATE[taskCard(t, snap.runs).phase];
    if (state) add(t.data.projectID, { id: "task:" + t.id, taskID: t.id, title: requestTitle(t.data), who: "Main agent", state, atMs: toMs(t.data.updatedAt), startMs: toMs(t.data.createdAt), ...(t.data.projectID ? { projectID: t.data.projectID } : {}) });
  }
  for (const s of openRow.values()) add(s.projectID, s);
  const shape = (id: string, name: string, goal: string, base: "ready" | "paused" | "done", updated: number): MapProject => {
    const steps = (byProject.get(id) ?? []).sort((a, b) => a.atMs - b.atMs);
    // Eine offene Aufgabe ohne Lauf ist Arbeit des Menschen: sie macht das Projekt nicht „Queued“.
    const has = (s: StepState) => steps.some((x) => x.state === s && (!x.rowID || !!x.runID));
    // Erledigte Aufgaben zählen im Fortschritt mit, stehen aber nicht als Schritte da (ihr Lauf, falls es einen gab, schon).
    const closed = doneRows.get(id)?.size ?? 0;
    return {
      id, name, goal, steps, done: steps.filter((s) => s.state === "done").length + closed, total: steps.length + closed,
      status: has("needs") ? "needs" : has("running") ? "running" : has("queued") ? "queued" : base,
      atMs: steps.at(-1)?.atMs ?? updated,
    };
  };
  const out = snap.projects.map((p) => shape(p.id, p.name, p.data.goal ?? "", p.data.status === "active" ? "ready" : p.data.status, toMs(p.updatedAt)))
    .filter((p) => p.status !== "done")
    .sort((a, b) => RANK[a.status] - RANK[b.status] || b.atMs - a.atMs || a.name.localeCompare(b.name));
  if (byProject.has("")) out.push(shape("", "No project", "", "ready", 0));
  return out;
}

const ORDER: Record<StepState, number> = { done: 0, failed: 0, running: 1, needs: 2, queued: 3 };
/** Die Schritte, die unter einem Projekt stehen: das Letzte, was fertig wurde, dann alles Offene in der Reihenfolge der Arbeit. */
export function lineSteps(steps: readonly MapStep[], limit: number): MapStep[] {
  const line = [...steps].sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.atMs - b.atMs);
  const past = line.filter((s) => ORDER[s.state] === 0), open = line.slice(past.length);
  const kept = open.slice(0, limit);
  const room = limit - kept.length;
  return [...(room ? past.slice(-room) : []), ...kept];
}

export interface AxisStep { step: MapStep; from: number; to: number; /** Zeilen in derselben Gruppe, auf die er wartet. */ after: number[] }
/** Aufgaben ohne Lauf stehen nur mit einem Termin auf der Achse. */
const planned = (s: MapStep) => !!s.rowID && !s.runID;
/** Liegt der Schritt im Zeitraum? Geplantes mit seinem Termin, Fertiges von Beginn bis Ende, Laufendes bis jetzt, Wartendes ab jetzt. */
export function inWindow(s: MapStep, fromMs: number, toMs: number, nowMs: number): boolean {
  if (planned(s)) return !!s.span && s.span.toMs > fromMs && s.span.fromMs < toMs;
  const begin = s.state === "queued" ? nowMs : s.startMs ?? s.atMs;
  return begin < toMs && (s.state === "done" || s.state === "failed" ? s.atMs : nowMs) >= fromMs;
}
/** Legt Schritte auf eine Achse von `fromMs` bis `toMs` (Prozent). Wartendes steht hinter dem, worauf es wartet. */
export function onAxis(steps: readonly MapStep[], fromMs: number, toMs: number, nowMs: number): AxisStep[] {
  const pct = (ms: number) => Math.min(100, Math.max(0, ((ms - fromMs) / (toMs - fromMs)) * 100));
  const sorted = steps.filter((s) => inWindow(s, fromMs, toMs, nowMs))
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || (a.startMs ?? a.atMs) - (b.startMs ?? b.atMs));
  // Jeder Schritt steht unter dem, worauf er wartet (bei einem Kreis bleibt die Reihenfolge der Zeit).
  const seen: MapStep[] = [], visited = new Set<MapStep>();
  const place = (s: MapStep) => {
    if (visited.has(s)) return;
    visited.add(s);
    for (const id of s.after ?? []) { const d = sorted.find((x) => x.runID === id); if (d) place(d); }
    seen.push(s);
  };
  sorted.forEach(place);
  const row = new Map(seen.map((s, i) => [s.runID, i]));
  const out: AxisStep[] = [];
  for (const [i, step] of seen.entries()) {
    const after = (step.after ?? []).flatMap((id) => { const n = row.get(id); return n !== undefined && n < i ? [n] : []; });
    if (planned(step)) {
      const from = Math.min(pct(step.span!.fromMs), 92);
      out.push({ step, from, to: Math.max(from, pct(step.span!.toMs)), after });
      continue;
    }
    const start = pct(step.startMs ?? step.atMs);
    const from = step.state === "queued" ? Math.max(pct(nowMs), ...after.map((n) => out[n]!.from)) + 3 : start;
    out.push({ step, from: Math.min(from, 92), to: Math.max(from, step.state === "done" || step.state === "failed" ? pct(step.atMs) : pct(nowMs)), after });
  }
  return out;
}
