// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { rowsOf, titleOf } from "../query/rows.js";
import { isTrashed } from "./trashed.js";
import { buildRowMatcher, matchable, type RowMatch } from "../query/row-match.js";
import { addProperty, updateProperty, viewsForBlock } from "./database-ops.js";
import type { WorkspaceStore } from "./store.js";

export interface MatchDraft extends RowMatch {
  databaseID: string;
  targetDatabaseID: string;
  /** Omit for a new one-way relation. Existing relations never change target. */
  relationID?: string;
  name?: string;
}
export interface MatchPreview {
  matched: number;
  ambiguous: number;
  unmatched: number;
  manual: number;
  examples: { from: string; to: string }[];
}

function source(store: WorkspaceStore, databaseID: string) {
  const db = store.databases.get(databaseID);
  const owner = db && store.blocks.get(db.blockID);
  if (!db || !owner || owner.props?.databaseID !== databaseID || isTrashed(store, db.blockID)) throw new Error("Database unavailable.");
  if (store.isReadOnly || db.locked || owner.props.format?.locked) throw new Error("Unlock the database to edit matching.");
  return db;
}

function validate(store: WorkspaceStore, draft: MatchDraft) {
  const db = source(store, draft.databaseID);
  const target = store.databases.get(draft.targetDatabaseID);
  if (!target || target.id === db.id || !store.blocks.has(target.blockID) || isTrashed(store, target.blockID)) throw new Error("Choose a different, available database.");
  if (draft.mode !== "exact" && draft.mode !== "domain") throw new Error("Choose how to match rows.");
  if (!db.properties.some(p => p.id === draft.sourceID && matchable(p, draft.mode)) ||
    !target.properties.some(p => p.id === draft.targetID && matchable(p, draft.mode))) throw new Error("Choose compatible fields for both databases.");
  if (draft.relationID !== undefined) {
    const p = db.properties.find(p => p.id === draft.relationID);
    if (p?.type !== "relation" || p.relation?.databaseID !== target.id || p.relation.syncedPropertyID !== undefined)
      throw new Error("Choose a one-way relation to this database.");
  }
  return { db, target };
}

export function previewRowMatch(store: WorkspaceStore, draft: MatchDraft): MatchPreview {
  const { db, target } = validate(store, draft);
  const lookup = buildRowMatcher(store, db, target, draft);
  const result: MatchPreview = { matched: 0, ambiguous: 0, unmatched: 0, manual: 0, examples: [] };
  for (const row of rowsOf(store, db.id)) {
    if (row.props?.isTemplate) continue;
    if (draft.relationID && row.values?.[draft.relationID] !== undefined) { result.manual++; continue; }
    const ids = lookup(row);
    if (ids.length === 0) result.unmatched++;
    else if (ids.length > 1) result.ambiguous++;
    else {
      result.matched++;
      if (result.examples.length < 3) result.examples.push({ from: titleOf(store, row.id), to: titleOf(store, ids[0]!) });
    }
  }
  return result;
}

export function setRowMatch(store: WorkspaceStore, draft: MatchDraft): string {
  const { db, target } = validate(store, draft);
  return store.atomic("Match database rows", () => {
    const showIn = viewsForBlock(store, db.blockID)[0]?.id;
    const id = draft.relationID ?? addProperty(store, db.id, draft.name?.trim() || titleOf(store, target.blockID), "relation", showIn ? { showIn } : {});
    if (!id) throw new Error("Could not create relation.");
    updateProperty(store, db.id, id, p => {
      p.relation ??= { databaseID: target.id };
      p.relation.rowMatch = { v: 1, sourceID: draft.sourceID, targetID: draft.targetID, mode: draft.mode };
    });
    return id;
  });
}

export function clearRowMatch(store: WorkspaceStore, databaseID: string, relationID: string) {
  const db = source(store, databaseID);
  if (!db.properties.some(p => p.id === relationID && p.type === "relation")) throw new Error("Choose a relation.");
  updateProperty(store, databaseID, relationID, p => {
    if (p.relation) delete p.relation.rowMatch;
  }, "Stop matching database rows");
}
