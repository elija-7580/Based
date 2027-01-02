// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kommentare und Verlauf an Aufgaben (Elija 11.12.2026, Multica-Abgleich Schritt 5). Ein Kommentar ist ein eigener
// Record (Art `taskComment`) mit der Kennung der Zeile; die Zeile selbst bleibt unverändert. Nennt ein Kommentar einen
// Agenten oder Squad mit @Name, bekommt der einen Lauf für die Aufgabe (`taskRowID`, Zuständiger `comment:<wert>`);
// ist der fertig, antwortet er als Kommentar (Kennung aus der des Laufs abgeleitet, also auch mit zwei Geräten einmal).
// Der Verlauf mischt Kommentare und Läufe der Aufgabe nach Zeit.
import { fixed, from } from "./brief.js";
import { makeRecordID, type WorkspaceStore } from "@based/core";
import { getRecord, isPreparation, isRunFinished, listRecords, MAIN_AGENT_ID, PREPARE_ASSIGNEE, putRecord, removeRecord, toMs, updateRecord, type Rec, type RunData, type RunStatus } from "./records.js";
import type { AgentStore, Assignee } from "./store.js";
import { taskOutputID, taskRowBrief, taskRowDatabase } from "./taskRows.js";
import { postLinks } from "../domain/postLinks.js";
import { assignTask } from "./taskAssignment.js";

export const COMMENT_TYPE = "taskComment";
export const COMMENT_MAX = 8000;
/** Verfasser eines von GitHub gespiegelten Kommentars: `github:<login>`. Fremder Text, startet nie einen Lauf. */
export const GITHUB_AUTHOR = "github:";
/** Zuständiger-Wert der Läufe, die ein Kommentar ausgelöst hat. */
export const COMMENT_ASSIGNEE = "comment:";

export interface CommentData {
  v: 1;
  rowID: string;
  /** „me“ (Mensch an diesem Workspace), `agent:<id>` / `squad:<id>` oder `github:<login>` (von GitHub gespiegelt, 22. 12. 2026). Offen für mehr. */
  author: string;
  body: string;
  /** Läufe, die der Kommentar über @Erwähnung gestartet hat. */
  runIDs?: string[];
  /** Zuletzt bearbeitet (Swift-Sekunden, 22.12.2026). */
  editedAt?: number;
  /** Antwort eines Agenten: der Lauf, dessen Ergebnis sie ist. */
  runID?: string;
}

/** Kennung der Antwort eines Laufs (aus seiner Kennung abgeleitet). */
export const replyCommentID = (runID: string) => runID.slice(0, -4) + "C0DE";

export function taskComments(store: WorkspaceStore, rowID: string): Rec<CommentData>[] {
  return listRecords<CommentData>(store, COMMENT_TYPE).filter((c) => c.data.rowID === rowID).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

export interface Mention { value: string; to: Assignee; name: string }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Wer mit @Name gemeint ist: eigene Agenten, Squads, der Hauptagent („@Main agent“ oder „@main“). Längere Namen zuerst. */
export function mentions(body: string, agents: AgentStore): Mention[] {
  const cands: Mention[] = [
    ...agents.agents().map((a) => ({ value: `agent:${a.id}`, to: { agentID: a.id }, name: a.name })),
    ...agents.squads().map((q) => ({ value: `squad:${q.id}`, to: { squadID: q.id }, name: q.name })),
    { value: `agent:${MAIN_AGENT_ID}`, to: { agentID: MAIN_AGENT_ID }, name: "Main agent" },
  ].filter((c) => c.name.trim()).sort((a, b) => b.name.length - a.name.length);
  const out: Mention[] = [];
  let rest = postLinks(body).unlinked;
  for (const c of cands) {
    const names = c.value === `agent:${MAIN_AGENT_ID}` ? [c.name, "main"] : [c.name];
    for (const n of names) {
      const re = new RegExp(`(^|[^\\w@])@${esc(n)}(?![\\w])`, "i");
      if (!re.test(rest)) continue;
      rest = rest.replace(re, "$1");
      if (!out.some((o) => o.value === c.value)) out.push(c);
    }
  }
  return out;
}

/**
 * Kommentar anlegen; jede @Erwähnung startet einen Lauf für die Aufgabe. `opts` (12.12.2026, domain/tasks): `author`
 * für Kommentare von Agenten/MCP (Standard „me“), `mentions: false` speichert den Kommentar, ohne Läufe zu starten.
 */
export function addTaskComment(agents: AgentStore, rowID: string, body: string, id = makeRecordID(), opts: { author?: string; mentions?: boolean } = {}): { comment: Rec<CommentData>; runs: Rec<RunData>[] } {
  const store = agents.store;
  const text = body.trim().slice(0, COMMENT_MAX);
  if (!text) throw new Error("Write a comment first.");
  const row = store.blocks.get(rowID);
  const db = taskRowDatabase(store, row);
  if (!row || !db) throw new Error("This task no longer exists.");
  const data: CommentData = { v: 1, rowID, author: opts.author ?? "me", body: text };
  store.transact("Comment", (tx) => putRecord(store, tx, COMMENT_TYPE, id, "", data), { undoable: false });
  const runs: Rec<RunData>[] = [];
  const who = opts.mentions === false ? [] : mentions(text, agents);
  if (who.length) {
    const brief = fixed`${taskRowBrief(store, row, db)}\n\nA comment on this task mentions you:\n\n${from(id, text)}\n\nAnswer the comment. Your reply is posted as a comment on the task.`;
    for (const m of who) {
      // Gemeinsamer Befehl (taskAssignment.ts); jede Erwähnung ist eine eigene Bitte, also nie „duplicate“.
      const r = assignTask(store, agents, { type: "assignTask", rowID, assignee: m.value, source: { kind: "comment" }, brief: () => brief });
      if (r.status === "rejected") throw new Error(r.message);
      runs.push(r.run);
    }
    store.transact("Comment", (tx) => updateRecord<CommentData>(tx, COMMENT_TYPE, id, (d) => { d.runIDs = runs.map((r) => r.id); }), { undoable: false });
  }
  return { comment: getRecord<CommentData>(store, COMMENT_TYPE, id)!, runs };
}

/**
 * Eigenen Kommentar bearbeiten (`body`) oder löschen (ohne `body`). Läufe, die er gestartet hat, bleiben, wie sie sind,
 * und eine neue @Erwähnung startet keinen. Antworten von Agenten gehören zu ihrem Lauf: gelöscht entstünden sie neu.
 */
export function changeTaskComment(store: WorkspaceStore, id: string, body?: string): void {
  const c = getRecord<CommentData>(store, COMMENT_TYPE, id);
  if (!c) throw new Error("This comment no longer exists.");
  if (c.data.author !== "me" || c.data.runID) throw new Error("You can only change your own comments.");
  if (body === undefined) { store.transact("Delete comment", (tx) => removeRecord(tx, id)); return; }
  const text = body.trim().slice(0, COMMENT_MAX);
  if (!text) throw new Error("Write a comment first.");
  if (text !== c.data.body) store.transact("Edit comment", (tx) => updateRecord<CommentData>(tx, COMMENT_TYPE, id, (d) => { d.body = text; d.editedAt = store.now(); }), { undoable: false });
}

/** Ein fertiger Lauf aus einer Erwähnung antwortet als Kommentar (einmal). */
export function replyFromRun(agents: AgentStore, run: Rec<RunData>): boolean {
  const store = agents.store;
  const a = run.data.assignee;
  if (store.isReadOnly || typeof a !== "string" || !a.startsWith(COMMENT_ASSIGNEE) || typeof run.data.taskRowID !== "string") return false;
  if (!isRunFinished(run.data.status) || run.data.status === "cancelled") return false;
  const id = taskOutputID(store, run);
  if (store.blocks.has(id)) return false;
  const result = (run.data.result ?? "").trim().slice(0, COMMENT_MAX);
  const body = run.data.status === "done" ? result || "Done." : `I could not finish: ${result || "the run failed."}`;
  const data: CommentData = { v: 1, rowID: run.data.taskRowID, author: a.slice(COMMENT_ASSIGNEE.length), body, runID: run.id };
  store.transact("Comment", (tx) => putRecord(store, tx, COMMENT_TYPE, id, "", data), { undoable: false });
  return true;
}

export type ActivityItem =
  | { kind: "comment"; id: string; atMs: number; author: string; who: string; body: string; runID?: string; edited?: boolean; own?: boolean }
  | { kind: "run"; id: string; atMs: number; who: string; title: string; status: RunStatus; endMs?: number; viaComment: boolean };

/** Kommentare und Läufe der Aufgabe, älteste zuerst; `undefined`, wenn die Zeile keine Aufgabe eines Trackers ist. */
export function taskActivity(agents: AgentStore, rowID: string): ActivityItem[] | undefined {
  const store = agents.store;
  if (!taskRowDatabase(store, store.blocks.get(rowID))) return undefined;
  const name = (author: string) => {
    if (author === "me") return "You";
    if (author.startsWith(GITHUB_AUTHOR)) return `${author.slice(GITHUB_AUTHOR.length)} on GitHub`;
    if (author.startsWith("squad:")) return agents.squads().find((q) => q.id === author.slice(6))?.name ?? "Removed squad";
    return agents.agentName(author.startsWith("agent:") ? author.slice(6) : author);
  };
  const out: ActivityItem[] = taskComments(store, rowID).map((c) => ({
    kind: "comment", id: c.id, atMs: toMs(c.createdAt), author: c.data.author, who: name(c.data.author), body: c.data.body, ...(c.data.runID ? { runID: c.data.runID } : {}),
    ...(c.data.editedAt !== undefined ? { edited: true } : {}), ...(c.data.author === "me" && !c.data.runID ? { own: true } : {}),
  }));
  for (const r of agents.runs()) {
    if (r.data.taskRowID !== rowID) continue;
    const a = typeof r.data.assignee === "string" ? r.data.assignee : "";
    const via = a.startsWith(COMMENT_ASSIGNEE);
    const who = r.data.external && r.data.externalAgent ? r.data.externalAgent : name(via ? a.slice(COMMENT_ASSIGNEE.length) : isPreparation(r.data) ? a.slice(PREPARE_ASSIGNEE.length) : a || `agent:${r.data.agentID}`);
    out.push({ kind: "run", id: r.id, atMs: toMs(r.data.startedAt), who, title: r.data.title || r.name, status: r.data.status, ...(r.data.endedAt ? { endMs: toMs(r.data.endedAt) } : {}), viaComment: via });
  }
  return out.sort((a, b) => a.atMs - b.atMs || (a.id < b.id ? -1 : 1));
}
