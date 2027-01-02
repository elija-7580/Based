// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eingang auf dem WorkspaceStore: Benachrichtigungen und Vorschläge („For you“) als Records, dazu ein Record mit den
// Einstellungen. `sync` gleicht den Eingang mit dem Workspace ab (neue Anlässe anlegen, Vergangenes von selbst
// erledigen, Altes nach 30 Tagen entfernen) – jede App und der Server dürfen das beliebig oft tun: derselbe Anlass
// hat dieselbe ID, nichts entsteht doppelt. Jede Methode schreibt in höchstens einer Transaktion, ohne Undo-Schritt.
import { constant, from } from "../agents/brief.js";
import type { WorkspaceStore } from "@based/core";
import { derivedID, isGeneratedVoiceTitle, isTrashed, makeRecordID, plainText, WORKSPACE_TASKS_DATABASE_ID } from "@based/core";
import { PAGE_COMMENT_TYPE, type PageCommentData } from "../agents/pageComments.js";
import { COMMENT_TYPE, type CommentData } from "../agents/taskComments.js";
import type { CalendarEvent } from "../calendar/ics.js";
import { dueItems } from "../home/due.js";
import { dataOf, fromMs, getRecord, MAIN_AGENT_ID, putRecord, recOf, removeRecord, RUN_TYPE, toMs, updateRecord, type Rec, type RunData } from "../agents/records.js";
import type { AgentStore } from "../agents/store.js";
import { agentName as agentNameOf } from "../agents/squads.js";
import { followReminders, type FollowReminder } from "../memory/commitments.js";
import {
  inboxCategory, dueNotifications, dueNotifyWindow, DUE_NOTIFY_MAX, eventNotifications, commentNotifications, followUpNotifications, mentionNotifications, NOTIFICATION_BODY_MAX, NOTIFICATION_RETENTION_MS, NOTIFICATION_TYPE, runNotifications, STANDING_KINDS, taskNotifications,
  type InboxCategory, type NotificationData, type NotificationDraft,
} from "./notifications.js";
import {
  canonicalWhen, declinedRoutine, declinedRoutines, isStandingRule, isWaiting, ROUTINE_SUGGESTION_EXPIRES_MS, ROUTINE_SUGGESTIONS_PER_HOUR, sameRoutine, suggestableWhen, visibleText, REFRESH_EVERY_MS, ruleSuggestions, SUGGESTION_BRIEF, SUGGESTION_SUMMARY_MAX, SUGGESTION_TITLE_MAX, SUGGESTION_TYPE, SUGGESTIONS_NEW_PER_HOUR, SUGGESTIONS_OPEN_MAX, UNDO_WITHIN_MS,
  type RuleInput, type SuggestionAbout, type SuggestionData, type SuggestionDraft,
} from "./suggestions.js";

export const INBOX_PREFS_TYPE = "inboxPrefs";

/** Meldungen, die ein stumm geschalteter Agent nicht auslöst: beendet oder gescheitert (Läufe und Routinen). */
const QUIET_KINDS = new Set(["runFinished", "runFailed", "routineFinished", "routineFailed"]);
export function agentMuted(n: Pick<NotificationData, "kind" | "actor">, mutedAgents: ReadonlySet<string>): boolean {
  if (!mutedAgents.size || !QUIET_KINDS.has(n.kind) || n.actor?.kind !== "agent") return false;
  return mutedAgents.has(n.actor.id ?? MAIN_AGENT_ID);
}

/** Das Nachfassen meldet sich nur, wenn die Aufgabe nicht schon als fällig im Eingang steht oder dort abgehakt wurde, als es fällig war. */
function newFollowUps(reminders: readonly FollowReminder[], rowDue: readonly NotificationDraft[], have: ReadonlyMap<string, Rec<NotificationData>>, fromMsIncl: number): NotificationDraft[] {
  const dueOf = new Map(rowDue.map((d) => [d.data.target?.id, d.id]));
  const covered = (r: FollowReminder): boolean => {
    const id = dueOf.get(r.taskRowID);
    if (!id) return false;
    const n = have.get(id)?.data;
    return !n || n.state !== "done" || (!n.resolved && toMs(n.doneAt ?? n.at) >= r.dueMs);
  };
  const fresh = reminders.filter((r) => r.due && r.dueMs >= fromMsIncl && !covered(r)).slice(0, DUE_NOTIFY_MAX);
  return followUpNotifications(fresh, WORKSPACE_TASKS_DATABASE_ID);
}

/** Feste ID je Workspace: zwei Geräte legen denselben Record an, Sync führt zusammen. */
export const INBOX_PREFS_ID = "00000000-0000-4000-8000-0000001b0c57";

export interface InboxPrefs {
  v: 1;
  /** Gruppen, für die keine Benachrichtigung entsteht. */
  muted?: InboxCategory[];
  /**
   * Agenten, deren „fertig“ und „gescheitert“ sich nicht melden (11.12.2026, Vorbild Orca: Stumm je Arbeitsbereich).
   * „Braucht dich“ meldet sich trotzdem – eine Freigabe darf nie still liegen bleiben.
   */
  mutedAgents?: string[];
  /** Wann zuletzt Vorschläge von einem Agenten angefordert wurden (Swift-Sekunden). */
  refreshedAt?: number;
  /** Der Lauf dazu. */
  refreshRunID?: string;
  [key: string]: unknown;
}

export interface InboxSnapshot {
  /** Offene Benachrichtigungen und die in den letzten 24 Stunden erledigten (für Undo), neueste zuerst. */
  notifications: Rec<NotificationData>[];
  /** Vorschläge, die warten, und die in den letzten 24 Stunden erledigten oder verworfenen. */
  suggestions: Rec<SuggestionData>[];
  inboxPrefs: InboxPrefs;
}

export interface InboxSyncExtra {
  /** Termine (heute und die nächsten Stunden) aus den verbundenen Kalendern; nur die App kennt sie. */
  events?: readonly CalendarEvent[];
  routineIdeas?: RuleInput["routineIdeas"];
}

export interface PingInput {
  body: string;
  title?: string;
  /** Seite, um die es geht. */
  pageID?: string;
  /** Name des Agenten, der sich meldet. */
  agent?: string;
}

export interface SuggestionInput {
  kind: "entity" | "prompt" | "routine";
  title: string;
  summary?: string;
  importance?: number;
  action?: string;
  about?: SuggestionAbout[];
  topic?: string;
  prompt?: string;
  sends?: string;
  when?: string;
}

/** Wie viele Pings ein Workspace je Stunde annimmt, und wie lange derselbe Text als Wiederholung gilt. */
export const PINGS_PER_HOUR = 60;
export const PING_DEDUP_MS = 10 * 60_000;
const SNAPSHOT_DONE_MS = 24 * 3_600_000;
const SNAPSHOT_MAX = 300;
const SWEEP_MAX = 50;
/** So viele abgelehnte Automationen merkt sich der Workspace (die jüngsten). */
export const DECLINED_ROUTINES_KEPT = 200;

const one = (s: string, max: number) => {
  const t = visibleText(s).replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
};

export class InboxStore {
  constructor(readonly store: WorkspaceStore, private readonly agents: AgentStore, private readonly nowMs: () => number = () => Date.now()) {}

  // MARK: Lesen

  private scan(): { notifications: Rec<NotificationData>[]; suggestions: Rec<SuggestionData>[]; replies: Rec<CommentData>[]; comments: Rec<PageCommentData>[] } {
    const notifications: Rec<NotificationData>[] = [], suggestions: Rec<SuggestionData>[] = [], replies: Rec<CommentData>[] = [], comments: Rec<PageCommentData>[] = [];
    for (const id of this.store.children("w")) {
      const b = this.store.blocks.get(id);
      if (!b) continue;
      if (b.type === NOTIFICATION_TYPE) { const d = dataOf<NotificationData>(b, NOTIFICATION_TYPE); if (d) notifications.push(recOf(b, d)); }
      else if (b.type === SUGGESTION_TYPE) { const d = dataOf<SuggestionData>(b, SUGGESTION_TYPE); if (d) suggestions.push(recOf(b, d)); }
      // Antworten von Agenten auf @Erwähnungen (gleicher Durchgang, kein zweiter Scan der Wurzel)
      else if (b.type === COMMENT_TYPE) { const d = dataOf<CommentData>(b, COMMENT_TYPE); if (d && typeof d.runID === "string" && d.author !== "me") replies.push(recOf(b, d)); }
      else if (b.type === PAGE_COMMENT_TYPE) { const d = dataOf<PageCommentData>(b, PAGE_COMMENT_TYPE); if (d && d.author !== "owner" && d.source === undefined) comments.push(recOf(b, d)); }
    }
    notifications.sort((a, b) => b.data.at - a.data.at || (a.id < b.id ? -1 : 1));
    suggestions.sort((a, b) => b.data.importance - a.data.importance || b.data.createdAt - a.data.createdAt || (a.id < b.id ? -1 : 1));
    return { notifications, suggestions, replies, comments };
  }

  notifications(): Rec<NotificationData>[] { return this.scan().notifications; }
  suggestions(): Rec<SuggestionData>[] { return this.scan().suggestions; }

  prefs(): InboxPrefs {
    return getRecord<InboxPrefs>(this.store, INBOX_PREFS_TYPE, INBOX_PREFS_ID)?.data ?? { v: 1 };
  }

  private savePrefs(f: (d: InboxPrefs) => void) {
    this.store.transact("Inbox settings", (tx) => {
      if (!getRecord<InboxPrefs>(this.store, INBOX_PREFS_TYPE, INBOX_PREFS_ID)) {
        const d: InboxPrefs = { v: 1 };
        f(d);
        putRecord(this.store, tx, INBOX_PREFS_TYPE, INBOX_PREFS_ID, "", d);
      } else updateRecord<InboxPrefs>(tx, INBOX_PREFS_TYPE, INBOX_PREFS_ID, f);
    }, { undoable: false });
  }

  /**
   * Eine Sprachnotiz heißt nach der Spracherkennung nach dem Gesagten; ihre Quittung trägt noch „Voice note — …“.
   * Für die Anzeige gilt der Titel der Seite (der Record bleibt, wie er ist), damit man die Notizen im Eingang
   * auseinanderhalten kann.
   */
  private named(n: Rec<NotificationData>): Rec<NotificationData> {
    const d = n.data;
    if (d.kind !== "capture" || d.target?.type !== "page" || !isGeneratedVoiceTitle(d.title)) return n;
    this.lent.add(d.target.id);
    const title = plainText(this.store.blocks.get(d.target.id)?.text).trim();
    return title && title !== d.title ? { ...n, data: { ...d, title } } : n;
  }

  /** Seiten, deren Titel im letzten Stand eine Quittung benannt hat (oder benennen wird). */
  private lent = new Set<string>();

  /** Ändert sich diese Seite, braucht der Eingang einen neuen Stand: ihr Titel steht auf einer Quittung. */
  showsTitleOf(pageID: string) { return this.lent.has(pageID); }

  snapshot(): InboxSnapshot {
    const { notifications, suggestions } = this.scan();
    this.lent.clear();
    const recent = fromMs(this.nowMs() - SNAPSHOT_DONE_MS);
    return {
      notifications: notifications.filter((n) => n.data.state !== "done" || (!n.data.resolved && (n.data.doneAt ?? 0) > recent)).slice(0, SNAPSHOT_MAX).map((n) => this.named(n)),
      suggestions: suggestions.filter((s) => isWaiting(s.data) || ((s.data.status === "done" || s.data.status === "dismissed") && s.data.stateChangedAt > recent)).slice(0, SNAPSHOT_MAX),
      inboxPrefs: this.prefs(),
    };
  }

  // MARK: Abgleich

  /**
   * Eingang mit dem Workspace abgleichen. Gibt zurück, was neu angelegt wurde (für Desktop-Hinweise). Ohne `events`
   * bleiben Termin-Benachrichtigungen und Termin-Vorschläge, wie sie sind.
   */
  sync(extra: InboxSyncExtra = {}): { created: Rec<NotificationData>[] } {
    const now = this.nowMs(), nowSwift = fromMs(now);
    const { notifications, suggestions, replies, comments } = this.scan();
    const muted = new Set(this.prefs().muted ?? []);
    const quiet = new Set(this.prefs().mutedAgents ?? []);
    const runs = this.agents.runs(), tasks = this.agents.tasks(), schedules = this.agents.schedules();
    // Namen einmal lesen: `AgentStore.agentName` liest die Workspace-Wurzel je Aufruf, hier wird es je Lauf gefragt
    // (12.12.2026, Messung: 2,4 s bei 10.000 Records, quadratisch).
    const profiles = this.agents.agents();
    const agentName = (id: string) => agentNameOf(id, profiles);
    const window = dueNotifyWindow(now);
    const due = dueItems(this.store, window.fromMs, window.toMs, 200);

    const rowDue = dueNotifications(due, now);
    // Nur die Person, der der Workspace gehört, kennt den Stand ihrer Nachfassen. Andere lassen die Einträge stehen.
    const reminders = followReminders(this.store, now);

    const drafts: NotificationDraft[] = [
      ...runNotifications({ runs, agentName, routineName: (id) => schedules.find((s) => s.id === id)?.name || undefined }, now),
      ...taskNotifications(tasks),
      ...rowDue,
      ...mentionNotifications(replies.map((c) => ({
        id: c.id, rowID: c.data.rowID, author: c.data.author, runID: c.data.runID!, at: c.createdAt, body: c.data.body,
        authorName: c.data.author.startsWith("squad:") ? this.agents.squads().find((q) => q.id === c.data.author.slice(6))?.name ?? "Removed squad" : agentName(c.data.author.replace(/^agent:/, "")),
        taskTitle: plainText(this.store.blocks.get(c.data.rowID)?.text),
      })), now),
      ...commentNotifications(comments.flatMap((c) => {
        const page = this.store.blocks.get(c.data.pageID);
        return page && !isTrashed(this.store, page.id) ? [{ id: c.id, at: c.createdAt, ...c.data, pageTitle: plainText(page.text),
          blockID: (c.data.anchor ?? (c.data.threadID ? getRecord<PageCommentData>(this.store, PAGE_COMMENT_TYPE, c.data.threadID)?.data.anchor : undefined))?.blockID }] : [];
      }), now),
      ...(extra.events ? eventNotifications(extra.events, now) : []),
    ];
    const have = new Map(notifications.map((n) => [n.id, n]));
    // Ein gezeigtes Nachfassen bleibt auch in den Ruhezeiten stehen, bis Antwort, Pause, neue Zeit oder Ende es erledigen.
    const waiting = followUpNotifications(reminders ?? [], WORKSPACE_TASKS_DATABASE_ID);
    const wanted = new Set([...drafts, ...waiting].map((d) => d.id));
    const create = [...drafts, ...newFollowUps(reminders ?? [], rowDue, have, window.fromMs)].filter((d) => !have.has(d.id) && !this.store.blocks.has(d.id) && !muted.has(inboxCategory(d.data.kind)) && !agentMuted(d.data, quiet));
    const resolve = notifications.filter((n) => n.data.state !== "done" && (
      (STANDING_KINDS.has(n.data.kind) && !wanted.has(n.id) && (n.data.followUpDueMs === undefined || reminders !== undefined)) || (n.data.until !== undefined && n.data.until < nowSwift)
    ));
    const oldN = notifications.filter((n) => n.data.state === "done" && toMs(n.data.doneAt ?? n.data.at) < now - NOTIFICATION_RETENTION_MS).slice(0, SWEEP_MAX);

    // Vorschläge
    const sDrafts = ruleSuggestions({ due, runs, tasks, schedules, agentName, ...(extra.events ? { events: extra.events } : {}), ...(extra.routineIdeas ? { routineIdeas: extra.routineIdeas } : {}) }, now);
    const sWanted = new Set(sDrafts.map((d) => d.id));
    const sHave = new Map(suggestions.map((s) => [s.id, s]));
    let open = suggestions.filter((s) => isWaiting(s.data)).length;
    const sCreate: SuggestionDraft[] = [];
    for (const d of [...sDrafts].sort((a, b) => b.data.importance - a.data.importance)) {
      if (sHave.has(d.id) || this.store.blocks.has(d.id) || open >= SUGGESTIONS_OPEN_MAX) continue;
      sCreate.push(d);
      open++;
    }
    const sResolve = suggestions.filter((s) => {
      const d = s.data;
      // Eine vorbereitete Automation, die niemand beantwortet, verfällt; sonst blockiert sie die 30 offenen Plätze.
      if (d.status === "open" && d.source === "agent" && d.kind === "routine") return toMs(d.createdAt) < now - ROUTINE_SUGGESTION_EXPIRES_MS;
      if (d.status !== "open" || d.source !== "rules") return false;
      if (d.kind === "routine") return !!d.routine && schedules.some((x) => x.name === d.routine!.name);
      if (!isStandingRule(d) || sWanted.has(s.id)) return false;
      // Termine kennt nur die App: ohne Liste nichts aufräumen.
      return d.about?.[0]?.type !== "event" || extra.events !== undefined;
    });
    const settle: { id: string; status: "done" | "failed" | "open"; report?: string }[] = [];
    for (const s of suggestions) {
      if (s.data.status !== "running" || !s.data.runID) continue;
      const run = runs.find((r) => r.id === s.data.runID);
      if (!run || run.data.status === "cancelled") settle.push({ id: s.id, status: "open" });
      else if (run.data.status === "done") settle.push({ id: s.id, status: "done", ...(run.data.result ? { report: one(run.data.result, SUGGESTION_SUMMARY_MAX) } : {}) });
      else if (run.data.status === "failed") settle.push({ id: s.id, status: "failed" });
    }
    // Abgelehnte Automationen bleiben stehen: sie sind das Gedächtnis dafür, dass sie nicht noch einmal vorgeschlagen werden.
    // Eingeschaltete bleiben, solange ihre Routine lebt: Wird sie später gelöscht, ist das ein Nein und braucht den Record.
    const live = new Set(schedules.map((x) => x.id));
    const declinedKept = new Set(declinedRoutines(suggestions, live).slice(0, DECLINED_ROUTINES_KEPT).map((s) => s.id));
    const turnedOn = (d: SuggestionData) => d.source === "agent" && d.status === "done" && d.scheduleID !== undefined && live.has(d.scheduleID);
    const oldS = suggestions.filter((s) => !isWaiting(s.data) && !declinedKept.has(s.id) && !turnedOn(s.data) && toMs(s.data.stateChangedAt) < now - NOTIFICATION_RETENTION_MS).slice(0, SWEEP_MAX);

    if (create.length + resolve.length + oldN.length + sCreate.length + sResolve.length + settle.length + oldS.length === 0) return { created: [] };
    this.store.transact("Inbox", (tx) => {
      for (const d of create) putRecord(this.store, tx, NOTIFICATION_TYPE, d.id, "", d.data);
      for (const n of resolve) updateRecord<NotificationData>(tx, NOTIFICATION_TYPE, n.id, (d) => { d.prev = d.state === "unseen" ? "unseen" : "seen"; d.state = "done"; d.doneAt = nowSwift; d.resolved = true; });
      for (const n of oldN) removeRecord(tx, n.id);
      for (const d of sCreate) putRecord(this.store, tx, SUGGESTION_TYPE, d.id, d.data.title, { ...d.data, v: 1, status: "open", createdAt: nowSwift, stateChangedAt: nowSwift } satisfies SuggestionData);
      for (const s of sResolve) updateRecord<SuggestionData>(tx, SUGGESTION_TYPE, s.id, (d) => { d.status = "resolved"; d.stateChangedAt = nowSwift; });
      for (const s of settle) updateRecord<SuggestionData>(tx, SUGGESTION_TYPE, s.id, (d) => { d.status = s.status; d.stateChangedAt = nowSwift; if (s.report) d.report = s.report; });
      for (const s of oldS) removeRecord(tx, s.id);
    }, { undoable: false });
    return { created: create.map((d) => getRecord<NotificationData>(this.store, NOTIFICATION_TYPE, d.id)).filter((r): r is Rec<NotificationData> => !!r) };
  }

  // MARK: Benachrichtigungen

  private eachNotification(ids: readonly string[], name: string, f: (d: NotificationData) => boolean | void): string[] {
    const hit = ids.filter((id) => getRecord<NotificationData>(this.store, NOTIFICATION_TYPE, id));
    if (!hit.length) return [];
    const changed: string[] = [];
    this.store.transact(name, (tx) => {
      for (const id of hit) updateRecord<NotificationData>(tx, NOTIFICATION_TYPE, id, (d) => { if (f(d) !== false) changed.push(id); });
    }, { undoable: false });
    return changed;
  }

  /** Gelesen (unseen → seen). */
  seen(ids: readonly string[]): string[] {
    const unseen = ids.filter((id) => getRecord<NotificationData>(this.store, NOTIFICATION_TYPE, id)?.data.state === "unseen");
    return this.eachNotification(unseen, "Read", (d) => { d.state = "seen"; });
  }

  /** Erledigt: raus aus dem Eingang. Gibt die geänderten IDs zurück – das ist die Quittung für `undo`. */
  done(ids: readonly string[]): string[] {
    const at = fromMs(this.nowMs());
    const active = ids.filter((id) => { const s = getRecord<NotificationData>(this.store, NOTIFICATION_TYPE, id)?.data.state; return s === "unseen" || s === "seen"; });
    return this.eachNotification(active, "Done", (d) => { d.prev = d.state === "unseen" ? "unseen" : "seen"; d.state = "done"; d.doneAt = at; delete d.resolved; });
  }

  /** „Done“ zurücknehmen: der Stand davor (was inzwischen von selbst erledigt wäre, räumt der nächste Abgleich wieder). */
  undo(ids: readonly string[]): string[] {
    const doneIDs = ids.filter((id) => getRecord<NotificationData>(this.store, NOTIFICATION_TYPE, id)?.data.state === "done");
    return this.eachNotification(doneIDs, "Undo", (d) => { d.state = d.prev ?? "seen"; delete d.prev; delete d.doneAt; delete d.resolved; });
  }

  /** Mehrere auf einmal erledigen: alles Offene, wahlweise in einem Zeitraum, wahlweise nur Ungelesenes oder nur bestimmte Gruppen. */
  clear(scope: { sinceMs?: number; beforeMs?: number; unreadOnly?: boolean; categories?: readonly InboxCategory[]; /** Bleiben stehen (offene Freigaben). */ keep?: readonly string[] } = {}): string[] {
    const ids = this.notifications().filter((n) => {
      const at = toMs(n.data.at);
      return n.data.state !== "done" && !scope.keep?.includes(n.id) && (scope.beforeMs === undefined || at <= scope.beforeMs) && (scope.sinceMs === undefined || at >= scope.sinceMs) && (!scope.unreadOnly || n.data.state === "unseen") && (!scope.categories || scope.categories.includes(inboxCategory(n.data.kind)));
    }).map((n) => n.id);
    return this.done(ids);
  }

  setMuted(categories: readonly InboxCategory[]) {
    this.savePrefs((d) => {
      if (categories.length) d.muted = [...new Set(categories)];
      else delete d.muted;
    });
  }

  /** Einen Agenten stumm schalten oder wieder hören (nur „fertig“/„gescheitert“, siehe `mutedAgents`). */
  setAgentMuted(agentID: string, muted: boolean) {
    this.savePrefs((d) => {
      const next = new Set(d.mutedAgents ?? []);
      if (muted) next.add(agentID); else next.delete(agentID);
      if (next.size) d.mutedAgents = [...next].sort();
      else delete d.mutedAgents;
    });
  }

  /** Ein Agent meldet sich von selbst (Werkzeug `notify_user`). Derselbe Text binnen zehn Minuten zählt als derselbe Ping. */
  ping(input: PingInput): Rec<NotificationData> {
    const body = one(input.body, NOTIFICATION_BODY_MAX);
    if (!body) throw new Error("Say what the notification should tell.");
    const now = this.nowMs();
    const pings = this.notifications().filter((n) => n.data.kind === "ping" && toMs(n.data.at) > now - 3_600_000);
    const same = pings.find((n) => n.data.body === body && toMs(n.data.at) > now - PING_DEDUP_MS);
    if (same) return same;
    if (pings.length >= PINGS_PER_HOUR) throw new Error("Too many notifications in the last hour. Try again later.");
    if (input.pageID && !this.store.blocks.has(input.pageID)) throw new Error(`No page with id ${input.pageID}.`);
    const who = input.agent?.trim() || "An agent";
    const id = makeRecordID();
    const data: NotificationData = {
      v: 1, kind: "ping", state: "unseen", at: fromMs(now), key: input.pageID ? `page:${input.pageID}` : `ping:${id}`,
      title: input.title ? one(input.title, 120) : `${who} pinged you`, body, actor: { kind: "agent", name: who },
      ...(input.pageID ? { target: { type: "page", id: input.pageID } } : {}),
    };
    this.store.transact("Notification", (tx) => putRecord(this.store, tx, NOTIFICATION_TYPE, id, "", data), { undoable: false });
    return getRecord<NotificationData>(this.store, NOTIFICATION_TYPE, id)!;
  }

  // MARK: Vorschläge

  private suggestion(id: string): Rec<SuggestionData> {
    const s = getRecord<SuggestionData>(this.store, SUGGESTION_TYPE, id);
    if (!s) throw new Error("This suggestion no longer exists.");
    return s;
  }

  private setSuggestion(id: string, f: (d: SuggestionData) => void): Rec<SuggestionData> {
    const at = fromMs(this.nowMs());
    this.store.transact("Suggestion", (tx) => updateRecord<SuggestionData>(tx, SUGGESTION_TYPE, id, (d) => { const before = d.status; f(d); if (d.status !== before) d.stateChangedAt = at; }), { undoable: false });
    return this.suggestion(id);
  }

  /** Vorschlag eines Agenten ablegen (höchstens 30 offene, 12 neue je Stunde). */
  addSuggestion(input: SuggestionInput): Rec<SuggestionData> {
    const title = one(input.title, SUGGESTION_TITLE_MAX);
    if (!title) throw new Error("Give the suggestion a title.");
    const all = this.suggestions();
    const now = this.nowMs();
    const dup = all.find((s) => isWaiting(s.data) && s.data.title.toLowerCase() === title.toLowerCase());
    if (dup) return dup;
    if (all.filter((s) => isWaiting(s.data)).length >= SUGGESTIONS_OPEN_MAX) throw new Error(`There are already ${SUGGESTIONS_OPEN_MAX} open suggestions. Nothing added.`);
    if (all.filter((s) => s.data.source === "agent" && toMs(s.data.createdAt) > now - 3_600_000).length >= SUGGESTIONS_NEW_PER_HOUR) throw new Error("Enough new suggestions for this hour. Nothing added.");
    if (input.kind === "prompt" && !input.prompt?.trim()) throw new Error("A prompt suggestion needs the instructions for the agent (prompt).");
    if (input.kind === "routine" && (!input.prompt?.trim() || !input.when?.trim())) throw new Error("A routine suggestion needs when and prompt.");
    let routine: { name: string; when: string; prompt: string } | undefined;
    if (input.kind === "routine") {
      const when = suggestableWhen(input.when!), prompt = visibleText(input.prompt!);
      if (!prompt) throw new Error("A routine suggestion needs when and prompt.");
      if (!when) throw new Error(`A suggested routine runs at a fixed time. Use “daily 07:30”, “weekdays 18:00”, “weekly mon,thu 09:00”, “monthly 1 08:00” or “every 2d 08:00”, not “${one(input.when!, 40)}”.`);
      const r = routine = { name: title, when, prompt };
      const schedules = this.agents.schedules();
      if (declinedRoutine(all, r, new Set(schedules.map((x) => x.id)))) throw new Error("The user declined this routine before. It is not suggested again.");
      if (schedules.some((x) => sameRoutine({ name: x.name, prompt: x.data.prompt }, r))) throw new Error("This routine already exists. Nothing added.");
      const open = all.find((s) => isWaiting(s.data) && s.data.kind === "routine" && !!s.data.routine && sameRoutine(s.data.routine, r));
      if (open) return open;
      if (all.filter((s) => s.data.source === "agent" && s.data.kind === "routine" && toMs(s.data.createdAt) > now - 3_600_000).length >= ROUTINE_SUGGESTIONS_PER_HOUR) throw new Error(`At most ${ROUTINE_SUGGESTIONS_PER_HOUR} routine suggestions per hour. Nothing added.`);
    }
    const about = (input.about ?? []).slice(0, 5);
    for (const a of about) if ((a.type === "page" || a.type === "row") && !this.store.blocks.has(a.id)) throw new Error(`No page or row with id ${a.id}.`);
    const topic = input.topic?.trim();
    const at = fromMs(now);
    const data: SuggestionData = {
      v: 1, kind: input.kind, status: "open", source: "agent", title, importance: Math.max(0, Math.min(100, Math.round(input.importance ?? 50))), createdAt: at, stateChangedAt: at,
      ...(input.summary?.trim() ? { summary: one(input.summary, SUGGESTION_SUMMARY_MAX) } : {}),
      ...(input.kind === "entity" ? { action: input.action ?? "review" } : {}),
      ...(about.length ? { about } : {}),
      ...(topic ? { topic: { key: "area:" + topic.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""), name: one(topic, 40) } } : {}),
      ...(input.kind === "prompt" ? { prompt: visibleText(input.prompt!), sends: one(input.sends?.trim() || "Runs in the background. Changes to your pages still ask first.", 200) } : {}),
      ...(routine ? { routine } : {}),
    };
    const id = makeRecordID();
    this.store.transact("Suggestion", (tx) => putRecord(this.store, tx, SUGGESTION_TYPE, id, title, data), { undoable: false });
    return this.suggestion(id);
  }

  /** `prompt`: den Lauf starten (der Klick ist die Zustimmung). */
  runSuggestion(id: string): Rec<SuggestionData> {
    const s = this.suggestion(id);
    if (s.data.kind !== "prompt" || !s.data.prompt) throw new Error("This suggestion has nothing to run.");
    if (s.data.status === "running") return s;
    const run = this.agents.assign({ agentID: MAIN_AGENT_ID }, from(id, s.data.prompt));
    return this.setSuggestion(id, (d) => { d.status = "running"; d.runID = run.id; delete d.report; });
  }

  /** Laufenden Vorschlag anhalten: der Lauf wird abgebrochen, der Vorschlag wartet wieder. */
  stopSuggestion(id: string): Rec<SuggestionData> {
    const s = this.suggestion(id);
    if (s.data.status !== "running") return s;
    if (s.data.runID && getRecord<RunData>(this.store, RUN_TYPE, s.data.runID)) this.agents.updateRun(s.data.runID, { status: "cancelled" });
    return this.setSuggestion(id, (d) => { d.status = "open"; });
  }

  /**
   * `routine`: als Zeitplan anlegen, nur aus einem offenen Vorschlag. Die ID des Zeitplans folgt aus dem Vorschlag und
   * seinem Stand: Ein zweiter Klick auf einem anderen Gerät trifft denselben Record, nach „Undo“ entsteht ein neuer.
   * `timeZone`: die Zone, die in der Freigabe stand.
   */
  turnOn(id: string, timeZone?: string): Rec<SuggestionData> {
    const s = this.suggestion(id);
    if (s.data.kind !== "routine" || !s.data.routine) throw new Error("This suggestion is not a routine.");
    if (s.data.status === "done" && s.data.scheduleID) return s;
    if (!isWaiting(s.data)) throw new Error("This suggestion is no longer open. Nothing was turned on.");
    const r = s.data.routine, when = canonicalWhen(r.when) ?? r.when;
    const scheduleID = derivedID("suggestion-routine", s.id, String(s.data.stateChangedAt));
    const schedule = this.agents.schedules().find((x) => x.id === scheduleID)
      ?? this.agents.createSchedule(r.name, when, visibleText(r.prompt), { id: scheduleID, ...(timeZone ? { timeZone } : {}) });
    return this.setSuggestion(id, (d) => { d.prev = d.status; d.status = "done"; d.scheduleID = schedule.id; d.report = `Routine turned on · ${when}`; });
  }

  /** Vom Menschen erledigt bzw. verworfen (Undo binnen fünf Minuten). Ein laufender Vorschlag wird dabei angehalten. */
  settleSuggestion(id: string, as: "done" | "dismissed", by?: "agent"): Rec<SuggestionData> {
    let s = this.suggestion(id);
    if (s.data.status === "running") s = this.stopSuggestion(id);
    if (!isWaiting(s.data)) return s;
    return this.setSuggestion(id, (d) => { d.prev = d.status; d.status = as; if (as === "dismissed" && by) d.dismissedBy = by; else delete d.dismissedBy; });
  }

  /** `entity` geöffnet: ansehen und nachfassen sind damit erledigt; eine Antwort bleibt offen, bis sie gegeben ist. */
  openedSuggestion(id: string): Rec<SuggestionData> {
    const s = this.suggestion(id);
    if (s.data.kind !== "entity" || s.data.action === "reply" || s.data.status !== "open") return s;
    return this.setSuggestion(id, (d) => { d.prev = d.status; d.status = "done"; });
  }

  undoSuggestion(id: string): Rec<SuggestionData> {
    const s = this.suggestion(id);
    if ((s.data.status !== "done" && s.data.status !== "dismissed") || s.data.prev === undefined) return s;
    if (toMs(s.data.stateChangedAt) < this.nowMs() - UNDO_WITHIN_MS) throw new Error("This can no longer be undone.");
    if (s.data.scheduleID) this.agents.deleteSchedule(s.data.scheduleID);
    return this.setSuggestion(id, (d) => { d.status = d.prev === "failed" ? "failed" : "open"; delete d.prev; delete d.scheduleID; if (d.kind === "routine") delete d.report; });
  }

  /** Wann „Refresh“ wieder geht (ms), oder 0. */
  refreshWaitMs(): number {
    const at = this.prefs().refreshedAt;
    return at === undefined ? 0 : Math.max(0, toMs(at) + REFRESH_EVERY_MS - this.nowMs());
  }

  /**
   * Vorschläge von einem Agenten erzeugen lassen: ein wartender Lauf des Hauptagenten mit festem Auftrag, höchstens
   * einmal je Stunde. Der Lauf trägt `purpose`, damit er sich nicht selbst als Benachrichtigung meldet.
   */
  requestRefresh(): Rec<RunData> {
    if (this.refreshWaitMs() > 0) throw new Error("Suggestions can be refreshed once an hour.");
    const run = this.agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Refresh suggestions", instructions: constant(SUGGESTION_BRIEF), purpose: "suggestions" });
    const at = fromMs(this.nowMs());
    this.savePrefs((d) => { d.refreshedAt = at; d.refreshRunID = run.id; });
    return run;
  }
}

/** Gehört ein Block-Typ zum Eingang? (für das Beobachten von Änderungen) */
export const INBOX_RECORD_TYPES: ReadonlySet<string> = new Set([NOTIFICATION_TYPE, SUGGESTION_TYPE, INBOX_PREFS_TYPE]);
