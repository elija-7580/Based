// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Projekt löschen heißt: in den Papierkorb (26.12.2026). Es gibt kein neues Feld: `trashedAt` am Record
// `agentProject` blendet das Projekt überall aus, auch in älteren Apps (`dataOf` in records.ts). Was mitgeht, trägt
// denselben Stempel und kommt damit beim Zurückholen genau wieder mit.
//
//   geht mit in den Papierkorb   Projektseite samt Unterseiten, offene Anfragen an den Hauptagenten, Plan-Entwürfe
//   bleibt                       Aufgaben in Tasks, beendete Läufe, Kontext-Seiten
//   hält an                      Läufe, die noch nicht fertig sind, und Routinen (nach dem Zurückholen weiter pausiert)
import { deleteForever, isTrashed, restorePages, type Block, type WorkspaceStore } from "@based/core";
import { projectTasks } from "../domain/projects.js";
import { PLAN_TYPE, type AgentPlanData } from "./graph.js";
import {
  dataOf, getRecord, isRunFinished, listRecords, PROJECT_TYPE, recOf, removeRecord, RUN_TYPE, SCHEDULE_TYPE, updateRecord,
  type ProjectData, type Rec, type RunData, type ScheduleData,
} from "./records.js";
import { TASK_TYPE, type TaskData } from "./task.js";

/** Was am Projekt hängt, gezählt für die Rückfrage. */
export interface ProjectContents {
  name: string;
  /** Aufgaben in Tasks, offene und erledigte. */
  tasks: number;
  /** Projektseite und ihre Unterseiten. */
  pages: number;
  /** Läufe, die noch nicht fertig sind. */
  runs: number;
  /** Eingeschaltete Routinen. */
  routines: number;
  /** Offene Anfragen an den Hauptagenten. */
  requests: number;
}

export interface TrashedProject {
  id: string;
  name: string;
  /** Swift-Sekunden wie überall im Store. */
  trashedAt: number;
  /** Projektseite, die mit dem Projekt in den Papierkorb ging. */
  pageID?: string;
}

const CLOSED: ReadonlySet<string> = new Set(["done", "filed", "undone", "failed"]);
const PAGE_TYPES: ReadonlySet<string> = new Set(["page", "databasePage"]);

const project = (store: WorkspaceStore, id: string): Rec<ProjectData> => {
  const p = getRecord<ProjectData>(store, PROJECT_TYPE, id);
  if (!p) throw new Error("This project no longer exists.");
  return p;
};

/** Offene Anfragen des Projekts. `except`: die Anfrage, die gerade selbst löscht. */
const openRequests = (store: WorkspaceStore, id: string, except?: string) =>
  listRecords<TaskData>(store, TASK_TYPE).filter((t) => t.id !== except && t.data.projectID === id && !CLOSED.has(t.data.state));

/** Läufe, die das Löschen anhält. Läufe des Hauptagenten folgen ihrer Anfrage, Chats bleiben. */
export function unfinishedRuns(store: WorkspaceStore, id: string): Rec<RunData>[] {
  return listRecords<RunData>(store, RUN_TYPE).filter((r) =>
    r.data.projectID === id && !isRunFinished(r.data.status) && r.data.kind !== "main" && r.data.kind !== "chat");
}

export const projectRoutines = (store: WorkspaceStore, id: string): Rec<ScheduleData>[] =>
  listRecords<ScheduleData>(store, SCHEDULE_TYPE).filter((s) => s.data.projectID === id && s.data.enabled);

export function projectContents(store: WorkspaceStore, id: string, except?: string): ProjectContents {
  const p = project(store, id);
  const pageID = p.data.pageID;
  const pages = pageID && store.blocks.has(pageID) && !isTrashed(store, pageID)
    ? 1 + store.descendants(pageID).filter((x) => PAGE_TYPES.has(store.blocks.get(x)?.type ?? "") && !isTrashed(store, x)).length : 0;
  return {
    name: p.name, tasks: projectTasks(store, id)?.tasks.length ?? 0, pages,
    runs: unfinishedRuns(store, id).length, routines: projectRoutines(store, id).length, requests: openRequests(store, id, except).length,
  };
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Was beim Löschen geschieht, ein Satz je Sache. Nur, was es an diesem Projekt gibt. */
export function trashLines(c: ProjectContents): string[] {
  const parts = [
    ...(c.pages ? ["its page"] : []), ...(c.pages > 1 ? [count(c.pages - 1, "subpage", "subpages")] : []),
    ...(c.requests ? [count(c.requests, "open request", "open requests")] : []),
  ];
  const goes = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  return [
    goes ? `It moves to the Trash with ${goes}. You can restore it from there.` : "It moves to the Trash. You can restore it from there.",
    c.tasks ? `${count(c.tasks, "task stays", "tasks stay")} in Tasks. Finished runs stay in Runs.` : "Finished runs stay in Runs.",
    ...(c.runs ? [`${count(c.runs, "unfinished run stops", "unfinished runs stop")} and won’t restart.`] : []),
    ...(c.routines ? [`${count(c.routines, "routine pauses and stays", "routines pause and stay")} paused after a restore.`] : []),
  ];
}

/** Projekt und alles, was mitgeht, unter einem Stempel. Läufe hält der Aufrufer vorher an (AgentStore). */
export function moveProjectToTrash(store: WorkspaceStore, id: string, except?: string): void {
  const p = project(store, id);
  const requests = openRequests(store, id, except);
  const drafts = listRecords<AgentPlanData>(store, PLAN_TYPE).filter((x) => x.data.projectID === id && x.data.status === "draft");
  store.transact("Move project to Trash", (tx) => {
    const at = store.now();
    const trash = (x: string) => tx.update(x, (b) => { b.trashedAt = at; });
    trash(id);
    if (p.data.pageID && store.blocks.has(p.data.pageID) && !isTrashed(store, p.data.pageID)) trash(p.data.pageID);
    for (const t of requests) {
      trash(t.id);
      if (t.data.runID && getRecord(store, RUN_TYPE, t.data.runID)) trash(t.data.runID);
    }
    for (const d of drafts) trash(d.id);
    for (const s of projectRoutines(store, id)) updateRecord<ScheduleData>(tx, SCHEDULE_TYPE, s.id, (d) => { d.enabled = false; });
  });
}

const trashedData = <T>(b: Block | undefined, type: string): T | undefined => {
  if (b?.trashedAt === undefined) return undefined;
  const { trashedAt: _at, ...rest } = b;
  return dataOf<T>(rest as Block, type);
};

export function trashedProjects(store: WorkspaceStore): TrashedProject[] {
  const out: TrashedProject[] = [];
  for (const id of store.rootIDs(PROJECT_TYPE)) {
    const b = store.blocks.get(id);
    const d = trashedData<ProjectData>(b, PROJECT_TYPE);
    if (!b || !d || b.trashedAt === undefined) continue;
    const page = d.pageID ? store.blocks.get(d.pageID) : undefined;
    out.push({ id, name: recOf(b, d).name, trashedAt: b.trashedAt, ...(page && page.trashedAt === b.trashedAt ? { pageID: page.id } : {}) });
  }
  return out.sort((a, b) => b.trashedAt - a.trashedAt || (a.id < b.id ? -1 : 1));
}

/** Records, die mit diesem Projekt in den Papierkorb gingen (gleicher Stempel). */
function wentAlong(store: WorkspaceStore, p: TrashedProject): string[] {
  return [TASK_TYPE, RUN_TYPE, PLAN_TYPE].flatMap((type) => [...store.rootIDs(type)].filter((x) => {
    const b = store.blocks.get(x);
    return b?.trashedAt === p.trashedAt && trashedData<{ projectID?: string }>(b, type)?.projectID === p.id;
  }));
}

const inTrash = (store: WorkspaceStore, id: string): TrashedProject => {
  const p = trashedProjects(store).find((x) => x.id === id);
  if (!p) throw new Error("This project isn’t in the Trash.");
  return p;
};

export function restoreTrashedProject(store: WorkspaceStore, id: string): TrashedProject {
  const p = inTrash(store, id);
  store.atomic("Restore project", () => {
    if (p.pageID) restorePages(store, [p.pageID]);
    store.transact("Restore project", (tx) => {
      for (const x of [id, ...wentAlong(store, p)]) tx.update(x, (b) => { delete b.trashedAt; });
    });
  });
  return p;
}

export function deleteTrashedProject(store: WorkspaceStore, id: string): void {
  const p = inTrash(store, id);
  store.atomic("Delete forever", () => {
    if (p.pageID) deleteForever(store, [p.pageID]);
    store.transact("Delete forever", (tx) => { for (const x of [...wentAlong(store, p), id]) removeRecord(tx, x); });
  });
}
