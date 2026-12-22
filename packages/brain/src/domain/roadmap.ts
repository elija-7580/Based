// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Roadmap eines Projekts (Abnahme 22.12.2026, C5 „Projekte mit Roadmap“): Meilensteine und die Aufgaben, die bis
// dahin fällig sind.
//
// Datenformat (docs/data-format.md, „Meilensteine am Projekt“): optionales, additives Feld `ProjectData.milestones`,
// eine Liste aus `{ id, name, day, doneAt? }`. `day` ist der Kalendertag „YYYY-MM-DD“ und steht im Record – er hängt
// nicht von der Zeitzone des Geräts ab (BSD-578). `doneAt` in Unix-Millisekunden. Ältere Apps lassen das Feld stehen.
// Die Zuordnung der Aufgaben wird gerechnet (Fälligkeit der Zeile gegen die Tage der Meilensteine); an Trackern und
// Zeilen ändert sich nichts. Geschrieben wird nur der eine Projekt-Record, und nur wenn der Mensch einen Meilenstein
// anlegt oder ändert. Einträge und Felder, die diese Version nicht kennt, bleiben dabei erhalten.
import { localDay, type WorkspaceStore } from "@based/core";
import { fromMs, getRecord, PROJECT_TYPE, updateRecord, type ProjectData } from "../agents/records.js";
import { projectTasks, type ProjectTaskRow } from "./projects.js";

export interface Milestone {
  id: string;
  name: string;
  /** Kalendertag „YYYY-MM-DD“. */
  day: string;
  /** Als erreicht markiert (Unix-ms). */
  doneAt?: number;
}

export const MILESTONE_NAME_MAX = 200;
export const MILESTONES_MAX = 200;

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Gültiger Kalendertag (auch der 30. Februar fällt durch). */
export function isCalendarDay(day: unknown): day is string {
  const m = typeof day === "string" ? DAY_RE.exec(day) : null;
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

const isMilestone = (x: unknown): x is Milestone => {
  const m = x as Milestone | null;
  return !!m && typeof m === "object" && typeof m.id === "string" && m.id !== "" && typeof m.name === "string" && isCalendarDay(m.day);
};

/** Meilensteine eines Projekts, nach Tag (dann Name, Kennung). Nur gültig geformte Einträge; ohne Feld leer. */
export function milestonesOf(d: ProjectData): Milestone[] {
  const v = d.milestones;
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: Milestone[] = [];
  for (const x of v) {
    if (!isMilestone(x) || seen.has(x.id)) continue;
    seen.add(x.id);
    out.push({ id: x.id, name: x.name, day: x.day, ...(typeof x.doneAt === "number" && Number.isFinite(x.doneAt) ? { doneAt: x.doneAt } : {}) });
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

export type MilestoneState =
  /** Vom Menschen als erreicht markiert. */
  | "done"
  /** Der Tag liegt noch vor uns oder es ist nichts mehr offen. */
  | "onTrack"
  /** Der Tag ist vorbei und es sind noch Aufgaben offen. */
  | "late";

export interface RoadmapGroup {
  tasks: ProjectTaskRow[];
  done: number;
  total: number;
}

export interface RoadmapMilestone extends Milestone, RoadmapGroup {
  state: MilestoneState;
}

export interface ProjectRoadmap {
  /** Heute als Kalendertag (aus `nowMs` in der Zeitzone des lesenden Geräts). */
  today: string;
  milestones: RoadmapMilestone[];
  /** Fällig nach dem letzten Meilenstein. */
  later: RoadmapGroup;
  /** Ohne Fälligkeit („No date“). */
  undated: RoadmapGroup;
}

const CLOSED = new Set(["done", "cancelled"]);
const group = (tasks: ProjectTaskRow[]): RoadmapGroup => ({ tasks, done: tasks.filter((t) => CLOSED.has(t.phase)).length, total: tasks.length });

/**
 * Roadmap eines Agenten-Projekts: Meilensteine in der Reihenfolge ihrer Tage, je mit den Aufgaben des Projekts, deren
 * Fälligkeit nach dem vorigen Meilenstein und spätestens an seinem Tag liegt. Haben zwei Meilensteine denselben Tag,
 * stehen die Aufgaben beim ersten. Liest nur.
 */
export function projectRoadmap(store: WorkspaceStore, projectID: string, nowMs: number): ProjectRoadmap | undefined {
  const p = getRecord<ProjectData>(store, PROJECT_TYPE, projectID);
  if (!p) return undefined;
  const today = localDay(fromMs(nowMs));
  const ms = milestonesOf(p.data);
  const buckets: ProjectTaskRow[][] = ms.map(() => []);
  const later: ProjectTaskRow[] = [], undated: ProjectTaskRow[] = [];
  for (const t of projectTasks(store, projectID)?.tasks ?? []) {
    if (!t.dueDay) { undated.push(t); continue; }
    const i = ms.findIndex((m) => t.dueDay! <= m.day);
    (i < 0 ? later : buckets[i]!).push(t);
  }
  return {
    today,
    milestones: ms.map((m, i) => {
      const g = group(buckets[i]!);
      return { ...m, ...g, state: m.doneAt !== undefined ? "done" : m.day < today && g.done < g.total ? "late" : "onTrack" };
    }),
    later: group(later), undated: group(undated),
  };
}

// MARK: Ändern (nur der eine Projekt-Record, rückgängig machbar)

type Stored = NonNullable<ProjectData["milestones"]>;
/** Die gespeicherte Liste, wie sie ist (auch Einträge, die diese Version nicht versteht). */
const raw = (d: ProjectData): Stored => (Array.isArray(d.milestones) ? [...d.milestones] : []);
const cleanName = (name: string) => name.normalize("NFC").replace(/\s+/g, " ").trim().slice(0, MILESTONE_NAME_MAX);

function project(store: WorkspaceStore, projectID: string) {
  if (store.isReadOnly) throw new Error("This workspace is read-only.");
  const p = getRecord<ProjectData>(store, PROJECT_TYPE, projectID);
  if (!p) throw new Error("This project no longer exists.");
  return p;
}

/** Neuer Meilenstein. `id` nur für wiederholbare Schreiber; gibt es ihn schon, kommt er unverändert zurück. */
export function addMilestone(store: WorkspaceStore, projectID: string, input: { name: string; day: string; id?: string }): Milestone {
  const p = project(store, projectID);
  const name = cleanName(input.name);
  if (!name) throw new Error("Give the milestone a name.");
  if (!isCalendarDay(input.day)) throw new Error("Choose a date for the milestone.");
  const existing = input.id ? milestonesOf(p.data).find((m) => m.id === input.id) : undefined;
  if (existing) return existing;
  if (raw(p.data).length >= MILESTONES_MAX) throw new Error(`A project can have up to ${MILESTONES_MAX} milestones.`);
  const m: Milestone = { id: input.id ?? crypto.randomUUID(), name, day: input.day };
  store.transact("Add milestone", (tx) => updateRecord<ProjectData>(tx, PROJECT_TYPE, projectID, (d) => { d.milestones = [...raw(d), m]; }), { undoable: true });
  return m;
}

export interface MilestonePatch {
  name?: string;
  day?: string;
  /** `true`: als erreicht markieren (Zeitpunkt `nowMs`), `false`: wieder öffnen. */
  done?: boolean;
}

/** Umbenennen, Datum ändern, erreicht/offen. `false`: nichts geändert. */
export function updateMilestone(store: WorkspaceStore, projectID: string, id: string, patch: MilestonePatch, nowMs: number): boolean {
  const p = project(store, projectID);
  const cur = milestonesOf(p.data).find((m) => m.id === id);
  if (!cur) throw new Error("This milestone no longer exists.");
  const name = patch.name !== undefined ? cleanName(patch.name) : cur.name;
  if (!name) throw new Error("Give the milestone a name.");
  if (patch.day !== undefined && !isCalendarDay(patch.day)) throw new Error("Choose a date for the milestone.");
  const day = patch.day ?? cur.day;
  const done = patch.done ?? cur.doneAt !== undefined;
  if (name === cur.name && day === cur.day && done === (cur.doneAt !== undefined)) return false;
  store.transact("Edit milestone", (tx) => updateRecord<ProjectData>(tx, PROJECT_TYPE, projectID, (d) => {
    let found = false;
    d.milestones = raw(d).map((x) => {
      // nur der erste Eintrag mit dieser Kennung ist der gelesene; ein doppelter bleibt, wie er ist
      if (found || !isMilestone(x) || x.id !== id) return x;
      found = true;
      // Unbekannte Felder des Eintrags bleiben stehen.
      const next: Stored[number] = { ...x, name, day };
      if (!done) delete next.doneAt;
      else if (typeof x.doneAt !== "number") next.doneAt = nowMs;
      return next;
    });
  }), { undoable: true });
  return true;
}

/** Meilenstein entfernen; die Aufgaben bleiben, wie sie sind. `false`: gab es nicht. */
export function removeMilestone(store: WorkspaceStore, projectID: string, id: string): boolean {
  const p = project(store, projectID);
  if (!milestonesOf(p.data).some((m) => m.id === id)) return false;
  store.transact("Remove milestone", (tx) => updateRecord<ProjectData>(tx, PROJECT_TYPE, projectID, (d) => {
    const rest = raw(d).filter((x) => !(isMilestone(x) && x.id === id));
    if (rest.length) d.milestones = rest;
    else delete d.milestones;
  }), { undoable: true });
  return true;
}
