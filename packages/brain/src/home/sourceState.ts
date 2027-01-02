// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { derivedID } from "@based/core";

/** Several linked records of one type. Keep every possibility instead of guessing or dropping the message. */
export interface BriefingCandidates {
  taskRowID?: string[];
  contactID?: string[];
  projectID?: string[];
}

export interface BriefingItem {
  id: string;
  title: string;
  atMs: number;
  href: string;
  detail?: string;
  projectID?: string;
  taskRowID?: string;
  dueMs?: number;
  resolved?: boolean;
  contactID?: string;
  direction?: "in" | "out";
  reply?: "answer" | "auto" | "ambiguous" | "other";
  quoted?: boolean;
  periodID?: string;
  /** Only types with at least two possible records. The matching single ID stays empty. */
  candidates?: BriefingCandidates;
  /** Opaque hash of the sender address, never the address itself. */
  senderID?: string;
  folder?: string;
  /** A source revision, never an access token or URL. */
  revision?: string;
}

export interface BriefingSource {
  source: string;
  /** Stable opaque account ID. Human-readable names stay in label, never in the schedule. */
  account: string;
  label?: string;
  fromMs: number;
  toMs: number;
  /** A successful read can cover a different period, e.g. tomorrow's calendar. */
  fetchedMs?: number;
  /** Time of this observation when it differs from the end of the coverage window. */
  observedMs?: number;
  items: BriefingItem[];
  /** A partial read can still have useful items. Never acknowledge its missing period. */
  gap?: string;
}

export interface BriefingCursor {
  source: string;
  account: string;
  fetchedMs?: number;
  shownMs?: number;
  gapFromMs?: number;
  seen: string[];
  /** A silent check may skip model work next time, but the next requested briefing still owes these updates. */
  unshown?: string[];
}

const DAY = 86_400_000;

/** Read an overlapping interval, including after a long pause or a partially failed first fetch. */
export function briefingFrom(previous: readonly BriefingCursor[], source: string, account: string, nowMs: number): number {
  const cursor = previous.find(c => c.source === source && c.account === account);
  // Overlap the last successful read even after a multi-day pause. Delayed deliveries can be dated before it.
  return Math.min(nowMs - DAY, cursor?.gapFromMs ?? Infinity, (cursor?.fetchedMs ?? cursor?.shownMs ?? Infinity) - DAY);
}

/** Hash only the identity and semantic revision. A read flag or a new fetch time is not a new message. */
export const briefingVersion = (item: BriefingItem) =>
  derivedID("briefing", item.id, String(item.atMs), item.revision ?? "", item.title, item.detail ?? "", String(item.dueMs ?? ""), String(item.resolved ?? ""));

/** Pure preview. Commit next only after the run succeeds. A silent run must not claim anything was shown. */
export function briefingChanges(sources: readonly BriefingSource[], previous: readonly BriefingCursor[] = [], shown = true) {
  const key = (s: Pick<BriefingSource, "source" | "account">) => JSON.stringify([s.source, s.account]);
  const cursors = new Map(previous.map(c => [key(c), c]));
  const changes = sources.map(s => {
    const before = cursors.get(key(s));
    const known = new Set(before?.seen);
    const current = new Set<string>();
    const items = s.items.filter(item => {
      const version = briefingVersion(item);
      const fresh = !known.has(version) && !current.has(version);
      current.add(version);
      return fresh;
    });
    // Retain fingerprints across partial and temporarily empty reads. Normal overlap expires with the window.
    const cursor: BriefingCursor = { ...before, source: s.source, account: s.account,
      seen: [...new Set([...current, ...(s.gap ? known : [...known].slice(0, 512))])] };
    const pending = new Set(before?.unshown);
    for (const item of items) {
      if (shown) pending.delete(briefingVersion(item));
      else pending.add(briefingVersion(item));
    }
    const unshown = cursor.seen.filter(version => pending.has(version));
    if (unshown.length) cursor.unshown = unshown;
    else delete cursor.unshown;
    if (s.gap) cursor.gapFromMs = Math.min(before?.gapFromMs ?? Infinity, s.fromMs);
    else delete cursor.gapFromMs;
    const fetched = s.fetchedMs ?? (s.gap ? undefined : s.toMs);
    if (fetched !== undefined) cursor.fetchedMs = Math.max(before?.fetchedMs ?? 0, fetched);
    if (shown && items.length) cursor.shownMs = Math.max(before?.shownMs ?? 0, s.observedMs ?? s.toMs);
    cursors.set(key(s), cursor);
    return { ...s, items };
  });
  return { changes, next: [...cursors.values()] };
}
