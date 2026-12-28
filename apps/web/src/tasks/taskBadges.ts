// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Woran ein Agent an einer Aufgabe gerade arbeitet (Elija 11.12.2026, Multica-Abgleich: Agenten sichtbar bei der Arbeit).
// Je Zeile zählt der neueste Lauf mit ihrer Kennung (`taskRowID`); gezeigt wird er, solange er läuft, wartet, eine
// Freigabe braucht oder fehlgeschlagen ist. Fertige Läufe zeigt die Aufgabe selbst (Status „In review“, Ergebnis im Text).
import { agentName, isRunFinished, runActorName, toMs, type AgentSnapshot, type Rec, type RunData } from "@based/brain";
import { elapsed, type Presence } from "../team/model.js";

export interface TaskBadge {
  runID: string;
  /** Name des Agenten oder Squads. */
  who: string;
  presence: Presence | "failed";
  /** „Working · 3 min“, „Queued“, „Needs you“, „Failed“. */
  text: string;
}

const squadName = (snap: AgentSnapshot, id: string) => snap.squads?.find((q) => q.id === id)?.name ?? "Removed squad";

function who(snap: AgentSnapshot, r: Rec<RunData>): string {
  const a = r.data.assignee;
  if (typeof a === "string" && a.startsWith("squad:")) return squadName(snap, a.slice(6));
  if (typeof a === "string" && a.startsWith("agent:")) return agentName(a.slice(6), snap.agents ?? []);
  return runActorName(r.data, (id) => agentName(id, snap.agents ?? []));
}

export function taskBadges(snap: AgentSnapshot | undefined, nowMs: number): Map<string, TaskBadge> {
  const out = new Map<string, TaskBadge>();
  if (!snap) return out;
  const newest = new Map<string, Rec<RunData>>();
  for (const r of snap.runs) {
    const row = r.data.taskRowID;
    if (typeof row !== "string") continue;
    const cur = newest.get(row);
    if (!cur || r.data.startedAt > cur.data.startedAt) newest.set(row, r);
  }
  for (const [row, r] of newest) {
    const s = r.data.status;
    if (isRunFinished(s) && s !== "failed") continue;
    const base = { runID: r.id, who: who(snap, r) };
    if (s === "running") out.set(row, { ...base, presence: "working", text: `Working · ${elapsed(nowMs - toMs(r.data.startedAt))}` });
    else if (s === "needsYou") out.set(row, { ...base, presence: "needsYou", text: "Needs you" });
    else if (s === "queued") out.set(row, { ...base, presence: "queued", text: "Queued" });
    else out.set(row, { ...base, presence: "failed", text: "Failed" });
  }
  return out;
}
