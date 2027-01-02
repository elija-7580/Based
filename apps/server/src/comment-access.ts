// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { isTrashed, type WorkspaceStore } from "@based/core";
import { commentOwner, type CommentViewer } from "@based/brain";
import { ShareError, type SharePrincipal, type ShareService } from "./share.js";

export interface CommentAccess { pageID: string; who: CommentViewer; canComment: boolean }

/** Wer darf das Gespräch an dieser Seite lesen, wer schreiben? Gilt für Kommentare und für Aufträge an Agenten. */
export function commentAccess(store: WorkspaceStore, share: ShareService, p: SharePrincipal, pageID: string): CommentAccess {
  const page = store.blocks.get(pageID);
  const role = share.rolePage(p, pageID);
  if (!role || page?.type !== "page" || page.parent.startsWith("d:") || isTrashed(store, pageID))
    throw new ShareError(404, "Not found.");
  const canComment = !store.isReadOnly && (role === "full" || role === "edit" || role === "comment");
  const who: CommentViewer = p.kind === "owner" ? commentOwner(canComment)
    : p.kind === "user" ? { author: "user", authorID: p.user.id, name: p.user.name, canComment, moderate: canComment && role === "full" }
    : { author: "link", name: "Guest", canComment, moderate: false };
  return { pageID, who, canComment };
}
