// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Home zeigt den Stand der Arbeit je Projekt statt eines Chatverlaufs (Elija, 21./22.12.2026).
// Schritte sind Läufe der Agenten und Anfragen an den Main Agent, die ohne eigenen Lauf fertig wurden.

import { agentName, MAIN_AGENT_ID, requestTitle, toMs, type AgentSnapshot } from "@based/brain";
import { taskCard } from "@based/brain/home";

export type StepState = "done" | "running" | "needs" | "queued" | "failed";
export interface MapStep { id: string; title: string; who: string; state: StepState; atMs: number; runID?: string; taskID?: string; startMs?: number; projectID?: string;
  /** Läufe, auf die dieser Schritt wartet. */
  after?: string[] }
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

/** `omit`: die Anfrage, die gerade groß als Ablauf im Projekt steht. */
export function projectMap(snap: AgentSnapshot, nowMs: number, omit?: string): MapProject[] {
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
  const covered = new Set<string>();
  for (const r of snap.runs) {
    const state = RUN_STATE[r.data.status];
    if (r.data.kind === "chat" || r.data.kind === "main" || !state) continue;
    if (r.data.taskID) covered.add(r.data.taskID);
    if (omit && r.data.taskID === omit) continue;
    add(r.data.projectID, {
      id: "run:" + r.id, runID: r.id, title: r.data.title || r.name, state, atMs: toMs(r.data.endedAt ?? r.data.startedAt),
      startMs: toMs(r.data.startedAt), ...(r.data.dependsOn?.length ? { after: r.data.dependsOn } : {}),
      ...(r.data.projectID ? { projectID: r.data.projectID } : {}),
      who: r.data.agentID === MAIN_AGENT_ID ? "Main agent" : agentName(r.data.agentID, snap.agents ?? []),
    });
  }
  for (const t of snap.tasks) {
    if (t.id === omit || covered.has(t.id)) continue;
    const state = PHASE_STATE[taskCard(t, snap.runs).phase];
    if (state) add(t.data.projectID, { id: "task:" + t.id, taskID: t.id, title: requestTitle(t.data), who: "Main agent", state, atMs: toMs(t.data.updatedAt), startMs: toMs(t.data.createdAt), ...(t.data.projectID ? { projectID: t.data.projectID } : {}) });
  }
  const shape = (id: string, name: string, goal: string, base: "ready" | "paused" | "done", updated: number): MapProject => {
    const steps = (byProject.get(id) ?? []).sort((a, b) => a.atMs - b.atMs);
    const has = (s: StepState) => steps.some((x) => x.state === s);
    return {
      id, name, goal, steps, done: steps.filter((s) => s.state === "done").length, total: steps.length,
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
/** Legt Schritte auf eine Achse von `fromMs` bis `toMs` (Prozent). Wartendes steht hinter dem, worauf es wartet. */
export function onAxis(steps: readonly MapStep[], fromMs: number, toMs: number, nowMs: number): AxisStep[] {
  const pct = (ms: number) => Math.min(100, Math.max(0, ((ms - fromMs) / (toMs - fromMs)) * 100));
  const sorted = steps.filter((s) => s.state !== "done" && s.state !== "failed" || s.atMs >= fromMs)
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
    const start = pct(step.startMs ?? step.atMs);
    const from = step.state === "queued" ? Math.max(pct(nowMs), ...after.map((n) => out[n]!.from)) + 3 : start;
    out.push({ step, from: Math.min(from, 92), to: Math.max(from, step.state === "done" || step.state === "failed" ? pct(step.atMs) : pct(nowMs)), after });
  }
  return out;
}
