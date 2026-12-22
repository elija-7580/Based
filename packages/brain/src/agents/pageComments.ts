// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { makeRecordID, type WorkspaceStore } from "@based/core";
import { getRecord, listRecords, putRecord, toMs, type Rec } from "./records.js";
import { COMMENT_MAX } from "./taskComments.js";

export const PAGE_COMMENT_TYPE = "pageComment";
export type PageCommentData = Comment;
type Comment = {
  v: 1; pageID: string; author: "owner" | "user" | "link"; name: string; body: string; threadID?: string;
};

function present(c: Rec<Comment>) {
  const { author, name, body, threadID } = c.data;
  return { id: c.id, atMs: toMs(c.createdAt), author, name, body, ...(threadID ? { threadID } : {}) };
}

/** The caller first checks the current page grant. Comments remain outside page content and agent dispatch. */
export function pageDiscussion(store: WorkspaceStore, pageID: string) {
  return listRecords<Comment>(store, PAGE_COMMENT_TYPE).filter(c => c.data.pageID === pageID).reverse().map(present);
}

export function postPageComment(store: WorkspaceStore, pageID: string, who: Pick<Comment, "author" | "name">,
  body: unknown, threadID?: unknown) {
  if (typeof body !== "string" || !body.trim() || body.length > COMMENT_MAX) return;
  if (threadID !== undefined) {
    if (typeof threadID !== "string" || !threadID) return;
    const root = getRecord<Comment>(store, PAGE_COMMENT_TYPE, threadID);
    if (!root || root.data.pageID !== pageID || root.data.threadID !== undefined) return;
  }
  const id = makeRecordID();
  const data: Comment = { v: 1, pageID, author: who.author, name: who.name, body: body.trim(), ...(threadID ? { threadID } : {}) };
  store.transact("Page comment", tx => putRecord(store, tx, PAGE_COMMENT_TYPE, id, "", data), { undoable: false });
  return present(getRecord<Comment>(store, PAGE_COMMENT_TYPE, id)!);
}
