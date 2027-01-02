// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Aufgabe anlegen, ein Weg für alle (Abnahme 22.12.2026, C1: „jeder Weg ergibt dasselbe Objekt“). Vorher legte
// der Hauptagent für „create_task“ ein Kästchen in der Inbox-Seite an; in Tasks, im Board, im Gantt und unter „Due“
// auf Home stand davon nichts. Jetzt entsteht überall eine Zeile im Tracker des Bereichs „Tasks“ (feste Kennung):
// Home (Hauptagent), „Assign task“, „Create linked task…“ und die Aufgabe aus einem Gespräch. Felder: Titel, Status
// „Not started“ (setzt `addRow`), Fälligkeit als Kalendertag, Projekt als Option „Project“ (mit dem Agenten-Projekt
// verbunden, projects.ts), der Rest des Textes als Absätze in der Aufgabe. Gibt es keine Option, die sicher zum Projekt
// gehört, und lässt sich keine eigene anlegen, entsteht auch keine Aufgabe.
//
// Datenformat: keine neue Form. Zeile, Datumswert (mit `day`, BSD-578) und Auswahl-Option gab es schon. Eine neu
// angelegte Option „Project“ hat seit 2. 1. 2027 eine Kennung aus Datenbank und Projekt; bestehende behalten ihre.
import {
  addOption, addRow, containingPage, databaseOfRow, derivedID, ensureWorkspaceTasks, isTrashed, makeBlock, makeRecordID, plainText, pv, setValue, sortKeys, valueCase, values,
  type Database, type PropertySchema, type WorkspaceStore,
} from "@based/core";
import { linkObjects } from "../domain/links.js";
import { doneValue, dueRule } from "../home/due.js";
import { chooseProjectOption, linkProjectOption, projectProperty, type ProjectOptionChoice } from "../domain/projects.js";
import { githubIssueRowID } from "./githubIssueRowID.js";
import { getRecord, PROJECT_TYPE, type ProjectData, type Rec } from "./records.js";

export interface NewTaskInput {
  title: string;
  /** Vorher vergebene Kennung der Zeile (wiederholbare Schreiber). Gibt es sie schon, kommt sie unverändert zurück. */
  id?: string;
  /** Fälligkeit als Kalendertag „YYYY-MM-DD“. */
  due?: string;
  priority?: string;
  /** Uhrzeit der Fälligkeit „HH:MM“ (Ortszeit); gilt nur zusammen mit `due`. */
  dueTime?: string;
  /** Agenten-Projekt: die Aufgabe bekommt dessen Option „Project“. */
  projectID?: string;
  /** Text unter dem Titel, ein Absatz je Zeile. */
  notes?: string;
}

export type NewTaskResult =
  | { ok: true; rowID: string; databaseID: string; created: boolean }
  | { ok: false; reason: "empty" | "no-tracker" | "read-only" | "unknown-project" | "project-option"; message: string };

/** Tracker des Bereichs „Tasks“, in den geschrieben werden kann (nicht im Papierkorb, nicht gesperrt). */
export function writableTracker(store: WorkspaceStore): { databaseID: string; blockID: string } | { message: string } {
  const tracker = ensureWorkspaceTasks(store);
  if (!tracker) return { message: "The Tasks area isn't set up on this device yet." };
  if (isTrashed(store, tracker.blockID) || store.databases.get(tracker.databaseID)?.locked) return { message: "Restore or unlock the Tasks database first." };
  return tracker;
}

/**
 * Neue Aufgabe im Tracker des Bereichs. Ein Undo-Schritt (`atomic`); innerhalb einer laufenden `atomic`-Transaktion
 * geht sie in dieser auf. Den Tracker legt der Aufrufer besser vorher an (`writableTracker`), wenn das Anlegen nicht
 * Teil seines Undo-Schritts sein soll.
 */
export function createTask(store: WorkspaceStore, input: NewTaskInput): NewTaskResult {
  const title = input.title.trim();
  if (!title) return { ok: false, reason: "empty", message: "Say what should be done." };
  if (store.isReadOnly) return { ok: false, reason: "read-only", message: "This workspace is read-only." };
  const tracker = writableTracker(store);
  if ("message" in tracker) return { ok: false, reason: "no-tracker", message: tracker.message };
  const db = store.databases.get(tracker.databaseID)!;
  if (input.id !== undefined && store.blocks.get(input.id)?.parent === "d:" + db.id) return { ok: true, rowID: input.id, databaseID: db.id, created: false };
  const project = input.projectID ? getRecord<ProjectData>(store, PROJECT_TYPE, input.projectID) : undefined;
  if (input.projectID && !project) return { ok: false, reason: "unknown-project", message: "This project no longer exists." };
  const due = input.due ? values.parseDate(input.due.slice(0, 10) + (input.dueTime ? "T" + input.dueTime : "")) : undefined;
  const dueProperty = due ? dueRule(db)?.date : undefined;
  const priority = input.priority ? db.properties.find(p => p.type === "select" && /^(priority|priorität)$/i.test(p.name.trim())) : undefined;
  const option = priority?.options?.find(o => o.name === input.priority);
  if (input.priority && !option) return { ok: false, reason: "no-tracker", message: "Choose an available priority or leave it blank." };
  if (input.due && !dueProperty) return { ok: false, reason: "no-tracker", message: "Check the due date and the Tasks date field." };
  const projectOption = project ? chooseProjectOption(store, db, project) : undefined;
  if (projectOption && "message" in projectOption) return { ok: false, reason: "project-option", message: projectOption.message };
  const rowID = store.atomic("New task", () => {
    const id = addRow(store, db.id, {
      title, ...(input.id !== undefined ? { id: input.id } : {}),
      values: {
        ...(due && dueProperty ? { [dueProperty.id]: pv("date", { ...due, includeTime: !!input.dueTime }) } : {}),
        ...(priority && option ? { [priority.id]: pv("select", option.id) } : {}),
      },
    });
    if (!id) return undefined;
    const lines = (input.notes ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length) {
      const keys = sortKeys(store, "b:" + id, { kind: "end" }, lines.length);
      store.transact("Task notes", (tx) => lines.forEach((text, i) => tx.put({ kind: "block", data: makeBlock({ id: makeRecordID(), type: "text", parent: "b:" + id, sk: keys[i]!, text }, store.now()) })));
    }
    if (project) setProjectOption(store, db, id, project, projectOption);
    return id;
  });
  if (!rowID) return { ok: false, reason: "no-tracker", message: "The Tasks area isn't set up on this device yet." };
  return { ok: true, rowID, databaseID: db.id, created: true };
}

/** Kennung, unter der `setProjectOption` die Option eines Projekts in einem Tracker neu anlegt. */
export const projectOptionID = (databaseID: string, projectID: string): string => derivedID("tasks-project-option-v1", databaseID, projectID);

/** Neue Option „Project“ mit diesem Namen. Bricht ab, wenn es den Namen doch schon gibt: die Option gehört nicht sicher dazu. */
function addProjectOption(store: WorkspaceStore, db: Database, property: PropertySchema, projectID: string, name: string): string {
  const before = new Set(property.options?.map((o) => o.id));
  const optionID = addOption(store, db.id, property.id, name, undefined, undefined, projectOptionID(db.id, projectID));
  if (!optionID || before.has(optionID)) throw new Error(`Couldn’t add “${name}” to the Project field. Choose a different project name and try again.`);
  return optionID;
}

/**
 * Option „Project“ der Aufgabe auf das Agenten-Projekt setzen, so wie `chooseProjectOption` entschieden hat. Weil hier
 * ohnehin geschrieben wird, entsteht dabei auch die ausdrückliche Verbindung (danach hält sie ein Umbenennen aus).
 * Lässt sie sich nicht anlegen, bricht der ganze Vorgang ab; eine Option ohne Verbindung bleibt nie stehen.
 * Eine neue Option bekommt eine abgeleitete Kennung: Legen zwei Geräte ohne Verbindung dieselbe an (derselbe Deal
 * wird übergeben), führt der Abgleich sie zu einer zusammen, auch wenn das Projekt auf beiden anders heißt.
 *
 * Ohne `choice` ist die Datenbank kein Tracker (persönliche Freigabe für einen Agenten, taskRows.ts): Ihre Optionen
 * gehören keinem Projekt, der Name steht dort wie bisher nur als Beschriftung.
 */
export function setProjectOption(store: WorkspaceStore, db: Database, rowID: string, project: Rec<ProjectData>, choice: Exclude<ProjectOptionChoice, { message: string }> | undefined): void {
  const property = projectProperty(db);
  if (!property) return;
  if (!choice) {
    const label = addOption(store, db.id, property.id, project.name.trim() || "Project", undefined, undefined, projectOptionID(db.id, project.id));
    if (label) setValue(store, rowID, property.id, pv("select", label));
    return;
  }
  const optionID = "optionID" in choice ? choice.optionID : addProjectOption(store, db, property, project.id, choice.name);
  linkProjectOption(store, project.id, { databaseID: db.id, optionID });
  setValue(store, rowID, property.id, pv("select", optionID));
}

/** Kästchen in einer Seite abhaken (Home, „e“). Ein gewöhnlicher, rückgängig machbarer Edit; `false`: nichts zu tun. */
export function checkTodo(store: WorkspaceStore, blockID: string): boolean {
  const b = store.blocks.get(blockID);
  if (!b || b.type !== "todo" || b.props?.checked === true || store.isReadOnly) return false;
  store.transact("Check to-do", (tx) => tx.update(blockID, (x) => { x.props = { ...x.props, checked: true }; }));
  return true;
}

/**
 * BSD-686: ein offenes Kästchen aus einer Seite wird eine Aufgabe im Tracker (derselbe Weg wie überall), verbunden
 * mit der Seite, aus der es stammt; das Kästchen ist danach abgehakt, damit dieselbe Sache nicht zweimal offen ist.
 * Ein Undo-Schritt.
 */
export function todoToTask(store: WorkspaceStore, blockID: string): NewTaskResult {
  const b = store.blocks.get(blockID);
  const title = b?.type === "todo" ? plainText(b.text).trim() : "";
  if (!b || !title) return { ok: false, reason: "empty", message: "This to-do no longer exists." };
  const tracker = writableTracker(store);
  if ("message" in tracker) return { ok: false, reason: "no-tracker", message: tracker.message };
  const pageID = containingPage(store, blockID);
  let out: NewTaskResult = { ok: false, reason: "read-only", message: "This workspace is read-only." };
  store.atomic("To-do to task", () => {
    out = createTask(store, { title });
    if (!out.ok) return;
    if (pageID && pageID !== out.rowID) linkObjects(store, pageID, out.rowID);
    checkTodo(store, blockID);
  });
  return out;
}

// MARK: GitHub-Issues als Aufgaben (BSD-678)

export { githubIssueRowID };

export interface IssueMirror {
  projectID: string;
  repo: string;
  number: number;
  title: string;
  state: "open" | "closed";
  /** Stand, den Based zuletzt von GitHub kannte (für „hat sich der Titel dort geändert?“ und Wiederöffnen). */
  previous?: { title: string; state: "open" | "closed" } | undefined;
}

const issueRowTitle = (number: number, title: string) => `#${number} ${title}`;

/**
 * BSD-678 (Elija: „GitHub issues … should be integrated as well like in Multica“): ein Issue steht als Zeile im
 * Aufgaben-Tracker – in Board, Gantt und unter dem Projekt –, nicht nur als Anfrage an den Hauptagenten. Richtung
 * GitHub → Based: neu (nur offene), Titel und geschlossen/wieder geöffnet. Was der Mensch an der Aufgabe selbst
 * geändert hat, bleibt: ein eigener Titel wird nicht überschrieben, eine gelöschte Aufgabe kommt nicht wieder, und
 * „Canceled“ wird beim Wiederöffnen nicht angefasst. Zurück nach GitHub schreibt diese Funktion nichts.
 *
 * Datenformat: gewöhnliche Tracker-Zeile mit abgeleiteter Kennung; kein neues Feld.
 */
export function mirrorIssueTask(store: WorkspaceStore, i: IssueMirror): string | undefined {
  if (store.isReadOnly) return undefined;
  const id = githubIssueRowID(i.projectID, i.repo, i.number);
  const row = store.blocks.get(id);
  if (!row) {
    if (store.persistence?.tombstone(`block:${id}`) || i.state === "closed") return undefined;
    const made = createTask(store, { id, title: issueRowTitle(i.number, i.title), projectID: i.projectID, notes: `https://github.com/${i.repo}/issues/${i.number}` });
    return made.ok ? made.rowID : undefined;
  }
  const db = databaseOfRow(store, id);
  if (!db || isTrashed(store, id)) return undefined;
  if (i.previous && i.previous.title !== i.title && plainText(row.text) === issueRowTitle(i.number, i.previous.title)) store.setText(id, issueRowTitle(i.number, i.title));
  const done = doneValue(db);
  const rule = dueRule(db);
  if (done && rule) {
    const isDone = rule.isDone(store.blocks.get(id)!);
    if (i.state === "closed" && !isDone) setValue(store, id, done.propertyID, pv(done.kind, done.value));
    else if (i.state === "open" && i.previous?.state === "closed" && done.kind === "status" && valueCase(row.values?.[done.propertyID])?.[1] === done.value) {
      const first = db.properties.find((p) => p.id === done.propertyID)?.options?.[0]?.id;
      if (first) setValue(store, id, done.propertyID, pv("status", first));
    }
  }
  return id;
}
