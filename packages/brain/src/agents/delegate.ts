// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Assign task“ legt immer eine Aufgabe an (Elijá, Entscheidung 13.12.2026; Codex-Review F16/F23). Vorher wurde aus
// dem Dialog in Agents nur ein einzelner Lauf, der in Tasks nirgends stand, und das Projekt reiste als Name im Text.
// Jetzt: entweder eine bestehende Aufgabe wählen oder eine neue im Tracker des Bereichs „Tasks“ anlegen; der Agent
// oder Squad kommt in ihr Feld „Assignee“, der Lauf entsteht über denselben Befehl wie beim Feld (`assignTask`,
// Quelle „field“) und trägt `taskRowID` und die Projekt-Kennung. Das Ergebnis landet wie immer in der Aufgabe
// (TaskRowAgents), die Aufgabe geht auf „In progress“.
//
// Projekt: Die Aufgabe bekommt die Option „Project“ des Trackers, die zum Agenten-Projekt gehört. Gibt es keine, wird
// die eindeutige freie Option seines Namens genommen oder eine eigene angelegt und ausdrücklich verbunden
// (`trackerOptions`, projects.ts). Geht beides nicht, wird die Zuweisung abgelehnt.
// Datenformat: keine neue Form – Zeile, Personen-Wert, Auswahl-Option und Lauf gab es schon.
import { EMPTY, fixed, joined, said } from "./brief.js";
import { agentPerson, hasPageTitle, isTrashed, objectLink, personRef, pv, setValue, squadPerson, valueCase, type Database, type PropertyValue, type WorkspaceStore } from "@based/core";
import { linkObjects } from "../domain/links.js";
import { chooseProjectOption } from "../domain/projects.js";
import { objectRefOf } from "../domain/relations.js";
import { AssignLookup, assignTask, type AssignTaskRejection } from "./taskAssignment.js";
import { rowAgents, statusGroup, statusProperty, TASK_ROW_TEXT_MAX, taskRowBrief, taskRowDatabase } from "./taskRows.js";
import { getRecord, isAgentDeviceID, PROJECT_TYPE, type ProjectData, type Rec, type RunData } from "./records.js";
import type { AgentStore, Assignee, AssignOptions } from "./store.js";
import { createTask, setProjectOption } from "./taskCreate.js";

export interface DelegateInput {
  selection?: AssignOptions["selection"];
  deviceID?: string;
  to: Assignee;
  /** Neue Aufgabe: erste Zeile = Titel, der Rest steht in der Aufgabe. Bestehende Aufgabe: zusätzliche Anweisung (optional). */
  text: string;
  /** Bestehende Aufgabe (Zeile eines Aufgaben-Trackers). */
  rowID?: string;
  projectID?: string;
  source?: { type: "page" | "person"; id: string };
}

export type DelegateResult =
  /** `back`: was diese Zuweisung an der Zeile geändert hat, für `undoAssign`. */
  | { status: "assigned" | "duplicate"; rowID: string; run: Rec<RunData>; back?: AssignBack }
  | { status: "rejected"; reason: AssignTaskRejection | "empty" | "no-tracker" | "unknown-project" | "project-option" | "project-conflict" | "invalid-source"; message: string };

/** Was eine Zuweisung an der Aufgabe geändert hat: der ergänzte Zuständige und der weitergestellte Status. */
export interface AssignBack {
  person?: string;
  status?: { propertyID: string; from: PropertyValue | null; to: string };
}

const TITLE_MAX = 120;

/** Titel und Rest aus freiem Text: erste nicht leere Zeile (gekürzt), alles danach als Notiz. */
export function splitTaskText(text: string): { title: string; body: string } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const first = lines.findIndex((l) => l.trim());
  if (first < 0) return { title: "", body: "" };
  const head = lines[first]!.trim();
  const title = head.length > TITLE_MAX ? head.slice(0, TITLE_MAX - 1).trimEnd() + "…" : head;
  const rest = [...(head.length > TITLE_MAX ? [head] : []), ...lines.slice(first + 1)].join("\n").trim();
  return { title, body: rest };
}

export function delegateTask(store: WorkspaceStore, agents: AgentStore, input: DelegateInput): DelegateResult {
  const { source } = input;
  if (input.deviceID !== undefined && !isAgentDeviceID(input.deviceID)) return { status: "rejected", reason: "invalid-device", message: "Choose a valid agent device ID." };
  const invalid: DelegateResult = { status: "rejected", reason: "invalid-source", message: "Choose an existing page or person." };
  if (source && ((source.type !== "page" && source.type !== "person") || !source.id
    || objectRefOf(store, source.id)?.type !== source.type || isTrashed(store, source.id)
    || (source.type === "page" && !hasPageTitle(store.blocks.get(source.id))))) return invalid;
  if (store.isReadOnly) return { status: "rejected", reason: "read-only", message: "This workspace is read-only." };
  // Roll back the row, project and assignee as well as the links if the assignment is refused.
  const rollback = new Error("Rejected delegation");
  let rejected: DelegateResult = invalid;
  try {
    return store.atomic("Delegate task", () => {
      const result = assign(store, agents, input);
      if (result.status === "rejected") {
        rejected = result;
        throw rollback;
      }
      if (source) for (const id of [result.rowID, result.run.id]) {
        if ("error" in linkObjects(store, source.id, id)) throw rollback;
      }
      return result;
    });
  } catch (e) {
    if (e === rollback) return rejected;
    throw e;
  }
}

function assign(store: WorkspaceStore, agents: AgentStore, input: DelegateInput): DelegateResult {
  if (store.isReadOnly) return { status: "rejected", reason: "read-only", message: "This workspace is read-only." };
  const project = input.projectID ? getRecord<ProjectData>(store, PROJECT_TYPE, input.projectID) : undefined;
  if (input.projectID && !project) return { status: "rejected", reason: "unknown-project", message: "This project no longer exists." };
  const note = input.text.trim();
  let rowID = input.rowID;
  if (!rowID) {
    const { title, body } = splitTaskText(note);
    if (!title) return { status: "rejected", reason: "empty", message: "Say what should be done." };
    // Derselbe Weg wie überall (taskCreate.ts): Titel in die Zeile, der Rest des Textes als Absätze in die Aufgabe.
    const made = createTask(store, { title, notes: body });
    if (!made.ok) return { status: "rejected", reason: made.reason === "empty" || made.reason === "read-only" ? made.reason : "no-tracker", message: made.message };
    rowID = made.rowID;
  }
  const row = store.blocks.get(rowID);
  const db = taskRowDatabase(store, row);
  if (!row || !db) return { status: "rejected", reason: "not-a-task", message: "This task no longer exists." };
  if (project) {
    const option = chooseProjectOption(store, db, project);
    if (option && "message" in option) return { status: "rejected", reason: "project-option", message: option.message };
    setProjectOption(store, db, rowID, project, option);
  }
  const value = "agentID" in input.to ? agentPerson(input.to.agentID) : squadPerson(input.to.squadID);
  // A literal person field would let a legacy server recreate this assignment without
  // its pin when row and run arrive in separate sync batches. Use the explicit run.
  const back: AssignBack = {};
  if (input.deviceID === undefined && !project?.data.deviceGroup && addAssignee(store, db, rowID, value)) back.person = value;
  const extra = input.rowID && note ? note : "";
  // Wer eben erst (wieder) dazukam, fängt neu an; stand er noch da, nur nach einem abgebrochenen Lauf.
  const again = back.person !== undefined || "cancelled" as const;
  const r = assignTask(store, agents, {
    type: "assignTask", rowID, assignee: value, source: { kind: "field", again },
    ...(input.deviceID !== undefined ? { deviceID: input.deviceID } : {}),
    ...(input.selection ? { selection: input.selection } : {}),
    ...(!input.rowID ? { orderSource: { blocks: [rowID, ...store.children("b:" + rowID)] } }
      : extra ? { orderSource: { suffix: extra.length } } : {}),
    brief: (t) => {
      // A fresh, standalone order already contains the complete request. Repeating it alongside
      // a generated “Not started” status can make local models report the status as their answer.
      if (!input.rowID && !project && !input.source && note.length <= TASK_ROW_TEXT_MAX) return said(note);
      // Pass the address, never the source contents. Reads still follow the agent’s permission rules.
      return joined([taskRowBrief(store, t.row, t.db), input.source?.type === "page" ? fixed`Source ${said(objectLink(input.source))}` : EMPTY, extra ? fixed`Also:\n${said(extra)}` : EMPTY], "\n\n");
    },
    ...(project ? { projectID: project.id } : {}),
  }, new AssignLookup(agents));
  if (r.status === "rejected") return { status: "rejected", reason: r.reason, message: r.message };
  // A repeated assignment must never move the tracker row to a different project
  // while its existing run still uses the original project's rules and budget.
  if (r.status === "duplicate" && project && project.id !== r.run.data.projectID) {
    return { status: "rejected", reason: "project-conflict", message: "Already assigned under a different project. Choose a different recipient or create a new task." };
  }
  // Wie beim Feld: eine neue Ausführung setzt eine offene Aufgabe auf „In progress“
  const status = statusProperty(db);
  if (r.status === "assigned" && status) {
    const g = statusGroup(store.blocks.get(rowID)!, status);
    if (g === undefined || g === 0) {
      const next = status.options?.find((o) => o.name.toLowerCase() === "in progress")?.id ?? status.statusGroups?.[1]?.optionIDs[0];
      if (next) {
        back.status = { propertyID: status.id, from: store.blocks.get(rowID)?.values?.[status.id] ?? null, to: next };
        setValue(store, rowID, status.id, pv("status", next));
      }
    }
  }
  return { status: r.status, rowID, run: r.run, back };
}

/** Personen-Wert ergänzen (vorhandene Zuständige bleiben). `true`: er stand noch nicht da. */
function addAssignee(store: WorkspaceStore, db: Database, rowID: string, value: string): boolean {
  const p = db.properties.find((x) => x.type === "person" && /assignee|zuständig/i.test(x.name)) ?? db.properties.find((x) => x.type === "person");
  if (!p) return false;
  const c = valueCase(store.blocks.get(rowID)?.values?.[p.id]);
  const cur = c?.[0] === "person" && Array.isArray(c[1]) ? (c[1] as unknown[]).filter((v): v is string => typeof v === "string") : [];
  if (cur.includes(value)) return false;
  setValue(store, rowID, p.id, pv("person", [...cur, value]));
  return true;
}

/** Wer an einer Aufgabe arbeitet, für die Vorschau auf Home (22.12.2026): Werte wie im Feld (`agent:<id>`, `squad:<id>`). */
export interface TaskAssignees {
  /** Zeile eines Aufgaben-Trackers, die noch offen ist: man kann sie einem Agenten oder Squad geben. */
  assignable: boolean;
  assignees: string[];
}

export function taskAssignees(store: WorkspaceStore, rowID: string): TaskAssignees {
  const row = store.blocks.get(rowID);
  const db = taskRowDatabase(store, row);
  if (!row || !db) return { assignable: false, assignees: [] };
  const status = statusProperty(db);
  const group = status ? statusGroup(row, status) : undefined;
  const closed = !!status && group !== undefined && group === (status.statusGroups?.length ?? 0) - 1;
  return { assignable: !store.isReadOnly && !closed, assignees: rowAgents(row, db) };
}

/**
 * Agenten und Squads aus den Personen-Feldern der Aufgabe nehmen (Menschen bleiben stehen). Ein gewöhnlicher,
 * rückgängig machbarer Zell-Edit wie im Bereich Tasks; Läufe fasst der Befehl nicht an. Antwort: die entfernten Werte.
 */
export function unassignTask(store: WorkspaceStore, rowID: string): string[] {
  if (store.isReadOnly) return [];
  const db = taskRowDatabase(store, store.blocks.get(rowID));
  if (!db) return [];
  const removed: string[] = [];
  store.atomic("Unassign task", () => {
    for (const p of db.properties) {
      if (p.type !== "person") continue;
      const c = valueCase(store.blocks.get(rowID)?.values?.[p.id]);
      if (c?.[0] !== "person" || !Array.isArray(c[1])) continue;
      const cur = (c[1] as unknown[]).filter((v): v is string => typeof v === "string");
      const keep = cur.filter((v) => !personRef(v));
      if (keep.length === cur.length) continue;
      for (const v of cur) if (personRef(v) && !removed.includes(v)) removed.push(v);
      setValue(store, rowID, p.id, pv("person", keep));
    }
  });
  return removed;
}

/**
 * Eine Zuweisung zurücknehmen (⌘Z): nur der eben ergänzte Zuständige geht wieder, wer schon vorher zuständig war, bleibt.
 * Der Status kehrt zurück, solange ihn seither niemand geändert hat. Den Lauf beendet, wer ihn führt.
 */
export function undoAssign(store: WorkspaceStore, rowID: string, back: AssignBack): void {
  const db = store.isReadOnly ? undefined : taskRowDatabase(store, store.blocks.get(rowID));
  if (!db) return;
  store.atomic("Undo assign", () => {
    if (back.person) for (const p of db.properties) {
      const c = p.type === "person" ? valueCase(store.blocks.get(rowID)?.values?.[p.id]) : undefined;
      if (c?.[0] !== "person" || !Array.isArray(c[1]) || !c[1].includes(back.person)) continue;
      setValue(store, rowID, p.id, pv("person", (c[1] as unknown[]).filter((v): v is string => typeof v === "string" && v !== back.person)));
    }
    if (back.status) {
      const c = valueCase(store.blocks.get(rowID)?.values?.[back.status.propertyID]);
      if (c?.[0] === "status" && c[1] === back.status.to) setValue(store, rowID, back.status.propertyID, back.status.from);
    }
  });
}
