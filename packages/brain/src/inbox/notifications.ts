// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Benachrichtigungen (Elija 11.12.2026: Aufbau wie Macro – ein eigener Eingang für alles, was ihn betrifft). Eine
// Benachrichtigung ist ein Record `notification` im Workspace (synct wie jeder Record; ADR 0002: unbekannte Felder
// und Arten bleiben). Hier steht das Format und alles Reine: woraus Benachrichtigungen entstehen (Läufe, Aufträge,
// fällige Zeilen, Termine), wie sie zu Zeilen je Entität werden, Filter und Datums-Gruppen. Geschrieben wird in
// ./store.ts. Zeiten im Record in Swift-Sekunden wie überall im Store; die reinen Funktionen rechnen in ms.
import { approvalText } from "../agents/approvalText.js";
import { dateText, derivedID, mentionPlain } from "@based/core";
import type { CalendarEvent } from "../calendar/ics.js";
import { dayStart } from "../home/brief.js";
import type { DueItem } from "../home/due.js";
import { fromMs, toMs } from "../agents/basics.js";
import type { Rec, RunData } from "../agents/records.js";
import { CHECK_IN_ROLE } from "../agents/checkIn.js";
import { conversationParts, inConversation } from "../agents/conversation.js";
import { runActorName } from "../agents/squads.js";
import { resultLine } from "../agents/resultLine.js";
import { waitsForUser } from "../agents/taskState.js";
import type { TaskData } from "../agents/task.js";

export const NOTIFICATION_TYPE = "notification";

/**
 * Offene Aufzählung (neue Arten kommen dazu, ältere Apps zeigen sie als „Update“):
 * runFinished/runFailed – ein Agent hat eine Aufgabe beendet; needsYou – ein Lauf wartet auf eine Freigabe;
 * taskQuestion – der Hauptagent fragt nach oder schlägt einen Plan vor; routineFinished/routineFailed – Lauf einer
 * Routine; due – eine Zeile ist heute fällig oder überfällig, oder ein Nachfassen zu ihr (`followUpDueMs`, 02.01.2027);
 * event – ein Termin beginnt gleich; ping – ein Agent meldet sich von selbst (Werkzeug `notify_user`); mention – ein
 * Agent hat auf eine @Erwähnung an einer Aufgabe geantwortet (12.12.2026); comment – ein Gast oder Mitglied hat eine
 * geteilte Seite kommentiert (22.12.2026).
 */
export type NotificationKind = "capture" | "runFinished" | "runFailed" | "needsYou" | "taskQuestion" | "routineFinished" | "routineFailed" | "due" | "event" | "ping" | "mention" | "comment";
/** unseen → seen → done; „done“ räumt die Benachrichtigung aus dem Eingang (Undo stellt den Stand davor her). */
export type NotificationState = "unseen" | "seen" | "done";

export interface NotificationTarget {
  /** Offene Aufzählung: run, task, row, page, event, routine, conversation (das Gespräch mit dem Hauptagenten). */
  type: string;
  id: string;
  /** Bei `row`: die Datenbank der Zeile. */
  databaseID?: string;
  /** Bei `page`: der Block, um den es geht (Kommentar an einer Textstelle). Fehlt bei älteren Einträgen. */
  blockID?: string;
}

export interface NotificationData {
  runID?: string;
  captureID?: string;
  /** The idea page is a different receipt from a file copy or a transcript. */
  captureIdea?: { transcriptVersion?: string; stage?: "synced" | "transcribed"; status: "waiting" | "running" | "failed" | "filed"; reason?: string; runID?: string; pageID?: string };
  captureSuggestion?: { filename?: string; folder?: string };
  /** Display receipt only. The server never accepts this synced field as authority to copy a file. */
  captureFiling?: { status: "pending" | "copied" | "failed"; filename: string; folder: string; reason?: string };
  captureSummaryBy?: string;
  captureFile?: { id: string; name: string; mime?: string; size: number };
  v: 1;
  kind: NotificationKind | (string & {});
  state: NotificationState;
  /** Wann es passiert ist (Swift-Sekunden). */
  at: number;
  /** Gruppe: Benachrichtigungen mit demselben Schlüssel stehen in einer Zeile (die Entität, um die es geht). */
  key: string;
  /** Wer und was, eine Zeile: „Researcher finished“. */
  title: string;
  /** Worum es geht: Name der Aufgabe, der Zeile, des Termins. */
  subject?: string;
  /** Was gesagt wurde (Ergebnis, Frage), gekürzt. */
  body?: string;
  actor?: { kind: "agent" | "system" | "person"; id?: string; name: string };
  target?: NotificationTarget;
  /** Ab wann sie von selbst erledigt ist (Termin vorbei), Swift-Sekunden. */
  until?: number;
  doneAt?: number;
  /** Nur bei `due`: Nachfassen zur Aufgabe, fällig zu dieser Zeit (ms). Kontakt, Zweck und Entwurf stehen nie im Record. */
  followUpDueMs?: number;
  /** Stand vor „done“, für Undo. */
  prev?: "unseen" | "seen";
  /** Von selbst erledigt, weil der Anlass weg ist (Zeile abgehakt, Freigabe erteilt). */
  resolved?: boolean;
  [key: string]: unknown;
}

/** Was der Eingang anlegen soll (ID und Inhalt stehen fest; derselbe Anlass ergibt auf jedem Gerät dieselbe ID). */
export interface NotificationDraft {
  id: string;
  data: NotificationData;
}

export const NOTIFICATION_BODY_MAX = 280;
/** Läufe, die älter sind, melden sich nicht mehr (erster Start mit langem Verlauf). */
export const RUN_NOTIFY_WINDOW_MS = 48 * 3_600_000;
/** Überfälliges meldet sich so viele Tage lang. */
export const DUE_NOTIFY_DAYS = 7;
export const DUE_NOTIFY_MAX = 20;
/** Ein Termin meldet sich so lange vorher. */
export const EVENT_LEAD_MS = 15 * 60_000;
/** Erledigte Benachrichtigungen bleiben so lange im Workspace. */
export const NOTIFICATION_RETENTION_MS = 30 * 86_400_000;

export const clip = (s: string | undefined, max = NOTIFICATION_BODY_MAX): string | undefined => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t ? (t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t) : undefined;
};

const draft = (parts: string[], d: Omit<NotificationData, "v" | "state">): NotificationDraft => {
  const data: NotificationData = { v: 1, state: "unseen", ...d } as NotificationData;
  for (const k of Object.keys(data)) if (data[k] === undefined) delete data[k];
  return { id: derivedID("notification", ...parts), data };
};

/** Arten, die von selbst erledigt sind, sobald ihr Anlass nicht mehr besteht. */
export const STANDING_KINDS: ReadonlySet<string> = new Set(["needsYou", "taskQuestion", "due"]);

/** Was der Hauptagent von selbst ins Gespräch schreibt, steht in einer Zeile und führt dorthin. */
export const TALK_TARGET: NotificationTarget = { type: "conversation", id: "main" };
export const TALK_KEY = "conversation:main";

export interface RunSource {
  runs: readonly Rec<RunData>[];
  agentName: (id: string) => string;
  routineName?: (scheduleID: string) => string | undefined;
}

/**
 * Benachrichtigungen aus Läufen: beendet, fehlgeschlagen, wartet auf Freigabe. Nicht gemeldet werden Chats (der
 * Mensch sitzt davor), Weitergaben innerhalb eines Squads (nur die Leitung meldet sich), abgebrochene Läufe, Läufe im
 * eigenen Auftrag von Based (`purpose`, z. B. Vorschläge) und alles, was länger als zwei Tage her ist.
 */
/** Wohin ein Agent von außen führt: zur Aufgabe, die er übernommen hat, sonst zu seinem Lauf. */
export const externalTarget = (r: { id: string; data: RunData }): NotificationTarget =>
  typeof r.data.taskRowID === "string" ? { type: "row", id: r.data.taskRowID } : { type: "run", id: r.id };

export function runNotifications(src: RunSource, nowMs: number): NotificationDraft[] {
  const out: NotificationDraft[] = [];
  const decisions = new Set<string>();
  for (const parts of conversationParts(src.runs).values()) {
    for (const part of parts) if (part.data.status === "needsYou" && part.data.approval) decisions.add(part.id);
  }
  for (const r of src.runs) {
    const d = r.data;
    if (d.kind === "chat" || (d.parentID && !decisions.has(r.id)) || typeof d.purpose === "string") continue;
    // Eine Idee meldet sich über ihre Quittung im Eingang: Stand, Grund fürs Warten, „Filed“ mit Weg zur Notiz. Der
    // Lauf dahinter bleibt unter den Läufen sichtbar, meldet sich aber nur, wenn er scheitert. Sonst stehen je
    // Sprachnotiz zwei Einträge da, und „needs your approval“, solange bloß die Spracherkennung läuft.
    if (d.captureIdea && d.status !== "failed") continue;
    const who = runActorName(d, src.agentName);
    const actor = { kind: "agent" as const, id: d.agentID, name: who };
    const target: NotificationTarget = d.taskID ? { type: "task", id: d.taskID } : { type: "run", id: r.id };
    const subject = clip(d.title || r.name, 120);
    if (d.status === "needsYou") {
      // 26. 12.: Der Hauptagent fragt an der Aufgabe nach (Rückfrage, Plan, „Does this meet the goal?“): das meldet
      // `taskNotifications`. Hier stand sonst zusätzlich „needs your approval“, obwohl es nichts freizugeben gibt.
      if (d.kind === "main" && d.taskID && !d.approval) continue;
      // Ein Agent von außen fragt in seinem Programm; seine Frage steht im Ergebnisfeld. Je Frage eine Benachrichtigung.
      if (d.external && !d.approval) {
        out.push(draft(["needsYou", r.id, d.result ?? ""], { kind: "needsYou", at: r.updatedAt, key: `run:${r.id}`, title: `${who} waits for you`, subject, body: clip(resultLine(d.result)), actor, target: externalTarget(r) }));
        continue;
      }
      const call = d.approval?.callID ?? "";
      out.push(draft(["needsYou", r.id, call], { kind: "needsYou", at: r.updatedAt, key: `${target.type}:${target.id}`, title: d.kind === "request" ? "A tool asks for your approval" : `${who} needs your approval`, subject, body: clip(d.approval?.name ? approvalText(d.approval.name, d.approval.arguments) : undefined), actor, target }));
      continue;
    }
    const skipped = d.kind === "schedule" && d.status === "cancelled" && d.result?.startsWith("Skipped:");
    if (d.status !== "done" && d.status !== "failed" && !skipped) continue;
    if (d.kind === "request") continue;
    const at = d.endedAt ?? r.updatedAt;
    if (toMs(at) < nowMs - RUN_NOTIFY_WINDOW_MS) continue;
    const failed = d.status === "failed" || skipped;
    if (d.kind === "schedule") {
      // Der Hauptagent sieht von selbst nach (checkIn.ts): nur, wenn er etwas zu sagen hat, oder wenn es scheitert.
      const looked = d.role === CHECK_IN_ROLE;
      if (looked && (d.quiet || skipped)) continue;
      const talk = inConversation(d) && d.status === "done";
      if (talk) {
        out.push(draft([looked ? "ping" : "routineFinished", r.id], { runID: r.id, kind: looked ? "ping" : "routineFinished", at, key: TALK_KEY, title: looked ? "Main agent" : subject ?? "Routine", body: clip(resultLine(d.result)), actor, target: TALK_TARGET }));
        continue;
      }
      const routine = (d.scheduleID ? src.routineName?.(d.scheduleID) : undefined) ?? subject ?? "Routine";
      out.push(draft([failed ? "routineFailed" : "routineFinished", r.id, ...(d.retryCount ? [String(d.retryCount)] : [])], { runID: r.id, kind: failed ? "routineFailed" : "routineFinished", at, key: d.scheduleID ? `routine:${d.scheduleID}` : `run:${r.id}`, title: failed ? `${routine} failed` : `${routine} finished`, subject: routine === subject ? undefined : subject, body: clip(resultLine(d.result)), actor, target: { type: "run", id: r.id } }));
      continue;
    }
    out.push(draft([failed ? "runFailed" : "runFinished", r.id, ...(d.retryCount ? [String(d.retryCount)] : [])], { runID: r.id, kind: failed ? "runFailed" : "runFinished", at, key: `${target.type}:${target.id}`, title: failed ? `${who} could not finish` : `${who} finished`, subject, body: clip(resultLine(d.result)), actor, target }));
  }
  return out;
}

export interface TaskSource {
  id: string;
  title: string;
  data: TaskData;
}

/** Der Hauptagent wartet auf den Menschen: Rückfrage oder Vorschlag. Je Frage eine Benachrichtigung (Stand `updatedAt`). */
export function taskNotifications(tasks: readonly TaskSource[]): NotificationDraft[] {
  const out: NotificationDraft[] = [];
  for (const t of tasks) {
    if (!waitsForUser(t.data)) continue;
    const question = t.data.state === "question";
    out.push(draft(["taskQuestion", t.id, t.data.state, String(t.data.updatedAt)], {
      kind: "taskQuestion", at: t.data.updatedAt, key: `task:${t.id}`,
      title: question ? "Main agent needs your answer" : "Main agent proposes a plan",
      subject: clip(t.title, 120), body: clip(question ? t.data.question?.text : t.data.proposal?.join(" · ")),
      actor: { kind: "agent", name: "Main agent" }, target: { type: "task", id: t.id },
    }));
  }
  return out;
}

/** Antwort eines Agenten auf einen Kommentar an einer Aufgabe (taskComments.ts, `replyFromRun`). */
export interface MentionSource {
  /** Kennung des Antwort-Kommentars. */
  id: string;
  rowID: string;
  /** `agent:<id>` / `squad:<id>`. */
  author: string;
  authorName: string;
  body: string;
  /** Lauf, dessen Ergebnis die Antwort ist. */
  runID: string;
  /** Anlage des Kommentars (Swift-Sekunden). */
  at: number;
  /** Titel der Aufgabe. */
  taskTitle?: string;
}

/**
 * 12.12.2026 (gemeinsamer Eingang, docs/architecture/inbox-contract.md): ein Agent hat auf eine @Erwähnung
 * geantwortet. Neue Art „mention“ (offene Aufzählung; ältere Apps zeigen sie als „Update“). Nur Antworten der letzten
 * zwei Tage, damit ein erster Abgleich keinen alten Verlauf in den Eingang kippt. Die Kennung kommt aus der des
 * Kommentars: auf jedem Gerät dieselbe.
 */
export function mentionNotifications(items: readonly MentionSource[], nowMs: number): NotificationDraft[] {
  const out: NotificationDraft[] = [];
  for (const m of items) {
    if (toMs(m.at) < nowMs - RUN_NOTIFY_WINDOW_MS) continue;
    const ref = m.author.startsWith("agent:") ? m.author.slice(6) : undefined;
    out.push(draft(["mention", m.id], {
      kind: "mention", at: m.at, key: `row:${m.rowID}`, title: `${m.authorName} replied`, subject: clip(m.taskTitle, 120), body: clip(m.body),
      actor: { kind: "agent", ...(ref ? { id: ref } : {}), name: m.authorName }, target: { type: "row", id: m.rowID }, commentID: m.id, runID: m.runID,
    }));
  }
  return out;
}

/** Kommentar eines anderen Menschen an einer geteilten Seite (agents/pageComments.ts). */
export interface PageCommentSource {
  id: string;
  pageID: string;
  name: string;
  body: string;
  /** Anlage des Kommentars (Swift-Sekunden). */
  at: number;
  threadID?: string;
  pageTitle?: string;
  /** Block der kommentierten Textstelle (bei Antworten: der des Gesprächs). */
  blockID?: string | undefined;
}

/** Wie bei Antworten von Agenten: nur die letzten zwei Tage, Kennung aus der des Kommentars. */
export function commentNotifications(items: readonly PageCommentSource[], nowMs: number): NotificationDraft[] {
  return items.filter((c) => toMs(c.at) >= nowMs - RUN_NOTIFY_WINDOW_MS).map((c) => draft(["comment", c.id], {
    kind: "comment", at: c.at, key: `page:${c.pageID}`, title: `${c.name} ${c.threadID ? "replied" : "commented"}`, subject: clip(c.pageTitle, 120) ?? "Untitled", body: clip(mentionPlain(c.body)),
    actor: { kind: "person", name: c.name }, target: { type: "page", id: c.pageID, ...(c.blockID ? { blockID: c.blockID } : {}) }, commentID: c.id,
  }));
}

const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Fenster für die Abfrage der fälligen Zeilen: sieben Tage zurück bis Ende heute. */
export const dueNotifyWindow = (nowMs: number) => ({ fromMs: dayStart(nowMs, -DUE_NOTIFY_DAYS), toMs: dayStart(nowMs, 1) - 1 });

/**
 * Fällige Zeilen: eine Benachrichtigung je Zeile und Fälligkeitstag, sobald der Tag begonnen hat (mit Uhrzeit: ab
 * dieser). Wird das Datum verschoben, ist es ein neuer Anlass; wird die Zeile erledigt, räumt der Eingang auf.
 */
export function dueNotifications(items: readonly DueItem[], nowMs: number): NotificationDraft[] {
  const today = dayStart(nowMs);
  const out: NotificationDraft[] = [];
  for (const it of items) {
    if (it.dueMs > nowMs && !(it.allDay && it.dueMs <= today)) continue;
    if (it.dueMs < dayStart(nowMs, -DUE_NOTIFY_DAYS)) continue;
    const overdue = it.dueMs < today;
    out.push(draft(["due", it.rowID, dayKey(it.dueMs)], {
      kind: "due", at: fromMs(Math.max(it.dueMs, overdue ? it.dueMs : today)), key: `row:${it.rowID}`,
      title: overdue ? "Overdue" : "Due today", subject: clip(it.title, 120), body: clip(it.databaseTitle),
      actor: { kind: "system", name: "Based" }, target: { type: "row", id: it.rowID, databaseID: it.databaseID },
    }));
    if (out.length >= DUE_NOTIFY_MAX) break;
  }
  return out;
}

/** Was der Eingang über ein Nachfassen wissen darf (`followReminders`). */
export interface FollowUpDue { taskRowID: string; title: string; dueMs: number }

/**
 * Nachfassen: eine Benachrichtigung je Aufgabe und Wartezeit, in derselben Gruppe wie die fällige Zeile. Die ID trägt
 * den genauen Zeitpunkt, damit ein am selben Tag verschobenes Nachfassen ein neuer Anlass ist.
 */
export const followUpNotifications = (items: readonly FollowUpDue[], databaseID: string): NotificationDraft[] => items.map((it) =>
  draft(["due", it.taskRowID, "follow", String(it.dueMs)], {
    kind: "due", at: fromMs(it.dueMs), key: `row:${it.taskRowID}`, followUpDueMs: it.dueMs,
    title: "Follow-up due", subject: clip(it.title, 120), body: "Check for a reply before you write",
    actor: { kind: "system", name: "Based" }, target: { type: "row", id: it.taskRowID, databaseID },
  }));

const clock = (ms: number) => dateText(ms, { hour: "2-digit", minute: "2-digit" });

/** Termine, die in der nächsten Viertelstunde beginnen oder gerade laufen (ganztägige nicht). */
export function eventNotifications(events: readonly CalendarEvent[], nowMs: number): NotificationDraft[] {
  const out: NotificationDraft[] = [];
  for (const e of events) {
    if (e.allDay || e.startMs - nowMs > EVENT_LEAD_MS || e.endMs <= nowMs || (e.endMs === e.startMs && e.startMs < nowMs - EVENT_LEAD_MS)) continue;
    const mins = Math.round((e.startMs - nowMs) / 60_000);
    out.push(draft(["event", e.id, String(e.startMs)], {
      kind: "event", at: fromMs(Math.min(nowMs, e.startMs)), key: `event:${e.id}`,
      title: mins > 0 ? `Starts at ${clock(e.startMs)}` : `Started at ${clock(e.startMs)}`,
      subject: clip(e.title || "Event", 120), body: clip([e.endMs > e.startMs ? `${clock(e.startMs)} – ${clock(e.endMs)}` : undefined, e.location, e.calendar].filter(Boolean).join(" · ")),
      actor: { kind: "system", name: "Calendar" }, target: { type: "event", id: e.id }, until: fromMs(Math.max(e.endMs, e.startMs + EVENT_LEAD_MS)),
    }));
  }
  return out;
}

// MARK: Anzeige (Zeilen, Filter, Gruppen)

/** Filter im Eingang, in dieser Reihenfolge. Jede Art gehört zu genau einer Gruppe; unbekannte zu „agents“. */
export type InboxCategory = "captures" | "agents" | "approvals" | "routines" | "tasks" | "calendar" | "comments";
export const INBOX_CATEGORIES: readonly { id: InboxCategory; label: string }[] = [
  { id: "captures", label: "Ideas" },
  { id: "approvals", label: "Needs you" },
  { id: "agents", label: "Agents" },
  { id: "routines", label: "Routines" },
  { id: "tasks", label: "Due tasks" },
  { id: "calendar", label: "Calendar" },
  { id: "comments", label: "Comments" },
];

export function inboxCategory(kind: string): InboxCategory {
  switch (kind) {
    case "capture": return "captures";
    case "needsYou": case "taskQuestion": return "approvals";
    case "routineFinished": case "routineFailed": return "routines";
    case "due": return "tasks";
    case "event": return "calendar";
    case "comment": return "comments";
    default: return "agents";
  }
}

/** Kurzes Wort zur Art, steht als Marke an der Zeile. */
export function kindLabel(kind: string): string {
  switch (kind) {
    case "runFinished": return "Agent";
    case "runFailed": return "Failed";
    case "needsYou": return "Approval";
    case "taskQuestion": return "Question";
    case "routineFinished": return "Routine";
    case "routineFailed": return "Failed";
    case "due": return "Task";
    case "event": return "Event";
    case "capture": return "Capture";
    case "ping": return "Ping";
    case "mention": return "Reply";
    case "comment": return "Comment";
    default: return "Update";
  }
}

export interface InboxFilter {
  status?: "all" | "unread";
  /** `"all"` schließt künftige Gruppen ein. */
  categories?: "all" | readonly InboxCategory[];
}

export interface InboxEntry {
  id: string;
  kind: string;
  category: InboxCategory;
  unseen: boolean;
  atMs: number;
  title: string;
  subject?: string;
  body?: string;
  actor?: NotificationData["actor"];
  target?: NotificationTarget;
}

/** Eine Zeile des Eingangs: alle offenen Benachrichtigungen zu einer Entität, die neueste vorn. */
export interface InboxRow {
  /** Gruppenschlüssel (stabil, solange die Zeile besteht). */
  key: string;
  /** Die neueste Benachrichtigung bestimmt Text, Art und Ziel. */
  head: InboxEntry;
  /** Alle der Zeile, neueste zuerst (`items[0] === head`). */
  items: InboxEntry[];
  /** IDs aller Benachrichtigungen der Zeile (für gelesen/erledigt). */
  ids: string[];
  unseen: boolean;
  atMs: number;
  category: InboxCategory;
}

/** Ergebnisse von Agenten sind Markdown; der Eingang zeigt sie als eine Zeile Text, ohne die Zeichen dafür. */
export const withoutMarkdown = (s: string): string => s
  .replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, "$1").replace(/(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
  .replace(/(^|[\s(])([*_])(?=\S)([^*_]+?)(?<=\S)\2(?=$|[\s).,;:!?])/g, "$1$3").replace(/`+([^`]+)`+/g, "$1").replace(/(^|\s)#{1,6}\s+/g, "$1");
const bodyOf = (d: NotificationData) => d.actor?.kind === "agent" && d.body ? withoutMarkdown(d.body) : d.body;

const toItem = (n: Rec<NotificationData>): InboxEntry => ({
  id: n.id, kind: n.data.kind, category: inboxCategory(n.data.kind), unseen: n.data.state === "unseen", atMs: toMs(n.data.at), title: n.data.title,
  ...(n.data.subject ? { subject: n.data.subject } : {}), ...(bodyOf(n.data) ? { body: bodyOf(n.data)! } : {}), ...(n.data.actor ? { actor: n.data.actor } : {}), ...(n.data.target ? { target: n.data.target } : {}),
});

/** Offene Benachrichtigungen als Zeilen je Entität, neueste Zeile zuerst. Filter gelten für die ganze Zeile. */
export function inboxRows(notifications: readonly Rec<NotificationData>[], filter: InboxFilter = {}): InboxRow[] {
  const groups = new Map<string, InboxEntry[]>();
  for (const n of notifications) {
    if (n.data.state === "done") continue;
    const key = n.data.key || n.id;
    const list = groups.get(key);
    if (list) list.push(toItem(n));
    else groups.set(key, [toItem(n)]);
  }
  const cats = filter.categories ?? "all";
  const rows: InboxRow[] = [];
  for (const [key, items] of groups) {
    items.sort((a, b) => b.atMs - a.atMs || (a.id < b.id ? -1 : 1));
    const head = items[0]!;
    const unseen = items.some((i) => i.unseen);
    if (filter.status === "unread" && !unseen) continue;
    if (cats !== "all" && !items.some((i) => cats.includes(i.category))) continue;
    rows.push({ key, head, items, ids: items.map((i) => i.id), unseen, atMs: head.atMs, category: head.category });
  }
  return rows.sort((a, b) => b.atMs - a.atMs || (a.key < b.key ? -1 : 1));
}

/** Ungelesene Zeilen (nicht einzelne Benachrichtigungen) – die Zahl am Leisten-Eintrag. */
export const unreadCount = (notifications: readonly Rec<NotificationData>[]): number => inboxRows(notifications, { status: "unread" }).length;

/** „99+“ ab hundert. */
export const unreadLabel = (n: number): string => (n > 99 ? "99+" : String(n));

/** Überschrift der Datums-Gruppe einer Zeile: Last hour, Earlier today, Yesterday, Last 7 days, Older. */
export function dateBucket(ms: number, nowMs: number): string {
  if (ms > nowMs - 3_600_000) return "Last hour";
  const today = dayStart(nowMs);
  if (ms >= today) return "Earlier today";
  if (ms >= dayStart(nowMs, -1)) return "Yesterday";
  if (ms >= dayStart(nowMs, -7)) return "Last 7 days";
  return "Older";
}

/** „now“, „12 min“, „3 h“, „Yesterday“, „Mon“, „3 Dec“ – die Zeit am Ende der ersten Zeile. */
export function shortAge(ms: number, nowMs: number): string {
  const diff = nowMs - ms;
  if (diff < 60_000) return "now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min`;
  if (ms >= dayStart(nowMs)) return `${Math.floor(diff / 3_600_000)} h`;
  if (ms >= dayStart(nowMs, -1)) return "Yesterday";
  const d = new Date(ms);
  if (ms >= dayStart(nowMs, -6)) return dateText(d, { weekday: "short" });
  return dateText(d, { day: "numeric", month: "short" });
}

/** „Researcher finished · Draft the launch plan“ – Text für Screenreader und Desktop-Hinweis. */
export const rowSummary = (row: InboxRow): string => [row.head.title, row.head.subject].filter(Boolean).join(" · ") + (row.items.length > 1 ? ` (${row.items.length})` : "");
