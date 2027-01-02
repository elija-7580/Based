// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { derivedID, makeRecordID, mentionPlain, type Tx, type WorkspaceStore } from "@based/core";
import { clip, NOTIFICATION_TYPE } from "../inbox/notifications.js";
import { getRecord, listRecords, putRecord, removeRecord, toMs, updateRecord, type Rec } from "./records.js";
import { COMMENT_MAX } from "./taskComments.js";

export const PAGE_COMMENT_TYPE = "pageComment";
export type PageCommentData = Comment;
type Comment = {
  v: 1; pageID: string;
  /** „agent“ seit 02.01.2027: die Antwort auf einen Auftrag im Gespräch (`order`), `name` ist der Name des Agenten. */
  author: "owner" | "user" | "link" | "agent"; name: string; body: string; threadID?: string;
  /** Mitglied, das geschrieben hat (`author: "user"`). Fehlt bei älteren Kommentaren, die dann nur der Besitzer löscht. */
  authorID?: string;
  /** Zuletzt bearbeitet (Swift-Sekunden). */
  editedAt?: number;
  /** Nur am Startkommentar: Gespräch erledigt seit (Swift-Sekunden) und von wem. Fehlt, solange es offen ist. */
  resolvedAt?: number;
  resolvedBy?: string;
  /** Nur am Startkommentar: die Textstelle, um die es geht. Fehlt bei Kommentaren zur ganzen Seite. */
  anchor?: CommentAnchor;
  /** Aus einem anderen Dienst übernommen (agents/importedComments.ts): woher, und die Kennungen dort. `name` und Zeit stammen von dort. */
  source?: { from: "notion"; id: string; discussionID: string };
  /** Nur mit `author: "agent"`: der Auftrag (Kennung des Laufs) und die Nachricht, die er beantwortet. */
  order?: CommentOrder;
};

export interface CommentOrder { id: string; messageID: string }

/** Block, Wortlaut und Anfang (UTF-16) beim Schreiben. Der Seitentext trägt keine Marke; gesucht wird beim Anzeigen. */
export interface CommentAnchor { blockID: string; quote: string; start: number }
export const QUOTE_MAX = 1000;
function readAnchor(value: unknown): CommentAnchor | undefined {
  const a = value as Partial<CommentAnchor> | null;
  if (typeof a !== "object" || a === null || typeof a.blockID !== "string" || !a.blockID || a.blockID.length > 100
    || typeof a.quote !== "string" || !a.quote.trim() || a.quote.length > QUOTE_MAX || !Number.isSafeInteger(a.start) || a.start! < 0) return undefined;
  return { blockID: a.blockID, quote: a.quote, start: a.start! };
}

/** Wer fragt. `canComment` prüft der Aufrufer am aktuellen Recht der Seite, `moderate` darf auch Fremdes löschen. */
export interface CommentViewer { author: Exclude<Comment["author"], "agent">; authorID?: string; name: string; canComment: boolean; moderate: boolean }
export const commentOwner = (canComment = true): CommentViewer => ({ author: "owner", name: "Owner", canComment, moderate: canComment });

/** Über einen Link kommt jeder als derselbe „Guest“, deshalb gehört ein solcher Kommentar niemandem nachweisbar. */
const isAuthor = (c: Comment, who: CommentViewer) => c.author === who.author
  && (who.author === "owner" || (who.author === "user" && who.authorID !== undefined && c.authorID === who.authorID));

function abilities(c: Rec<Comment>, replies: readonly Rec<Comment>[], who: CommentViewer) {
  const own = who.canComment && isAuthor(c.data, who);
  return {
    canEdit: own,
    // Mit dem Startkommentar geht das Gespräch. Antworten anderer nimmt nur mit, wer die Seite verwaltet.
    canDelete: who.canComment && (who.moderate || (own && replies.every((r) => isAuthor(r.data, who)))),
    canResolve: who.canComment && c.data.threadID === undefined,
  };
}

function present(c: Rec<Comment>, replies: readonly Rec<Comment>[], who?: CommentViewer) {
  const { author, name, body, threadID, editedAt, resolvedAt, resolvedBy, anchor, source, order } = c.data;
  return {
    id: c.id, atMs: toMs(c.createdAt), author, name, body, ...(threadID ? { threadID } : {}), ...(anchor ? { anchor } : {}), ...(source ? { from: source.from } : {}), ...(order ? { order: { id: order.id, messageID: order.messageID } } : {}),
    ...(editedAt !== undefined ? { editedAtMs: toMs(editedAt) } : {}),
    ...(resolvedAt !== undefined ? { resolvedAtMs: toMs(resolvedAt), ...(resolvedBy ? { resolvedBy } : {}) } : {}),
    ...(who ? abilities(c, replies, who) : {}),
  };
}

const onPage = (store: WorkspaceStore, pageID: string) => listRecords<Comment>(store, PAGE_COMMENT_TYPE).filter(c => c.data.pageID === pageID).reverse();
const repliesTo = (all: readonly Rec<Comment>[], id: string) => all.filter((c) => c.data.threadID === id);

/**
 * The caller first checks the current page grant. Comments remain outside page content and agent dispatch.
 * Eine Antwort, deren Startkommentar gelöscht ist (auf einem anderen Gerät zur selben Zeit geschrieben), fällt weg.
 */
export function pageDiscussion(store: WorkspaceStore, pageID: string, who?: CommentViewer) {
  const all = onPage(store, pageID);
  const roots = new Set(all.filter((c) => c.data.threadID === undefined).map((c) => c.id));
  return all.filter((c) => c.data.threadID === undefined || roots.has(c.data.threadID)).map((c) => present(c, repliesTo(all, c.id), who));
}

const validBody = (body: unknown): body is string => typeof body === "string" && !!body.trim() && body.length <= COMMENT_MAX;

export function postPageComment(store: WorkspaceStore, pageID: string, who: Pick<CommentViewer, "author" | "authorID" | "name">, body: unknown, threadID?: unknown, at?: unknown, id: string = makeRecordID()) {
  if (!validBody(body)) return;
  const anchor = at === undefined ? undefined : readAnchor(at);
  // Eine Antwort gehört zur Stelle ihres Gesprächs.
  if (at !== undefined && (!anchor || threadID !== undefined)) return;
  let reopen = false;
  if (threadID !== undefined) {
    if (typeof threadID !== "string" || !threadID) return;
    const root = getRecord<Comment>(store, PAGE_COMMENT_TYPE, threadID);
    if (!root || root.data.pageID !== pageID || root.data.threadID !== undefined) return;
    reopen = root.data.resolvedAt !== undefined;
  }
  const data: Comment = { v: 1, pageID, author: who.author, name: who.name, body: body.trim(),
    ...(who.author === "user" && who.authorID ? { authorID: who.authorID } : {}), ...(threadID ? { threadID } : {}), ...(anchor ? { anchor } : {}) };
  store.transact("Page comment", tx => {
    putRecord(store, tx, PAGE_COMMENT_TYPE, id, "", data);
    // Eine Antwort öffnet ein erledigtes Gespräch wieder, sonst läse sie niemand.
    if (reopen) updateRecord<Comment>(tx, PAGE_COMMENT_TYPE, threadID as string, (d) => { delete d.resolvedAt; delete d.resolvedBy; });
  }, { undoable: false });
  return present(getRecord<Comment>(store, PAGE_COMMENT_TYPE, id)!, []);
}

export interface ThreadAnswer { id: string; pageID: string; threadID: string; agentName: string; body: string; order: CommentOrder }

/**
 * Die Antwort eines Agenten in einem offenen Gespräch. Nur der Server ruft das auf (apps/server/src/thread-orders.ts),
 * nachdem er Auftrag und Rechte erneut geprüft hat. Sie ist ein gewöhnlicher Kommentar: Kein Kommentar startet einen Lauf.
 */
export function postThreadAnswer(store: WorkspaceStore, answer: ThreadAnswer): boolean {
  const root = getRecord<Comment>(store, PAGE_COMMENT_TYPE, answer.threadID);
  const body = answer.body.trim().slice(0, COMMENT_MAX);
  if (!body || !root || root.data.pageID !== answer.pageID || root.data.threadID !== undefined || root.data.resolvedAt !== undefined) return false;
  if (getRecord<Comment>(store, PAGE_COMMENT_TYPE, answer.id)) return false;
  const data: Comment = { v: 1, pageID: answer.pageID, author: "agent", name: answer.agentName, body, threadID: answer.threadID, order: { ...answer.order } };
  store.transact("Agent answer", tx => { putRecord(store, tx, PAGE_COMMENT_TYPE, answer.id, "", data); }, { undoable: false });
  return true;
}

export type CommentChange = { body: unknown } | { resolved: boolean } | { remove: true };

/** Kennung der Benachrichtigung zu einem Kommentar (inbox/notifications.ts). */
export const commentNotificationID = (id: string) => derivedID("notification", "comment", id);

/** Bearbeiten, erledigen, löschen. Die Benachrichtigungen dazu ziehen in derselben Transaktion nach. */
export function changePageComment(store: WorkspaceStore, pageID: string, id: string, who: CommentViewer, change: CommentChange): "ok" | "missing" | "forbidden" | "invalid" {
  const all = onPage(store, pageID);
  const c = all.find((x) => x.id === id);
  if (!c) return "missing";
  const replies = repliesTo(all, id);
  const can = abilities(c, replies, who);
  const now = store.now();
  const notice = (tx: Tx, commentID: string, f: (d: Record<string, unknown>) => void) => {
    const nid = commentNotificationID(commentID);
    if (getRecord(store, NOTIFICATION_TYPE, nid)) updateRecord<Record<string, unknown>>(tx, NOTIFICATION_TYPE, nid, f);
  };
  const settle = (d: Record<string, unknown>) => {
    if (d.state === "done") return;
    d.prev = d.state === "unseen" ? "unseen" : "seen"; d.state = "done"; d.doneAt = now; d.resolved = true;
  };
  if ("remove" in change) {
    if (!can.canDelete) return "forbidden";
    store.transact("Delete comment", (tx) => {
      for (const x of [c, ...replies]) { notice(tx, x.id, settle); removeRecord(tx, x.id); }
    });
    return "ok";
  }
  if ("resolved" in change) {
    if (!can.canResolve) return "forbidden";
    if ((c.data.resolvedAt !== undefined) === change.resolved) return "ok";
    store.transact(change.resolved ? "Resolve comments" : "Reopen comments", (tx) => {
      updateRecord<Comment>(tx, PAGE_COMMENT_TYPE, id, (d) => {
        if (change.resolved) { d.resolvedAt = now; d.resolvedBy = who.name; } else { delete d.resolvedAt; delete d.resolvedBy; }
      });
      // Nur was der Besitzer selbst erledigt, ist auch in seinem Eingang erledigt.
      if (change.resolved && who.author === "owner") for (const x of [c, ...replies]) notice(tx, x.id, settle);
    });
    return "ok";
  }
  if (!can.canEdit) return "forbidden";
  const body = change.body;
  if (!validBody(body)) return "invalid";
  const text = body.trim();
  if (text === c.data.body) return "ok";
  store.transact("Edit comment", (tx) => {
    updateRecord<Comment>(tx, PAGE_COMMENT_TYPE, id, (d) => { d.body = text; d.editedAt = now; });
    notice(tx, id, (d) => { d.body = clip(mentionPlain(text)); });
  }, { undoable: false });
  return "ok";
}
