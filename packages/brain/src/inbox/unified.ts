// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gemeinsamer Eingang, nur Daten und Abfragen (Elija 12.12.2026, docs/architecture/inbox-contract.md). Heute gibt es
// vier Eingänge: Notifications (Records `notification`), For you (Records `suggestion`), „Needs you“ auf Home und in
// Agents (Läufe mit `status: "needsYou"`) und die Requests in Tasks (Aufträge in `question`/`proposal`). Hier wird
// daraus eine Liste von `InboxItem`, ohne neuen Record-Typ und ohne zu schreiben:
//
//   Freigabe     Lauf needsYou mit `approval`          → approval:<runID>:<callID>   (+ Benachrichtigung needsYou)
//   Rückfrage    Auftrag in question/proposal           → question:<taskID>          (+ Benachrichtigung taskQuestion)
//   Agentenfehler Lauf failed (Routine oder Agent)     → failed:<runID>             (+ runFailed/routineFailed)
//   Zur Prüfung  Tracker-Zeile „In review“ mit Lauf    → review:<rowID>             (+ runFinished der Läufe der Zeile)
//   Sonstiges    jede übrige Benachrichtigung          → notification:<id>          (fertig, fällig, Termin, Ping, Antwort)
//   Vorschlag    Record suggestion                      → suggestion:<id>
//
// Dedupliziert wird nur über echte Quell-IDs: welche Benachrichtigung zu welchem Lauf/Auftrag gehört, rechnen dieselben
// Funktionen aus, die sie anlegen (runNotifications, taskNotifications). Nie über Titel oder Text.
//
// Zustände: gelesen / erledigt / archiviert stehen in den Records, die es schon gibt (Benachrichtigung: unseen, seen,
// done; Vorschlag: done, dismissed). Eine Freigabe hat davon getrennt `decision`: sie bleibt offen, bis ein Mensch an
// der dafür vorgesehenen Stelle erlaubt oder ablehnt. „Erledigt“ an einer Freigabe räumt nur die Erinnerung weg.
import { approvalText } from "../agents/approvalText.js";
import { isTaskTracker, plainText, rowsOf, valueCase, type WorkspaceStore } from "@based/core";
import { AGENT_TYPE, listRecordsOf, MAIN_AGENT_ID, RUN_TYPE, SCHEDULE_TYPE, SQUAD_TYPE, toMs, type AgentData, type Rec, type RunData, type ScheduleData, type SquadData } from "../agents/records.js";
import { runActorName } from "../agents/squads.js";
import { resultLine } from "../agents/resultLine.js";
import { needsUser, TASK_TYPE, type TaskData } from "../agents/task.js";
import { statusProperty } from "../agents/taskRows.js";
import { rowPhase } from "../domain/tasks.js";
import { externalTarget, inboxCategory, NOTIFICATION_TYPE, RUN_NOTIFY_WINDOW_MS, runNotifications, taskNotifications, type InboxCategory, type NotificationData, type NotificationTarget } from "./notifications.js";
import { agentMuted, INBOX_PREFS_ID, INBOX_PREFS_TYPE, type InboxPrefs } from "./store.js";
import { ruleSuggestions, SUGGESTION_TYPE, type SuggestionData } from "./suggestions.js";

/** Was für ein Eintrag. Offene Aufzählung für neue Quellen. */
export type InboxItemKind = "approval" | "question" | "agentError" | "review" | "done" | "due" | "mention" | "comment" | "event" | "ping" | "suggestion" | "update" | (string & {});

/** Abschnitte in dieser Reihenfolge: entscheiden, ansehen, Neuigkeiten, Vorschläge. */
export type InboxGroup = "decide" | "attention" | "updates" | "suggestions";
export const INBOX_GROUPS: readonly InboxGroup[] = ["decide", "attention", "updates", "suggestions"];

/** Was man mit einem Eintrag tun kann. Die Oberfläche legt Tasten darauf; keine Aktion ersetzt eine andere. */
export type InboxActionID =
  | "open"
  /** Benachrichtigungen des Eintrags auf gelesen. */
  | "read"
  /** Benachrichtigungen erledigt (bei Freigaben: nur die Erinnerung; die Entscheidung bleibt offen). */
  | "done"
  | "undo"
  /** Vorschlag verwerfen. */
  | "archive"
  /** Nur bei `decision`: über den bestehenden Freigabe-Weg (AgentRunner bzw. Rückfrage-Werkzeug), nie über done. */
  | "approve"
  | "deny"
  /** Rückfrage des Hauptagenten beantworten / Vorschlag ausführen. */
  | "answer"
  | "run";

export interface InboxItem {
  /** Stabil je Ereignis: gleiche Quelle → gleiche ID, auf jedem Gerät. */
  id: string;
  kind: InboxItemKind;
  group: InboxGroup;
  /** Bisherige Filtergruppe der Benachrichtigungen (Needs you, Agents, Routines …). */
  category: InboxCategory | "suggestions";
  /** 0–100, höher zuerst innerhalb der Gruppe. */
  priority: number;
  atMs: number;
  title: string;
  subject?: string | undefined;
  body?: string | undefined;
  actor?: { kind: "agent" | "system" | "person"; id?: string; name: string };
  /** Das ursprüngliche Objekt (Lauf, Auftrag, Zeile, Seite, Termin, Routine …). */
  target?: NotificationTarget;
  /** Die Quell-Records, aus denen der Eintrag besteht. */
  sources: { notificationIDs: string[]; suggestionID?: string; runID?: string; taskID?: string; rowID?: string };
  read: boolean;
  /** Erledigt (Benachrichtigung done, Vorschlag done/resolved). */
  done: boolean;
  /** Vom Menschen verworfen, ohne erledigt zu sein (Vorschlag dismissed). */
  archived: boolean;
  /** Nur Freigaben: wartet auf eine Entscheidung. Unabhängig von read/done. */
  decision?: { pending: true; runID: string; callID: string; tool: string; requestedBy?: string };
  actions: InboxActionID[];
}

export interface InboxQuery {
  groups?: readonly InboxGroup[];
  kinds?: readonly string[];
  unreadOnly?: boolean;
  /** Erledigte mitzeigen (Standard nein; offene Entscheidungen erscheinen immer). */
  includeDone?: boolean;
  includeArchived?: boolean;
  /** Nur Einträge zu diesem Objekt (z. B. `{ type: "row", id }`). */
  target?: { type: string; id: string };
  limit?: number;
}

export interface InboxList {
  items: InboxItem[];
  /** Offene Einträge je Gruppe (ohne erledigte/archivierte, mit offenen Entscheidungen). */
  counts: Record<InboxGroup, number>;
  unread: number;
  truncated: boolean;
}

const PRIORITY: Record<string, number> = { approval: 100, question: 90, agentError: 80, review: 70, due: 60, event: 55, mention: 50, comment: 50, ping: 45, done: 40, update: 30 };
const GROUP: Record<string, InboxGroup> = { approval: "decide", question: "decide", agentError: "attention", review: "attention", due: "attention", event: "attention", mention: "attention", comment: "attention", ping: "attention", done: "updates", update: "updates", suggestion: "suggestions" };

const kindOfNotification = (k: string): InboxItemKind =>
  k === "runFinished" || k === "routineFinished" ? "done" : k === "runFailed" || k === "routineFailed" ? "agentError" : k === "needsYou" ? "approval" : k === "taskQuestion" ? "question" : k === "due" || k === "event" || k === "ping" || k === "mention" || k === "comment" ? k : "update";

/** Stand aus den gefalteten Benachrichtigungen: gelesen, wenn keine mehr ungelesen ist; erledigt, wenn alle erledigt sind. */
function stateOf(ns: readonly Rec<NotificationData>[]): { read: boolean; done: boolean } {
  if (!ns.length) return { read: false, done: false };
  return { read: ns.every((n) => n.data.state !== "unseen"), done: ns.every((n) => n.data.state === "done") };
}

const clip = (s: string | undefined, max = 280) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t ? (t.length > max ? t.slice(0, max - 1) + "…" : t) : undefined;
};

/**
 * Alle Einträge des gemeinsamen Eingangs. Liest die Workspace-Wurzel einmal und die Zeilen der Aufgaben-Tracker
 * einmal; keine anderen Datenbanken (Fälliges kommt über die Benachrichtigungen, die `InboxStore.sync` anlegt).
 */
export function inboxItems(store: WorkspaceStore, nowMs: number): InboxItem[] {
  const r = listRecordsOf(store, [NOTIFICATION_TYPE, SUGGESTION_TYPE, RUN_TYPE, TASK_TYPE, AGENT_TYPE, SQUAD_TYPE, SCHEDULE_TYPE, INBOX_PREFS_TYPE]);
  const notifications = r[NOTIFICATION_TYPE] as Rec<NotificationData>[];
  const runs = r[RUN_TYPE] as Rec<RunData>[];
  const agents = r[AGENT_TYPE] as Rec<AgentData>[];
  const schedules = r[SCHEDULE_TYPE] as Rec<ScheduleData>[];
  const prefs = (r[INBOX_PREFS_TYPE] as Rec<InboxPrefs>[]).find((p) => p.id === INBOX_PREFS_ID)?.data ?? { v: 1 };
  const quiet = new Set(prefs.mutedAgents ?? []);
  const agentName = (id: string) => (id === MAIN_AGENT_ID ? "Main agent" : agents.find((a) => a.id === id)?.name ?? (r[SQUAD_TYPE] as Rec<SquadData>[]).find((q) => q.id === id)?.name ?? "Removed agent");
  const byID = new Map(notifications.map((n) => [n.id, n]));
  const used = new Set<string>();
  const take = (ids: readonly string[]) => {
    const out: Rec<NotificationData>[] = [];
    for (const id of ids) { const n = byID.get(id); if (n && !used.has(id)) { used.add(id); out.push(n); } }
    return out;
  };
  /** Benachrichtigungs-IDs, die zu einem Lauf gehören (dieselbe Rechnung wie beim Anlegen; Zeitfenster egal). */
  const runNoteIDs = (run: Rec<RunData>) => runNotifications({ runs: [run], agentName }, toMs(run.data.endedAt ?? run.updatedAt)).map((d) => d.id);
  // Regel-Vorschläge, die dasselbe Ereignis noch einmal als „For you“ zeigen (Freigabe, Rückfrage): gleiche Rechnung wie
  // beim Anlegen (ruleSuggestions), also über die Quell-ID, nicht über Text.
  const suggestions = r[SUGGESTION_TYPE] as Rec<SuggestionData>[];
  const sugByID = new Map(suggestions.map((x) => [x.id, x]));
  const usedSug = new Set<string>();
  const takeSuggestion = (ids: readonly string[]): string | undefined => {
    for (const id of ids) if (sugByID.has(id) && !usedSug.has(id)) { usedSug.add(id); return id; }
    return undefined;
  };
  const sugFor = (src: { runs?: Rec<RunData>[]; tasks?: { id: string; title: string; data: TaskData }[] }) =>
    ruleSuggestions({ runs: src.runs ?? [], tasks: src.tasks ?? [], due: [], schedules: [], agentName }, nowMs).map((d) => d.id);
  const items: InboxItem[] = [];

  // Freigaben: offen, solange der Lauf wartet. Auch ohne Benachrichtigung (z. B. vor dem ersten Abgleich).
  for (const run of runs) {
    const a = run.data.approval;
    if (run.data.status !== "needsYou" || !a) continue;
    const ns = take(runNoteIDs(run));
    const st = stateOf(ns);
    const by = (run.data as { requestedBy?: { name?: string } }).requestedBy?.name;
    const sug = takeSuggestion(sugFor({ runs: [run] }));
    items.push({
      id: `approval:${run.id}:${a.callID}`, kind: "approval", group: "decide", category: "approvals", priority: PRIORITY.approval!,
      atMs: toMs(run.updatedAt), title: run.data.kind === "request" ? "A tool asks for your approval" : `${agentName(run.data.agentID)} needs your approval`,
      subject: clip(run.data.title || run.name, 120), body: clip(approvalText(a.name, a.arguments)), actor: { kind: "agent", id: run.data.agentID, name: runActorName(run.data, agentName) },
      target: run.data.taskID ? { type: "task", id: run.data.taskID } : { type: "run", id: run.id },
      sources: { notificationIDs: ns.map((n) => n.id), runID: run.id, ...(run.data.taskID ? { taskID: run.data.taskID } : {}), ...(sug ? { suggestionID: sug } : {}) },
      ...st, archived: false, decision: { pending: true, runID: run.id, callID: a.callID, tool: a.name, ...(by ? { requestedBy: by } : {}) },
      actions: ["open", "approve", "deny", "read", "done"],
    });
  }

  // Agenten von außen (Claude Code, Codex …), die in ihrem Programm auf eine Antwort warten
  for (const run of runs) {
    if (run.data.status !== "needsYou" || !run.data.external || run.data.approval || run.data.parentID || run.data.captureIdea) continue;
    const ns = take(runNoteIDs(run)), name = runActorName(run.data, agentName);
    items.push({
      id: `asks:${run.id}`, kind: "question", group: "decide", category: "approvals", priority: PRIORITY.question!, atMs: toMs(run.updatedAt),
      title: `${name} waits for you`, subject: clip(run.data.title || run.name, 120), body: clip(resultLine(run.data.result)),
      actor: { kind: "agent", id: run.data.agentID, name }, target: externalTarget(run),
      sources: { notificationIDs: ns.map((n) => n.id), runID: run.id, ...(typeof run.data.taskRowID === "string" ? { rowID: run.data.taskRowID } : {}) },
      ...stateOf(ns), archived: false, actions: ["open", "read", "done"],
    });
  }

  // Rückfragen und Vorschläge des Hauptagenten
  for (const t of r[TASK_TYPE] as Rec<TaskData>[]) {
    if (!needsUser(t.data.state)) continue;
    const ns = take(taskNotifications([{ id: t.id, title: t.name, data: t.data }]).map((d) => d.id));
    const sug = takeSuggestion(sugFor({ tasks: [{ id: t.id, title: t.name, data: t.data }] }));
    const q = t.data.state === "question";
    items.push({
      id: `question:${t.id}`, kind: "question", group: "decide", category: "approvals", priority: PRIORITY.question!, atMs: toMs(t.data.updatedAt),
      title: q ? "Main agent needs your answer" : "Main agent proposes a plan", subject: clip(t.data.input || t.name, 120),
      body: clip(q ? t.data.question?.text : t.data.proposal?.join(" · ")), actor: { kind: "agent", id: MAIN_AGENT_ID, name: "Main agent" },
      target: { type: "task", id: t.id }, sources: { notificationIDs: ns.map((n) => n.id), taskID: t.id, ...(sug ? { suggestionID: sug } : {}) }, ...stateOf(ns), archived: false,
      actions: ["open", "answer", "read", "done"],
    });
  }

  // Fehlgeschlagene Läufe (Agent, Routine) aus den letzten zwei Tagen
  for (const run of runs) {
    const d = run.data;
    if (d.status !== "failed" || d.kind === "chat" || d.kind === "request" || d.parentID || typeof d.purpose === "string") continue;
    if (toMs(d.endedAt ?? run.updatedAt) < nowMs - RUN_NOTIFY_WINDOW_MS) continue;
    if (agentMuted({ kind: d.kind === "schedule" ? "routineFailed" : "runFailed", actor: { kind: "agent", id: d.agentID, name: "" } }, quiet)) { take(runNoteIDs(run)); continue; }
    const ns = take(runNoteIDs(run));
    const routine = d.kind === "schedule" ? schedules.find((s) => s.id === d.scheduleID)?.name : undefined;
    items.push({
      id: `failed:${run.id}`, kind: "agentError", group: "attention", category: d.kind === "schedule" ? "routines" : "agents", priority: PRIORITY.agentError!,
      atMs: toMs(d.endedAt ?? run.updatedAt), title: routine ? `${routine} failed` : `${runActorName(d, agentName)} could not finish`, subject: clip(d.title || run.name, 120), body: clip(resultLine(d.result)),
      actor: { kind: "agent", id: d.agentID, name: runActorName(d, agentName) }, target: { type: "run", id: run.id },
      sources: { notificationIDs: ns.map((n) => n.id), runID: run.id, ...(typeof d.taskRowID === "string" ? { rowID: d.taskRowID } : {}) },
      ...stateOf(ns), archived: false, actions: ["open", "read", "done"],
    });
  }

  // Aufgaben, deren Ergebnis auf den Menschen wartet: Zeile „In review“ mit mindestens einem fertigen Lauf
  const runsByRow = new Map<string, Rec<RunData>[]>();
  for (const run of runs) if (typeof run.data.taskRowID === "string") runsByRow.set(run.data.taskRowID, [...(runsByRow.get(run.data.taskRowID) ?? []), run]);
  if (runsByRow.size) {
    for (const db of store.databases.values()) {
      if (!isTaskTracker(store.blocks.get(db.blockID))) continue;
      const status = statusProperty(db);
      if (!status) continue;
      for (const row of rowsOf(store, db.id)) {
        const rr = runsByRow.get(row.id);
        if (!rr || row.trashedAt !== undefined) continue;
        const c = valueCase(row.values?.[status.id]);
        if (rowPhase(status, typeof c?.[1] === "string" ? c[1] : undefined) !== "review") continue;
        const finished = rr.filter((x) => x.data.status === "done");
        if (!finished.length) continue;
        const latest = finished.reduce((a, b) => ((b.data.endedAt ?? 0) > (a.data.endedAt ?? 0) ? b : a));
        const ns = take(finished.flatMap(runNoteIDs));
        items.push({
          id: `review:${row.id}`, kind: "review", group: "attention", category: "tasks", priority: PRIORITY.review!, atMs: toMs(latest.data.endedAt ?? latest.updatedAt),
          title: `${runActorName(latest.data, agentName)} finished – review the result`, subject: clip(plainText(row.text), 120), body: clip(resultLine(latest.data.result)),
          actor: { kind: "agent", id: latest.data.agentID, name: runActorName(latest.data, agentName) }, target: { type: "row", id: row.id, databaseID: db.id },
          sources: { notificationIDs: ns.map((n) => n.id), rowID: row.id, runID: latest.id }, ...stateOf(ns), archived: false, actions: ["open", "read", "done"],
        });
      }
    }
  }

  // Übrige Benachrichtigungen, je eine
  for (const n of notifications) {
    if (used.has(n.id)) continue;
    const kind = kindOfNotification(n.data.kind);
    // eine Benachrichtigung needsYou ohne wartenden Lauf ist keine offene Entscheidung mehr
    items.push({
      id: `notification:${n.id}`, kind, group: GROUP[kind] ?? "updates", category: inboxCategory(n.data.kind), priority: PRIORITY[kind] ?? PRIORITY.update!, atMs: toMs(n.data.at),
      title: n.data.title, ...(n.data.subject ? { subject: n.data.subject } : {}), ...(n.data.body ? { body: n.data.body } : {}), ...(n.data.actor ? { actor: n.data.actor } : {}), ...(n.data.target ? { target: n.data.target } : {}),
      sources: { notificationIDs: [n.id] }, read: n.data.state !== "unseen", done: n.data.state === "done", archived: false, actions: n.data.state === "done" ? ["open", "undo"] : ["open", "read", "done"],
    });
  }

  // Vorschläge (For you). Ein Regel-Vorschlag zu einer fälligen Zeile gehört zur Fälligkeits-Meldung derselben Zeile.
  const dueByRow = new Map(items.filter((i) => i.kind === "due" && i.target?.type === "row").map((i) => [i.target!.id, i]));
  for (const s of suggestions) {
    if (usedSug.has(s.id)) continue;
    const st = s.data.status;
    const about = s.data.about?.[0];
    const due = s.data.source === "rules" && s.data.kind === "entity" && about?.type === "row" ? dueByRow.get(about.id) : undefined;
    if (due && !due.sources.suggestionID) { due.sources.suggestionID = s.id; continue; }
    items.push({
      id: `suggestion:${s.id}`, kind: "suggestion", group: "suggestions", category: "suggestions", priority: Math.max(0, Math.min(100, s.data.importance)), atMs: toMs(s.data.createdAt),
      title: s.data.title, ...(s.data.summary ? { body: s.data.summary } : {}), ...(about ? { target: { type: about.type, id: about.id, ...(about.databaseID ? { databaseID: about.databaseID } : {}) } } : {}),
      sources: { notificationIDs: [], suggestionID: s.id, ...(s.data.runID ? { runID: s.data.runID } : {}) },
      read: st !== "open", done: st === "done" || st === "resolved", archived: st === "dismissed",
      actions: st === "open" || st === "failed" ? ["open", "run", "archive", "done"] : st === "done" || st === "dismissed" ? ["open", "undo"] : ["open"],
    });
  }
  return items;
}

/** Sortierung: Gruppe, offene Entscheidungen zuerst, Priorität, neueste zuerst, ID. */
function compare(a: InboxItem, b: InboxItem): number {
  return INBOX_GROUPS.indexOf(a.group) - INBOX_GROUPS.indexOf(b.group) || Number(!!b.decision) - Number(!!a.decision) || b.priority - a.priority || b.atMs - a.atMs || (a.id < b.id ? -1 : 1);
}

/** Eingang abfragen: filtern, sortieren, zählen. */
export function queryInbox(items: readonly InboxItem[], q: InboxQuery = {}): InboxList {
  const counts: Record<InboxGroup, number> = { decide: 0, attention: 0, updates: 0, suggestions: 0 };
  let unread = 0;
  const open = (i: InboxItem) => !!i.decision || (!i.done && !i.archived);
  for (const i of items) if (open(i)) { counts[i.group] += 1; if (!i.read) unread += 1; }
  const limit = Math.max(1, Math.min(q.limit ?? 200, 1000));
  const out = items.filter((i) =>
    (open(i) || (q.includeDone && i.done) || (q.includeArchived && i.archived)) &&
    (!q.groups || q.groups.includes(i.group)) && (!q.kinds || q.kinds.includes(i.kind)) && (!q.unreadOnly || !i.read) &&
    (!q.target || (i.target?.type === q.target.type && i.target.id === q.target.id)),
  ).sort(compare);
  return { items: out.slice(0, limit), counts, unread, truncated: out.length > limit };
}

/**
 * Was `read`/`done`/`undo` an einem Eintrag berühren darf: nur seine Benachrichtigungen (über `InboxStore.seen`,
 * `done`, `undo`) bzw. seinen Vorschlag. Nie den Lauf, nie die Freigabe.
 */
export function inboxTargets(item: InboxItem): { notificationIDs: string[]; suggestionID?: string } {
  return { notificationIDs: [...item.sources.notificationIDs], ...(item.sources.suggestionID ? { suggestionID: item.sources.suggestionID } : {}) };
}
