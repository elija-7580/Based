// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { derivedID, localDay } from "@based/core";
import { fromMs } from "../agents/records.js";
import type { BriefingCandidates, BriefingItem, BriefingSource } from "../home/sourceState.js";

// Who and what a message is about. A message linked to several people, projects or tasks keeps all of them.
// It can raise a question, but it can never answer one.
export const SCOPE = ["contactID", "projectID", "periodID"] as const;
export type ScopeKey = (typeof SCOPE)[number];

export const day = (ms: number): string => localDay(fromMs(ms));
export const scopeID = (id: string): string => derivedID("scope", id);
export const threadID = (href: string): string => derivedID("answer-thread", href);
export const channelID = (s: BriefingSource): string => derivedID("answer-channel", s.source, s.account);
export const isChannel = (s: BriefingSource): boolean => s.source === "mail" || s.source === "chat";

export const unclear = (item: BriefingItem): boolean =>
  Object.values(item.candidates ?? {}).some(ids => (ids?.length ?? 0) > 1);

/** The one known record, or every record still possible. Empty means the source says nothing about it. */
export function scopeIDs(item: BriefingItem, key: ScopeKey): string[] {
  const one = item[key];
  if (one) return [one];
  return key === "periodID" ? [] : [...(item.candidates?.[key] ?? [])];
}

/** One ID is known, several stay candidates, none clears the type. */
export function withIDs(item: BriefingItem, key: keyof BriefingCandidates, ids: readonly string[]): BriefingItem {
  const next: BriefingItem = { ...item };
  const candidates: BriefingCandidates = { ...item.candidates };
  delete next[key];
  delete next.candidates;
  delete candidates[key];
  if (ids.length === 1) next[key] = ids[0]!;
  else if (ids.length) candidates[key] = [...ids].sort();
  return Object.keys(candidates).length ? { ...next, candidates } : next;
}

export const taskIDs = (item: BriefingItem): string[] => item.taskRowID ? [item.taskRowID] : [...(item.candidates?.taskRowID ?? [])];

/** Every record which could explain all messages. Empty when no message names one, or when they disagree. */
export function common(items: readonly BriefingItem[], key: ScopeKey): string[] {
  const known = items.map(item => scopeIDs(item, key)).filter(ids => ids.length);
  return [...new Set(known[0] ?? [])].filter(id => known.every(ids => ids.includes(id)));
}

/** True while one person, one project and one period can explain all messages. */
export const consistent = (items: readonly BriefingItem[]): boolean =>
  SCOPE.every(key => common(items, key).length > 0 || !items.some(item => scopeIDs(item, key).length));

/** Identity of one piece of evidence. Ambiguous messages use the proposed day, so a new time zone cannot repeat a question. */
export function fingerprint(item: BriefingItem): string {
  const parts = ["deadline-evidence", item.id, item.href, item.revision ?? "", item.title, item.detail ?? "", String(item.atMs)];
  const ids = SCOPE.map(key => item[key] ?? "");
  if (!unclear(item)) return derivedID(...parts, String(item.dueMs), ...ids);
  return derivedID(...parts, item.dueMs === undefined ? "" : day(item.dueMs), ...ids, JSON.stringify(
    (["contactID", "projectID", "taskRowID"] as const).map(key => [...(item.candidates?.[key] ?? [])].sort())));
}

/** One received message, independent of its links. An edited message counts as new. */
export const messageKey = (item: BriefingItem): string =>
  derivedID("follow-message", item.id, item.href, item.revision ?? "", item.title, item.detail ?? "", String(item.atMs));
