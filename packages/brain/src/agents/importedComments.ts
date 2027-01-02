// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kommentare aus Notion (#900) als gewöhnliche Seitenkommentare. Wie beim Spiegeln von GitHub (githubMirror.ts): Kennung aus
// der Quelle, Zeit aus der Quelle, in Based Gelöschtes kommt nicht wieder, @Namen lösen nichts aus.
import {
  derivedID, HYBRID_PARENT_KEY, importFingerprint, isTrashed, plainText, type Block, type CommentPage, type CommentsWritten, type NotionComment, type NotionCommentsState, type NotionCommentsTarget, type WorkspaceStore,
} from "@based/core";
import { PAGE_COMMENT_TYPE, QUOTE_MAX, type CommentAnchor, type PageCommentData } from "./pageComments.js";
import { fromMs, getRecord, listRecords, putRecord, updateRecord, type Rec } from "./records.js";

export const notionCommentID = (commentID: string) => derivedID("notion-comment", commentID);

/** Notion zählt Zeiten in Minuten: die Reihenfolge der Liste entscheidet innerhalb derselben Minute. */
const ORDER_STEP_S = 0.001;
/** Aus Inhalt oder Namen abgeleitete Kennungen (`derivedID`) tragen die Version 5; Notion kennt sie nicht. */
const isDerived = (id: string) => id[14] === "5";

const isRow = (b: Block) => b.parent.startsWith("d:");
const livePage = (store: WorkspaceStore, id: string): Block | undefined => {
  const b = store.blocks.get(id);
  return b?.type === "page" && b.props?.isTemplate !== true && !isTrashed(store, id) ? b : undefined;
};

/** Seiten mit eigener Diskussion; `missing`: gelöscht oder nicht in diesem Workspace (Zeilen zählen nicht, sie werden nie gefragt). Ohne `ids`: alle, die der Hybridimport angelegt hat. */
export function commentPages(store: WorkspaceStore, ids?: readonly string[]): { pageIDs: string[]; rows: number; missing: string[] } {
  const from = ids ?? [...store.skeletonBlocks()].filter((b) => b.type === "page" && (b as unknown as Record<string, unknown>)[HYBRID_PARENT_KEY] !== undefined).map((b) => b.id);
  const missing = [...new Set(from)].filter((id) => { const b = store.blocks.get(id); return b === undefined || (!isRow(b) && isTrashed(store, id)); });
  const pages = [...new Set(from)].flatMap((id) => livePage(store, id) ?? []);
  return { pageIDs: pages.filter((b) => !isRow(b)).map((b) => b.id), rows: pages.filter(isRow).length, missing };
}

/** Blöcke einer Seite ohne ihre Unterseiten. */
function ownBlocks(store: WorkspaceStore, parent: string): Block[] {
  return store.children("b:" + parent).flatMap((id) => {
    const b = store.blocks.get(id);
    return !b || b.trashedAt !== undefined || b.type === "page" || b.type === "databasePage" ? [] : [b, ...ownBlocks(store, id)];
  });
}

export function commentPage(store: WorkspaceStore, pageID: string, withBlocks: boolean): CommentPage | undefined {
  const page = livePage(store, pageID);
  if (!page || isRow(page)) return undefined;
  // Eigene Blöcke kennt Notion nicht, danach wird gar nicht erst gefragt.
  const imported = withBlocks ? ownBlocks(store, pageID).filter((b) => importFingerprint(b) !== undefined) : [];
  return { title: plainText(page.text) || "Untitled", blockIDs: imported.filter((b) => !isDerived(b.id)).map((b) => b.id), unknownBlocks: imported.filter((b) => isDerived(b.id) && plainText(b.text).trim() !== "").length };
}

/**
 * Notion nennt nur den Block, nicht die markierten Wörter: das Zitat ist sein Text. Der Block muss noch auf dieser Seite stehen,
 * sonst zeigte das Zitat Text einer Seite, die jemand anderes vielleicht nicht sehen darf.
 */
function anchorOf(store: WorkspaceStore, onPage: ReadonlySet<string>, blockID: string): CommentAnchor | undefined {
  const quote = onPage.has(blockID) ? plainText(store.blocks.get(blockID)?.text).slice(0, QUOTE_MAX) : "";
  return quote.trim() ? { blockID, quote, start: 0 } : undefined;
}

/** Kommentare einer Seite schreiben: neue anlegen, geänderten Text nachziehen. Ein Schritt, ohne Undo. */
export function writeNotionComments(store: WorkspaceStore, pageID: string, comments: readonly NotionComment[]): CommentsWritten {
  const page = livePage(store, pageID);
  let added = 0, updated = 0, unanchored = 0;
  if (!page || isRow(page)) return { added, updated, unanchored };
  const known = listRecords<PageCommentData>(store, PAGE_COMMENT_TYPE).filter((c) => c.data.pageID === pageID && c.data.source !== undefined);
  const onPage = new Set(comments.some((c) => c.blockID !== undefined) ? ownBlocks(store, pageID).map((b) => b.id) : []);
  const isDeleted = (id: string) => store.persistence?.tombstone(`block:${id}`) !== undefined;
  const ordered = comments.map((c, i) => ({ c, i })).sort((a, b) => a.c.atMs - b.c.atMs || a.i - b.i).map(({ c }) => c);
  const discussions = new Map<string, NotionComment[]>();
  for (const c of ordered) discussions.set(c.discussionID, [...(discussions.get(c.discussionID) ?? []), c]);

  store.transact("Notion comments", (tx) => {
    for (const [discussionID, list] of discussions) {
      let rootID = known.find((k: Rec<PageCommentData>) => k.data.source?.discussionID === discussionID && k.data.threadID === undefined)?.id;
      // Das ganze Gespräch ist hier gelöscht: spätere Antworten in Notion bringen es nicht zurück.
      if (rootID === undefined && list.some((c) => isDeleted(notionCommentID(c.id)))) continue;
      list.forEach((c, i) => {
        const id = notionCommentID(c.id), existing = getRecord<PageCommentData>(store, PAGE_COMMENT_TYPE, id);
        if (existing) {
          if (existing.data.body !== c.body) { updateRecord<PageCommentData>(tx, PAGE_COMMENT_TYPE, id, (d) => { d.body = c.body; d.editedAt = store.now(); }); updated += 1; }
          return;
        }
        if (store.blocks.has(id) || isDeleted(id)) return;
        const anchor = rootID === undefined && c.blockID !== undefined ? anchorOf(store, onPage, c.blockID) : undefined;
        if (rootID === undefined && c.blockID !== undefined && !anchor) unanchored += 1;
        const data: PageCommentData = {
          v: 1, pageID, author: "link", name: c.author, body: c.body, source: { from: "notion", id: c.id, discussionID },
          ...(rootID !== undefined ? { threadID: rootID } : {}), ...(anchor ? { anchor } : {}),
        };
        putRecord(store, tx, PAGE_COMMENT_TYPE, id, "", data, fromMs(c.atMs) + i * ORDER_STEP_S);
        rootID ??= id;
        added += 1;
      });
    }
  }, { undoable: false });
  return { added, updated, unanchored };
}

/** Ziel direkt über einem Store (Tests, Kommandozeile). */
export function storeCommentsTarget(store: WorkspaceStore, state: { load(): NotionCommentsState | undefined; save(s: NotionCommentsState): void }): NotionCommentsTarget {
  return {
    pages: (ids) => Promise.resolve(commentPages(store, ids)),
    page: (id, withBlocks) => Promise.resolve(commentPage(store, id, withBlocks)),
    write: (pageID, comments) => Promise.resolve(writeNotionComments(store, pageID, comments)),
    load: () => Promise.resolve(state.load()),
    save: (s) => { state.save(s); return Promise.resolve(); },
  };
}
