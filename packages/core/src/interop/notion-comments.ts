// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Offene Diskussionen aus Notion (#900), eine eigene Phase nach dem Seitenimport: je Seite (und auf Wunsch je Textblock) eine
// Anfrage an `comments?block_id=`. Der Stand nennt die noch offenen Seiten; eine Seite gilt erst als erledigt, wenn ihre
// Kommentare geschrieben sind. Nach einer Unterbrechung geht es dort weiter, stabile Kennungen verhindern Doppeltes.
//
// Hier wird gelesen und übersetzt. Geschrieben wird hinter `NotionCommentsTarget` (packages/brain, importedComments.ts).
import type { JSONValue } from "../json.js";
import { NotionAPIError, type NotionClient } from "./notion-api/client.js";
import { at, jarr, jstr, nid } from "./notion-api/crawler.js";

/** `pages`: Kommentare zur ganzen Seite. `blocks`: dazu eine Anfrage je importiertem Textblock. */
export type NotionCommentScope = "pages" | "blocks";

export interface NotionComment {
  id: string;
  discussionID: string;
  author: string;
  /** Unix-Millisekunden; Notion nennt Zeiten nur auf die Minute. */
  atMs: number;
  body: string;
  /** Block, zu dem er gehört; fehlt bei Kommentaren zur ganzen Seite. */
  blockID?: string;
}

/** Eine Seite in Based und ihre Blöcke, nach denen sich Notion fragen lässt. */
export interface CommentPage {
  title: string;
  blockIDs: string[];
  /** Textblöcke ohne Kennung aus Notion (aus dem Export gelesen): ihre Kommentare lassen sich nicht erfragen. */
  unknownBlocks: number;
}

export interface CommentsWritten { added: number; updated: number; /** Ohne eindeutige Textstelle, deshalb an der ganzen Seite. */ unanchored: number }

/** Dauerhafter Stand (klein, JSON). */
export interface NotionCommentsState {
  version: 1;
  /** `blocked`: Der Integration fehlt das Recht, Kommentare zu lesen. */
  phase: "running" | "blocked" | "done";
  scope: NotionCommentScope;
  /** Seiten, deren Kommentare noch fehlen. */
  todo: string[];
  total: number;
  /** Zeilen von Datenbanken: Based hat dort keine Diskussionen, sie werden nicht abgefragt. */
  rows: number;
  added: number;
  updated: number;
  unanchored: number;
  unknownBlocks: number;
  attachments: number;
  /** In Notion gelöschte oder leere Kommentare. */
  omitted: number;
  shortened: number;
  unreadableBlocks: number;
  /** Titel nicht lesbarer Seiten (höchstens `MAX_TITLES`) und ihre Gesamtzahl. */
  unreadable: string[];
  unreadablePages: number;
  /** Offene Seiten, die es in diesem Workspace nicht (mehr) gibt. Fehlt in älteren Ständen. */
  missingPages?: number;
}

export interface NotionCommentsTarget {
  /** Welche der Seiten Diskussionen haben können; `rows` zählt die Datenbankzeilen darunter. */
  pages(ids: readonly string[] | undefined): Promise<{ pageIDs: string[]; rows: number; /** Gefragt oder früher importiert, aber nicht (mehr) da. */ missing?: string[] }>;
  /** `undefined`: nicht (mehr) da. */
  page(id: string, withBlocks: boolean): Promise<CommentPage | undefined>;
  write(pageID: string, comments: readonly NotionComment[]): Promise<CommentsWritten>;
  load(): Promise<NotionCommentsState | undefined>;
  save(state: NotionCommentsState): Promise<void>;
}

export interface NotionCommentsOptions {
  /** Neu beginnen. Ohne: den gespeicherten Stand fortsetzen. `pageIDs` fehlt = alle aus Notion importierten Seiten. */
  start?: { scope: NotionCommentScope; pageIDs?: readonly string[] | undefined } | undefined;
  onProgress?: ((done: number, total: number) => void) | undefined;
}

export const NOTION_COMMENT_MAX = 8000;
const MAX_TITLES = 50;

const richText = (v: JSONValue | undefined) => jarr(v).map((r) => {
  const plain = jstr(at(r, "plain_text")) ?? "", href = jstr(at(r, "href"));
  // Ein Link mit eigenem Namen verlöre sonst sein Ziel; Erwähnungen von Notion-Seiten bleiben ihr Name.
  return href !== undefined && /^https?:/.test(href) && jstr(at(r, "type")) === "text" && href !== plain ? `${plain} (${href})` : plain;
}).join("");

type Losses = Pick<NotionCommentsState, "attachments" | "omitted" | "shortened">;

/** Ein Kommentar der API; `undefined`, wenn nichts zu übernehmen ist. Was fehlt, zählt `lost`. */
function readComment(raw: JSONValue, asked: string, pageID: string, lost: Losses): NotionComment | undefined {
  const id = nid(at(raw, "id")), attachments = jarr(at(raw, "attachments")).length;
  lost.attachments += attachments;
  const text = richText(at(raw, "rich_text")).trim();
  const full = text || (attachments > 0 ? "(Attachment in Notion, not imported)" : "");
  if (id === undefined || full === "" || at(raw, "original_content_deleted") === true) { lost.omitted += 1; return undefined; }
  if (full.length > NOTION_COMMENT_MAX) lost.shortened += 1;
  const time = Date.parse(jstr(at(raw, "created_time")) ?? "");
  const on = nid(at(raw, "parent", "block_id")) ?? nid(at(raw, "parent", "page_id")) ?? asked;
  return {
    id, discussionID: nid(at(raw, "discussion_id")) ?? id, atMs: Number.isFinite(time) ? time : Date.now(),
    author: (jstr(at(raw, "display_name", "resolved_name")) ?? jstr(at(raw, "created_by", "name")) ?? "").trim() || "Notion user",
    body: full.length > NOTION_COMMENT_MAX ? full.slice(0, NOTION_COMMENT_MAX - 1) + "…" : full,
    ...(on !== pageID ? { blockID: on } : {}),
  };
}

const isMissing = (e: unknown) => e instanceof NotionAPIError && (e.kind === "notFound" || e.status === 400);

const newState = (scope: NotionCommentScope, pageIDs: string[], rows: number): NotionCommentsState => ({
  version: 1, phase: "running", scope, todo: pageIDs, total: pageIDs.length, rows, added: 0, updated: 0, unanchored: 0, unknownBlocks: 0,
  attachments: 0, omitted: 0, shortened: 0, unreadableBlocks: 0, unreadable: [], unreadablePages: 0, missingPages: 0,
});

/** Kommentare einer Seite lesen und schreiben; gibt den Stand danach zurück. Ein Fehler lässt die Seite offen. */
async function importPage(client: NotionClient, target: NotionCommentsTarget, s: NotionCommentsState, pageID: string): Promise<NotionCommentsState> {
  const todo = s.todo.filter((x) => x !== pageID);
  const page = await target.page(pageID, s.scope === "blocks");
  if (page === undefined) return { ...s, todo, missingPages: (s.missingPages ?? 0) + 1 };
  const lost: Losses = { attachments: s.attachments, omitted: s.omitted, shortened: s.shortened };
  const read = async (id: string) => (await client.comments(id)).flatMap((c) => readComment(c, id, pageID, lost) ?? []);
  let comments: NotionComment[];
  try { comments = await read(pageID); } catch (e) {
    if (!isMissing(e)) throw e;
    return { ...s, todo, unreadablePages: s.unreadablePages + 1, unreadable: s.unreadable.length < MAX_TITLES ? [...s.unreadable, page.title] : s.unreadable };
  }
  let unreadableBlocks = s.unreadableBlocks;
  for (const id of page.blockIDs) {
    try { comments = [...comments, ...(await read(id))]; } catch (e) { if (!isMissing(e)) throw e; unreadableBlocks += 1; }
  }
  const once = [...new Map(comments.map((c) => [c.id, c])).values()];
  const w = once.length > 0 ? await target.write(pageID, once) : { added: 0, updated: 0, unanchored: 0 };
  return { ...s, ...lost, todo, unreadableBlocks, unknownBlocks: s.unknownBlocks + page.unknownBlocks, added: s.added + w.added, updated: s.updated + w.updated, unanchored: s.unanchored + w.unanchored };
}

/** Die Phase ausführen: neu (`start`) oder dort weiter, wo der gespeicherte Stand steht. */
export async function runNotionComments(client: NotionClient, target: NotionCommentsTarget, opts: NotionCommentsOptions = {}): Promise<NotionCommentsState> {
  let s: NotionCommentsState;
  if (opts.start) {
    const found = await target.pages(opts.start.pageIDs);
    s = { ...newState(opts.start.scope, found.pageIDs, found.rows), missingPages: found.missing?.length ?? 0 };
  } else {
    const saved = await target.load();
    if (saved === undefined) throw new Error("There are no Notion comments to continue with.");
    s = { ...saved, phase: "running" };
  }
  await target.save(s);
  for (const pageID of s.todo) {
    opts.onProgress?.(s.total - s.todo.length, s.total);
    try { s = await importPage(client, target, s, pageID); } catch (e) {
      // Das Recht gilt für die ganze Integration: nicht für jede Seite noch einmal fragen.
      if (!(e instanceof NotionAPIError && e.kind === "restricted")) throw e;
      s = { ...s, phase: "blocked" };
      await target.save(s);
      return s;
    }
    await target.save(s);
  }
  s = { ...s, phase: "done" };
  await target.save(s);
  opts.onProgress?.(s.total, s.total);
  return s;
}

const many = (n: number, one: string, more = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;

/** Der Bericht in Sätzen: was ankam und was nicht. */
export function notionCommentsReport(s: NotionCommentsState): string[] {
  const out = [`${many(s.added, "comment")} added${s.updated > 0 ? `, ${s.updated.toLocaleString("en-US")} updated` : ""}. Notion only lists open discussions; resolved ones are not included.`];
  if (s.phase === "blocked") out.unshift("Notion didn't let the integration read comments. Turn on “Read comments” in the integration's capabilities, then continue.");
  if (s.todo.length > 0) out.push(`${many(s.todo.length, "page")} not checked for comments yet.`);
  if (s.rows > 0) out.push(`Comments on ${many(s.rows, "database row")} were not read: Based has no discussions on database rows.`);
  if (s.scope === "pages") out.push("Comments on single text passages were not checked.");
  if (s.unknownBlocks > 0) out.push(`Comments on ${many(s.unknownBlocks, "text block")} from the export couldn't be checked, because the export doesn't name them.`);
  if (s.unanchored > 0) out.push(`${many(s.unanchored, "comment")} had no clear place in the text and ${s.unanchored === 1 ? "is" : "are"} on the whole page.`);
  if (s.unreadablePages > 0) out.push(`Comments couldn't be read on ${many(s.unreadablePages, "page")}: ${s.unreadable.map((t) => `“${t}”`).join(", ")}${s.unreadablePages > s.unreadable.length ? " and more" : ""}.`);
  const gone = s.missingPages ?? 0;
  if (gone > 0) out.push(`${many(gone, "page")} ${gone === 1 ? "is" : "are"} no longer in this workspace, so ${gone === 1 ? "its" : "their"} comments were not read.`);
  if (s.unreadableBlocks > 0) out.push(`Comments couldn't be read on ${many(s.unreadableBlocks, "text block")}.`);
  if (s.attachments > 0) out.push(`${many(s.attachments, "attachment")} in comments ${s.attachments === 1 ? "was" : "were"} not imported.`);
  if (s.omitted > 0) out.push(`${many(s.omitted, "empty or deleted comment")} left out.`);
  if (s.shortened > 0) out.push(`${many(s.shortened, "long comment")} shortened to ${NOTION_COMMENT_MAX.toLocaleString("en-US")} characters.`);
  return out;
}
