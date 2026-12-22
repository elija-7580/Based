// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gemeinsame Projekt-Leseschnittstelle (Elija 12.12.2026, docs/architecture/task-project-migration.md, Teil 2).
// Heute gibt es zwei Arten „Projekt“, die nichts voneinander wissen:
//
//   Agenten-Projekt  – Record `agentProject` (Ziel, Seite, Kontext-Seiten, Budget, Regeln); Läufe, Requests, Routinen
//                      und Pläne zeigen mit `projectID` darauf.                                  → ProjectRef { kind: "agent" }
//   Tracker-Projekt  – Option der Auswahl „Project“ in einem Aufgaben-Tracker; Zeilen tragen die Option.
//                                                                                                 → ProjectRef { kind: "option" }
//
// Verbunden werden sie nur ausdrücklich: das optionale Feld `ProjectData.trackerOptions` (additiv, ältere Apps lassen
// es stehen) nennt Tracker-Optionen, die zu einem Agenten-Projekt gehören. Gleiche Namen ergeben höchstens einen
// Vorschlag (`proposeProjectLinks`), mehrdeutige werden als solche gekennzeichnet, nichts wird automatisch verbunden.
import { plainText, rowsOf, valueCase, type Database, type PropertySchema, type WorkspaceStore } from "@based/core";
import { getRecord, listRecordsOf, PROJECT_TYPE, RUN_TYPE, SCHEDULE_TYPE, updateRecord, type ProjectData, type Rec, type RunData, type ScheduleData } from "../agents/records.js";
import { TASK_TYPE, type TaskData } from "../agents/task.js";
import { PLAN_TYPE, type AgentPlanData } from "../agents/graph.js";
import { listTasks, taskTrackers, TaskIndex, type TaskPhase } from "./tasks.js";

export type ProjectRef = { kind: "agent"; id: string } | { kind: "option"; databaseID: string; optionID: string };

/** Ausdrückliche Verbindung Agenten-Projekt → Tracker-Option (im Record unter `trackerOptions`). */
export interface TrackerOptionLink { databaseID: string; optionID: string }

export interface ProjectCounts {
  /** Tracker-Zeilen (bei Agenten-Projekten: über verbundene Optionen). */
  tasks: number;
  openTasks: number;
  runs: number;
  requests: number;
  routines: number;
  plans: number;
}

export interface ProjectView {
  ref: ProjectRef;
  name: string;
  /** Nur Agenten-Projekte. */
  status?: ProjectData["status"];
  goal?: string;
  /** Projektseite und Kontext-Seiten (Dokumente des Projekts). */
  pageIDs: string[];
  /** Agenten-Projekt: verbundene Optionen; Option: das verbundene Agenten-Projekt (höchstens eins, sonst mehrdeutig). */
  linked: ProjectRef[];
  counts: ProjectCounts;
}

const norm = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

const projectProperty = (db: Database): PropertySchema | undefined => db.properties.find((p) => p.type === "select" && /^(project|projekt)$/i.test(p.name.trim()));

/** Verbundene Optionen eines Agenten-Projekts (nur gültig geformte Einträge). */
export function trackerLinks(d: ProjectData): TrackerOptionLink[] {
  const v = d.trackerOptions;
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is TrackerOptionLink => !!x && typeof x === "object" && typeof (x as TrackerOptionLink).databaseID === "string" && typeof (x as TrackerOptionLink).optionID === "string");
}

const optKey = (databaseID: string, optionID: string) => `${databaseID}/${optionID}`;
const empty = (): ProjectCounts => ({ tasks: 0, openTasks: 0, runs: 0, requests: 0, routines: 0, plans: 0 });

/** Alle Projekte beider Arten, mit Zählern. Ein Durchgang über die Wurzel und einer über die Zeilen der Tracker. */
export function listProjects(store: WorkspaceStore): ProjectView[] {
  const r = listRecordsOf(store, [PROJECT_TYPE, RUN_TYPE, TASK_TYPE, SCHEDULE_TYPE, PLAN_TYPE]);
  const projects = r[PROJECT_TYPE] as Rec<ProjectData>[];
  const byAgent = new Map<string, ProjectCounts>(projects.map((p) => [p.id, empty()]));
  const count = (id: unknown, k: keyof ProjectCounts) => { const c = typeof id === "string" ? byAgent.get(id) : undefined; if (c) c[k] += 1; };
  for (const x of r[RUN_TYPE] as Rec<RunData>[]) count(x.data.projectID, "runs");
  for (const x of r[TASK_TYPE] as Rec<TaskData>[]) count(x.data.projectID, "requests");
  for (const x of r[SCHEDULE_TYPE] as Rec<ScheduleData>[]) count(x.data.projectID, "routines");
  for (const x of r[PLAN_TYPE] as Rec<AgentPlanData>[]) count(x.data.projectID, "plans");

  // Optionen und ihre Zeilen
  const options: ProjectView[] = [];
  const byOption = new Map<string, ProjectView>();
  for (const db of taskTrackers(store)) {
    const pp = projectProperty(db);
    if (!pp?.options?.length) continue;
    const status = db.properties.find((p) => p.type === "status");
    const closed = new Set(status?.statusGroups?.at(-1)?.optionIDs ?? []);
    for (const o of pp.options) {
      const v: ProjectView = { ref: { kind: "option", databaseID: db.id, optionID: o.id }, name: o.name, pageIDs: [], linked: [], counts: empty() };
      options.push(v);
      byOption.set(optKey(db.id, o.id), v);
    }
    for (const row of rowsOf(store, db.id)) {
      if (row.trashedAt !== undefined || row.props?.isTemplate === true) continue;
      const c = valueCase(row.values?.[pp.id]);
      const v = c?.[0] === "select" && typeof c[1] === "string" ? byOption.get(optKey(db.id, c[1])) : undefined;
      if (!v) continue;
      v.counts.tasks += 1;
      const sc = status ? valueCase(row.values?.[status.id]) : undefined;
      if (!(typeof sc?.[1] === "string" && closed.has(sc[1]))) v.counts.openTasks += 1;
    }
  }

  const agentViews: ProjectView[] = projects.map((p) => {
    const links = trackerLinks(p.data).filter((l) => byOption.has(optKey(l.databaseID, l.optionID)));
    const counts = byAgent.get(p.id)!;
    for (const l of links) {
      const o = byOption.get(optKey(l.databaseID, l.optionID))!;
      counts.tasks += o.counts.tasks;
      counts.openTasks += o.counts.openTasks;
      o.linked.push({ kind: "agent", id: p.id });
    }
    const pageIDs = [...new Set([p.data.pageID, ...(p.data.contextPages ?? [])].filter((x): x is string => typeof x === "string" && store.blocks.has(x)))];
    return {
      ref: { kind: "agent", id: p.id }, name: p.name, status: p.data.status, ...(p.data.goal ? { goal: p.data.goal } : {}), pageIDs,
      linked: links.map((l) => ({ kind: "option" as const, ...l })), counts,
    };
  });
  return [...agentViews, ...options].sort((a, b) => a.name.localeCompare(b.name) || a.ref.kind.localeCompare(b.ref.kind));
}

export type LinkProposalState =
  /** Schon ausdrücklich verbunden. */
  | "linked"
  /** Genau ein Agenten-Projekt mit gleichem Namen; nur ein Vorschlag, der Mensch bestätigt. */
  | "suggested"
  /** Mehrere Agenten-Projekte oder mehrere Optionen mit gleichem Namen: nicht vorschlagen, nur zeigen. */
  | "ambiguous"
  /** Kein Agenten-Projekt mit diesem Namen. */
  | "unmatched";

export interface LinkProposal {
  option: { databaseID: string; optionID: string; name: string; trackerTitle: string };
  state: LinkProposalState;
  /** Agenten-Projekte gleichen Namens (bei `linked`: das verbundene). */
  candidates: { id: string; name: string }[];
}

/**
 * Migrationsvorschlag: für jede Tracker-Option, ob und womit sie verbunden werden könnte. Schreibt nichts. Gleicher
 * Name ist nie genug für eine automatische Verbindung; `suggested` heißt „dem Menschen zeigen“.
 */
export function proposeProjectLinks(store: WorkspaceStore): LinkProposal[] {
  const projects = listRecordsOf(store, [PROJECT_TYPE])[PROJECT_TYPE] as Rec<ProjectData>[];
  const linkedTo = new Map<string, string[]>();
  for (const p of projects) for (const l of trackerLinks(p.data)) { const k = optKey(l.databaseID, l.optionID); linkedTo.set(k, [...(linkedTo.get(k) ?? []), p.id]); }
  const byName = new Map<string, Rec<ProjectData>[]>();
  for (const p of projects) { const k = norm(p.name); if (k) byName.set(k, [...(byName.get(k) ?? []), p]); }
  const opts: LinkProposal["option"][] = [];
  for (const db of taskTrackers(store)) {
    const pp = projectProperty(db);
    for (const o of pp?.options ?? []) opts.push({ databaseID: db.id, optionID: o.id, name: o.name, trackerTitle: plainText(db.title) || "Tasks" });
  }
  const optionsPerName = new Map<string, number>();
  for (const o of opts) optionsPerName.set(norm(o.name), (optionsPerName.get(norm(o.name)) ?? 0) + 1);
  return opts.map((o) => {
    const linked = linkedTo.get(optKey(o.databaseID, o.optionID));
    if (linked?.length) {
      const c = linked.map((id) => ({ id, name: projects.find((p) => p.id === id)?.name ?? "" }));
      return { option: o, state: linked.length === 1 ? "linked" : "ambiguous", candidates: c };
    }
    const same = byName.get(norm(o.name)) ?? [];
    const candidates = same.map((p) => ({ id: p.id, name: p.name }));
    if (!same.length) return { option: o, state: "unmatched", candidates };
    const state: LinkProposalState = same.length === 1 && optionsPerName.get(norm(o.name)) === 1 ? "suggested" : "ambiguous";
    return { option: o, state, candidates };
  });
}

/** Eine Aufgabe in der Liste eines Agenten-Projekts. */
export interface ProjectTaskRow {
  id: string;
  title: string;
  phase: TaskPhase;
  /** Name der Status-Option („In progress“). */
  status?: string;
  dueMs?: number;
  /** Namen der Zuständigen. */
  assignees: string[];
}

export interface ProjectTasks {
  /** Verbundene Optionen mit Namen (die Liste rechts in Tasks → Projects). */
  linked: (TrackerOptionLink & { name: string })[];
  /** Genau eine noch freie Option gleichen Namens: dem Menschen zum Verbinden zeigen, nichts geschieht von selbst. */
  suggestion?: TrackerOptionLink & { name: string };
  /** Offenes zuerst (nach Fälligkeit, ohne Datum zuletzt), danach Abgeschlossenes. */
  tasks: ProjectTaskRow[];
  open: number;
  done: number;
}

const CLOSED: ReadonlySet<TaskPhase> = new Set<TaskPhase>(["done", "cancelled"]);

/**
 * Aufgaben eines Agenten-Projekts (Abnahme 22.12.2026, „Projekte mit Roadmap“): die Zeilen der Tracker, deren Auswahl
 * „Project“ ausdrücklich mit dem Projekt verbunden ist. Die Projektseite zeigte bisher nur Läufe und Aufträge, die
 * Aufgaben desselben Vorhabens standen unverbunden im Bereich Tasks. Liest nur.
 */
export function projectTasks(store: WorkspaceStore, projectID: string): ProjectTasks | undefined {
  const p = getRecord<ProjectData>(store, PROJECT_TYPE, projectID);
  if (!p) return undefined;
  const trackers = new Map(taskTrackers(store).map((db) => [db.id, db]));
  const linked: ProjectTasks["linked"] = [];
  for (const l of trackerLinks(p.data)) {
    const db = trackers.get(l.databaseID);
    const o = db && projectProperty(db)?.options?.find((x) => x.id === l.optionID);
    if (o) linked.push({ databaseID: l.databaseID, optionID: l.optionID, name: o.name });
  }
  const ix = new TaskIndex(store);
  const tasks: ProjectTaskRow[] = [];
  for (const l of linked) {
    for (const v of listTasks(store, { kinds: ["row"], databaseID: l.databaseID, projectOptionID: l.optionID, limit: 1000 }, ix).items) {
      tasks.push({
        id: v.ref.id, title: v.title || "Untitled", phase: v.phase, ...(v.status?.name ? { status: v.status.name } : {}),
        ...(v.dueMs !== undefined ? { dueMs: v.dueMs } : {}), assignees: v.assignees.map((a) => a.name),
      });
    }
  }
  const closed = (t: ProjectTaskRow) => CLOSED.has(t.phase);
  tasks.sort((a, b) => Number(closed(a)) - Number(closed(b)) || (a.dueMs ?? Infinity) - (b.dueMs ?? Infinity) || a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1));
  const s = proposeProjectLinks(store).find((x) => x.state === "suggested" && x.candidates[0]?.id === projectID);
  const done = tasks.filter(closed).length;
  return {
    linked, tasks, open: tasks.length - done, done,
    ...(s ? { suggestion: { databaseID: s.option.databaseID, optionID: s.option.optionID, name: s.option.name } } : {}),
  };
}

/**
 * Eine Tracker-Option ausdrücklich mit einem Agenten-Projekt verbinden (Bestätigung durch den Menschen). Additiv:
 * schreibt nur `trackerOptions` des einen Projekts. Idempotent; eine Option gehört höchstens zu einem Projekt.
 * `false`: nichts geändert (schon verbunden).
 */
export function linkProjectOption(store: WorkspaceStore, projectID: string, link: TrackerOptionLink): boolean {
  if (store.isReadOnly) throw new Error("This workspace is read-only.");
  const p = getRecord<ProjectData>(store, PROJECT_TYPE, projectID);
  if (!p) throw new Error("This project no longer exists.");
  const db = taskTrackers(store).find((d) => d.id === link.databaseID);
  if (!db || !projectProperty(db)?.options?.some((o) => o.id === link.optionID)) throw new Error("This project option no longer exists.");
  if (trackerLinks(p.data).some((l) => l.databaseID === link.databaseID && l.optionID === link.optionID)) return false;
  const other = (listRecordsOf(store, [PROJECT_TYPE])[PROJECT_TYPE] as Rec<ProjectData>[]).find((x) => x.id !== projectID && trackerLinks(x.data).some((l) => l.databaseID === link.databaseID && l.optionID === link.optionID));
  if (other) throw new Error(`This option already belongs to the project “${other.name}”.`);
  store.transact("Link project", (tx) => updateRecord<ProjectData>(tx, PROJECT_TYPE, projectID, (d) => {
    d.trackerOptions = [...trackerLinks(d), { databaseID: link.databaseID, optionID: link.optionID }];
  }), { undoable: true });
  return true;
}

/** Verbindung wieder lösen (Undo-fähig). `false`: war nicht verbunden. */
export function unlinkProjectOption(store: WorkspaceStore, projectID: string, link: TrackerOptionLink): boolean {
  if (store.isReadOnly) throw new Error("This workspace is read-only.");
  const p = getRecord<ProjectData>(store, PROJECT_TYPE, projectID);
  if (!p || !trackerLinks(p.data).some((l) => l.databaseID === link.databaseID && l.optionID === link.optionID)) return false;
  store.transact("Unlink project", (tx) => updateRecord<ProjectData>(tx, PROJECT_TYPE, projectID, (d) => {
    const rest = trackerLinks(d).filter((l) => !(l.databaseID === link.databaseID && l.optionID === link.optionID));
    if (rest.length) d.trackerOptions = rest;
    else delete d.trackerOptions;
  }), { undoable: true });
  return true;
}
