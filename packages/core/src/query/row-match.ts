// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { isCompanyDomain, parseDomains } from "../model/domains.js";
import type { Block, Database, PropertySchema, RichText } from "../model/records.js";
import { plainText } from "../richtext.js";
import type { WorkspaceStore } from "../store/store.js";

/** One-way lookup by stable property IDs. No computed keys, so lookup rules cannot form evaluation cycles. */
export interface RowMatch {
  sourceID: string;
  targetID: string;
  mode: "exact" | "domain";
}
const textKeys = new Set(["title", "text", "email", "url"]);
export function matchable(p: PropertySchema, mode: RowMatch["mode"] = "exact"): boolean {
  return textKeys.has(p.type) || (mode === "exact" && ["select", "status", "phone", "number", "uniqueID"].includes(p.type));
}

export function rowMatch(p: PropertySchema): RowMatch | undefined {
  if (p.type !== "relation" || !p.relation || p.relation.syncedPropertyID !== undefined) return;
  const match = p.relation.rowMatch as Partial<RowMatch> & { v?: unknown } | undefined;
  if (match?.v !== 1 || typeof match.sourceID !== "string" || typeof match.targetID !== "string"
    || (match.mode !== "exact" && match.mode !== "domain")) return;
  return { sourceID: match.sourceID, targetID: match.targetID, mode: match.mode };
}

function keys(row: Block, p: PropertySchema, mode: RowMatch["mode"]): string[] {
  let value: string;
  if (p.type === "title") value = plainText(row.text);
  else {
    const cell = row.values?.[p.id] as Record<string, { _0: unknown }> | undefined;
    const raw = cell?.[p.type]?._0;
    if (raw === undefined) return [];
    if (p.type === "text") value = plainText(raw as RichText);
    else if (p.type === "select" || p.type === "status") value = p.options?.find(o => o.id === raw)?.name ?? "";
    else value = String(raw);
  }
  if (mode === "domain") return parseDomains(value).filter(isCompanyDomain);
  const k = value.trim().normalize("NFC").toLowerCase();
  return k ? [k] : [];
}

export type RowMatcher = (row: Block) => readonly string[];
/**
 * Build once per query. Two distinct candidates prove ambiguity, even on partial replicas.
 * Never follow a previously matched ID after its key changes. A manual cell overrides the lookup.
 */
export function buildRowMatcher(store: WorkspaceStore, db: Database, target: Database, rule: RowMatch, canRead?: (id: string) => boolean): RowMatcher {
  const from = db.properties.find(p => p.id === rule.sourceID);
  const to = target.properties.find(p => p.id === rule.targetID);
  if (db.id === target.id || !from || !to || !matchable(from, rule.mode) || !matchable(to, rule.mode)) return () => [];
  const index = new Map<string, string[]>();
  for (const id of store.children("d:" + target.id)) {
    const row = store.blocks.get(id);
    if (!row || row.trashedAt !== undefined || row.props?.isTemplate || (canRead && !canRead(id))) continue;
    for (const key of keys(row, to, rule.mode)) {
      const ids = index.get(key);
      if (!ids) index.set(key, [id]);
      else if (ids.length < 2) ids.push(id);
    }
  }
  return row => {
    if (row.props?.isTemplate || row.trashedAt !== undefined || (canRead && !canRead(row.id))) return [];
    const found: string[] = [];
    for (const key of keys(row, from, rule.mode)) {
      for (const id of index.get(key) ?? []) {
        if (!found.includes(id)) found.push(id);
        if (found.length === 2) return found;
      }
    }
    return found;
  };
}
