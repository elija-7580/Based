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
//
// 22.12.2026 (Elija: „zu einer Sache machen“, Bedingung: beim Lesen zusammenführen, nichts umschreiben): ein Projekt
// ist beides zugleich. `resolveProjectLinks` liest die ausdrücklichen Verbindungen und dazu die Option, deren Name
// eindeutig der des Projekts ist (genau ein Agenten-Projekt und genau eine Option mit diesem normalisierten Namen, die
// Option gehört keinem anderen ausdrücklich). Alle Leser hier gehen darüber. Gespeichert wird dadurch nichts; die
// ausdrückliche Verbindung entsteht weiter nur dort, wo ohnehin geschrieben wird (taskCreate.ts) oder der Mensch bei
// mehreren Kandidaten wählt (`linkProjectOption`). Ein mehrdeutiger Name wird nie zusammengeführt. Welche Option eine
// neue Aufgabe bekommt, entscheidet `chooseProjectOption`: nie eine, die einem anderen Projekt gehören könnte.
import { plainText, localDay, rowsOf, valueCase, type Database, type PropertySchema, type WorkspaceStore } from "@based/core";
import { getRecord, listRecordsOf, PROJECT_TYPE, RUN_TYPE, SCHEDULE_TYPE, toMs, trashedData, updateRecord, type ProjectData, type Rec, type RunData, type ScheduleData } from "../agents/records.js";
import { TASK_TYPE, type TaskData } from "../agents/task.js";
import { PLAN_TYPE, type AgentPlanData } from "../agents/graph.js";
import { dueRule } from "../home/due.js";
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

/** Feld „Project“ eines Trackers. */
export const projectProperty = (db: Database): PropertySchema | undefined => db.properties.find((p) => p.type === "select" && /^(project|projekt)$/i.test(p.name.trim()));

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

  const resolved = resolveProjectLinks(store, projects);
  const agentViews: ProjectView[] = projects.map((p) => {
    const links = resolved.optionsOf(p.id).filter((l) => byOption.has(optKey(l.databaseID, l.optionID)));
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
      linked: links.map((l) => ({ kind: "option" as const, databaseID: l.databaseID, optionID: l.optionID })), counts,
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
export function proposeProjectLinks(store: WorkspaceStore, projects = listRecordsOf(store, [PROJECT_TYPE])[PROJECT_TYPE] as Rec<ProjectData>[]): LinkProposal[] {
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

/** Eine Option, die zu einem Agenten-Projekt gehört: ausdrücklich (im Record) oder über den eindeutigen Namen (nur gelesen). */
export interface ResolvedOption extends TrackerOptionLink {
  name: string;
  trackerTitle: string;
  via: "explicit" | "name";
}

export interface ProjectLinks {
  /** Optionen eines Agenten-Projekts: ausdrückliche zuerst, dann die über den Namen. */
  optionsOf(projectID: string): ResolvedOption[];
  /** Das Agenten-Projekt einer Option; `undefined`: keins oder nicht eindeutig. */
  projectOf(databaseID: string, optionID: string): string | undefined;
  /** Freie Optionen gleichen Namens, die wegen Mehrdeutigkeit nicht zusammengeführt sind (der Mensch wählt). */
  candidatesOf(projectID: string): Omit<ResolvedOption, "via">[];
  /** Alle eindeutigen Zuordnungen Option → Projekt. */
  all(): (ResolvedOption & { projectID: string })[];
}

/**
 * Ein Projekt, beim Lesen zusammengeführt. Regel: ausdrückliche Verbindungen (`trackerOptions`) ∪ die Option, die
 * `proposeProjectLinks` „suggested“ nennt. Die ausdrückliche Verbindung ist die stärkere Aussage: eine Option, die
 * ausdrücklich zu einem Projekt gehört, wird keinem anderen über den Namen zugeschlagen, auch nach Umbenennen nicht.
 * Liest nur.
 */
export function resolveProjectLinks(store: WorkspaceStore, projects = listRecordsOf(store, [PROJECT_TYPE])[PROJECT_TYPE] as Rec<ProjectData>[]): ProjectLinks {
  const byProject = new Map<string, ResolvedOption[]>();
  const candidates = new Map<string, Omit<ResolvedOption, "via">[]>();
  const byOption = new Map<string, string>();
  const add = <T>(m: Map<string, T[]>, k: string, v: T) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
  const named: [string, ResolvedOption][] = [];
  for (const x of proposeProjectLinks(store, projects)) {
    const o = x.option;
    const explicit = projects.filter((p) => trackerLinks(p.data).some((l) => l.databaseID === o.databaseID && l.optionID === o.optionID));
    if (explicit.length) {
      for (const p of explicit) add(byProject, p.id, { ...o, via: "explicit" });
      if (explicit.length === 1) byOption.set(optKey(o.databaseID, o.optionID), explicit[0]!.id);
    } else if (x.state === "suggested") {
      named.push([x.candidates[0]!.id, { ...o, via: "name" }]);
      byOption.set(optKey(o.databaseID, o.optionID), x.candidates[0]!.id);
    } else if (x.state === "ambiguous") {
      for (const c of x.candidates) add(candidates, c.id, o);
    }
  }
  for (const [id, o] of named) add(byProject, id, o);
  return {
    optionsOf: (id) => byProject.get(id) ?? [],
    projectOf: (databaseID, optionID) => byOption.get(optKey(databaseID, optionID)),
    candidatesOf: (id) => candidates.get(id) ?? [],
    all: () => [...byProject].flatMap(([projectID, l]) => l.filter((o) => byOption.get(optKey(o.databaseID, o.optionID)) === projectID).map((o) => ({ ...o, projectID }))),
  };
}

/** Rückrichtung: zu welchem Agenten-Projekt gehört diese Tracker-Option? `undefined`: zu keinem (oder nicht eindeutig). */
export function projectOfOption(store: WorkspaceStore, link: TrackerOptionLink): { id: string; name: string } | undefined {
  const projects = listRecordsOf(store, [PROJECT_TYPE])[PROJECT_TYPE] as Rec<ProjectData>[];
  const id = resolveProjectLinks(store, projects).projectOf(link.databaseID, link.optionID);
  const p = id ? projects.find((x) => x.id === id) : undefined;
  return p ? { id: p.id, name: p.name } : undefined;
}

/** Eine Aufgabe in der Liste eines Agenten-Projekts. */
export interface ProjectTaskRow {
  id: string;
  title: string;
  phase: TaskPhase;
  /** Name der Status-Option („In progress“). */
  status?: string;
  dueMs?: number;
  /**
   * Kalendertag der Fälligkeit „YYYY-MM-DD“ (bei einem Zeitraum sein Ende): der im Wert gespeicherte Tag (BSD-578);
   * nur bei älteren Werten ohne `day` aus dem Zeitpunkt in der Zeitzone des lesenden Geräts.
   */
  dueDay?: string;
  /** Beginn und Ende (Unix-ms), wenn die Fälligkeit ein Zeitraum ist. */
  startMs?: number;
  endMs?: number;
  /** Namen der Zuständigen. */
  assignees: string[];
  updatedAtMs: number;
  /** Läufe für diese Aufgabe (`taskRowID`), neueste zuerst. */
  runIDs: string[];
}

export interface ProjectTasks {
  /** Optionen des Projekts mit Namen: ausdrücklich verbundene und die über den eindeutigen Namen (`resolveProjectLinks`). */
  linked: ResolvedOption[];
  /** Nur bei Mehrdeutigkeit (mehrere Optionen oder Projekte gleichen Namens): der Mensch wählt, was dazugehört. */
  candidates: Omit<ResolvedOption, "via">[];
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
export function projectTasks(store: WorkspaceStore, projectID: string, shared?: { links: ProjectLinks; ix: TaskIndex }): ProjectTasks | undefined {
  const p = getRecord<ProjectData>(store, PROJECT_TYPE, projectID);
  if (!p) return undefined;
  const links = shared?.links ?? resolveProjectLinks(store);
  const linked = links.optionsOf(projectID);
  const trackers = new Map(taskTrackers(store).map((db) => [db.id, db]));
  const ix = shared?.ix ?? new TaskIndex(store);
  const tasks: ProjectTaskRow[] = [];
  const seen = new Set<string>();
  for (const l of linked) {
    const db = trackers.get(l.databaseID);
    const date = db ? dueRule(db)?.date : undefined;
    for (const v of listTasks(store, { kinds: ["row"], databaseID: l.databaseID, projectOptionID: l.optionID, limit: 1000 }, ix).items) {
      if (seen.has(v.ref.id)) continue;
      seen.add(v.ref.id);
      const d = date ? (store.blocks.get(v.ref.id)?.values?.[date.id] as { date?: { _0?: DateLike } } | undefined)?.date?._0 : undefined;
      const dueDay = d ? dueDayOf(d) : undefined;
      tasks.push({
        id: v.ref.id, title: v.title || "Untitled", phase: v.phase, ...(v.status?.name ? { status: v.status.name } : {}),
        ...(v.dueMs !== undefined ? { dueMs: v.dueMs } : {}), ...(dueDay ? { dueDay } : {}),
        ...(d && typeof d.end === "number" ? { startMs: toMs(d.start), endMs: toMs(d.end) } : {}),
        assignees: v.assignees.map((a) => a.name), updatedAtMs: v.updatedAtMs, runIDs: v.executions.map((e) => e.runID),
      });
    }
  }
  const closed = (t: ProjectTaskRow) => CLOSED.has(t.phase);
  tasks.sort((a, b) => Number(closed(a)) - Number(closed(b)) || (a.dueMs ?? Infinity) - (b.dueMs ?? Infinity) || a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1));
  const done = tasks.filter(closed).length;
  return { linked, candidates: links.candidatesOf(projectID), tasks, open: tasks.length - done, done };
}

/** Aufgaben eines Projekts für den Projektbaum auf Home: Offenes als Schritte, Abgeschlossenes nur gezählt. */
export interface ProjectWork {
  open: ProjectTaskRow[];
  /** Kennungen der abgeschlossenen Aufgaben (zählen im Fortschritt; ein Lauf dazu zählt nicht doppelt). */
  doneIDs: string[];
}

/** Je Agenten-Projekt mit Aufgaben: was davon offen ist und was erledigt. Ein Durchgang, liest nur. */
export function projectsWork(store: WorkspaceStore): Record<string, ProjectWork> {
  const projects = listRecordsOf(store, [PROJECT_TYPE])[PROJECT_TYPE] as Rec<ProjectData>[];
  const links = resolveProjectLinks(store, projects);
  const out: Record<string, ProjectWork> = {};
  let ix: TaskIndex | undefined;
  for (const p of projects) {
    if (!links.optionsOf(p.id).length) continue;
    const t = projectTasks(store, p.id, { links, ix: (ix ??= new TaskIndex(store)) });
    if (!t?.tasks.length) continue;
    out[p.id] = { open: t.tasks.filter((x) => !CLOSED.has(x.phase)), doneIDs: t.tasks.filter((x) => CLOSED.has(x.phase)).map((x) => x.id) };
  }
  return out;
}

interface DateLike { start: number; end?: number; includeTime?: boolean; day?: string; endDay?: string }
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Kalendertag der Fälligkeit: der gespeicherte Tag; ältere Werte ohne `day` über die Zeitzone des Geräts. */
function dueDayOf(d: DateLike): string | undefined {
  const stored = d.end !== undefined ? d.endDay : d.day;
  if (typeof stored === "string" && DAY_RE.test(stored)) return stored;
  const at = d.end ?? d.start;
  return typeof at === "number" && Number.isFinite(at) ? localDay(at) : undefined;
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

/** So viele Optionen „Website“, „Website 2“ … legt Based in einem Feld an; danach wählt der Mensch einen anderen Namen. */
const MAX_SAME_NAME = 99;

/** Option „Project“ für eine Aufgabe: eine vorhandene, eine neue mit diesem Namen oder eine Rückfrage statt des Schreibens. */
export type ProjectOptionChoice = { optionID: string } | { name: string } | { message: string };

/** Optionen, die ein Projekt im Papierkorb ausdrücklich trägt. Es kommt beim Zurückholen mit ihnen wieder. */
function trashedOptionKeys(store: WorkspaceStore): ReadonlySet<string> {
  return new Set([...store.rootIDs(PROJECT_TYPE)].flatMap((id) => {
    const d = trashedData<ProjectData>(store.blocks.get(id), PROJECT_TYPE);
    return d ? trackerLinks(d).map((l) => optKey(l.databaseID, l.optionID)) : [];
  }));
}

/** Freier Name für eine eigene Option: der des Projekts, sonst mit Nummer. Namen anderer Projekte bleiben diesen. */
function freeOptionName(property: PropertySchema, name: string, others: readonly string[]): string | undefined {
  const taken = new Set((property.options ?? []).map((o) => norm(o.name)));
  if (!taken.has(norm(name))) return name;
  const reserved = new Set([...taken, ...others.map(norm)]);
  for (let n = 2; n <= MAX_SAME_NAME; n++) if (!reserved.has(norm(`${name} ${n}`))) return `${name} ${n}`;
  return undefined;
}

/**
 * Welche Option „Project“ eine Aufgabe dieses Projekts in diesem Tracker bekommt. Liest nur. Der Reihe nach:
 *
 *   1. die Option, die ausdrücklich nur zu diesem Projekt gehört, sonst die über den eindeutigen Namen;
 *   2. die einzige freie Option seines Namens, wenn kein zweites Projekt so heißt;
 *   3. eine eigene neue, mit Nummer, wenn der Name im Feld schon vergeben ist („Website 2“).
 *
 * Eine Option, die einem anderen Projekt gehört (auch einem im Papierkorb), mehreren oder mehrdeutig heißt, wird nie
 * genommen und nie umbenannt: `projectTasks` würde die Aufgabe sonst dem falschen Projekt zeigen. `undefined`: die
 * Datenbank ist kein Tracker oder hat kein Feld „Project“.
 */
export function chooseProjectOption(store: WorkspaceStore, db: Database, project: Rec<ProjectData>): ProjectOptionChoice | undefined {
  const property = projectProperty(db);
  if (!property || !taskTrackers(store).some((t) => t.id === db.id)) return undefined;
  const projects = listRecordsOf(store, [PROJECT_TYPE])[PROJECT_TYPE] as Rec<ProjectData>[];
  const links = resolveProjectLinks(store, projects);
  const trashed = trashedOptionKeys(store);
  const free = (l: TrackerOptionLink) => !trashed.has(optKey(l.databaseID, l.optionID));
  const own = links.optionsOf(project.id).find((l) => l.databaseID === db.id && links.projectOf(db.id, l.optionID) === project.id && (l.via === "explicit" || free(l)));
  if (own) return { optionID: own.optionID };

  const others = projects.filter((p) => p.id !== project.id).map((p) => p.name);
  const [candidate, ...more] = links.candidatesOf(project.id);
  const unambiguous = !more.length && !others.some((name) => norm(name) === norm(project.name));
  if (candidate && unambiguous && candidate.databaseID === db.id && free(candidate)) return { optionID: candidate.optionID };

  const base = project.name.trim() || "Project";
  const name = freeOptionName(property, base, others);
  return name ? { name } : { message: `Tasks already has too many projects called “${base}”. Choose a different project name and try again.` };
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
