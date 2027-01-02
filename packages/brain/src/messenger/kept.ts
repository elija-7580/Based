// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { Annotation, Chat, Draft, Message, Thread } from "./model.js";

// What the host keeps for a chat the owner chose to keep, and how a device changes its own part of it.
// Messages only ever come from Beeper. A device can change notes, decisions, the draft and local access.

export interface KeptThread {
  chat: Chat;
  /** The Beeper user this chat was chosen for. Another user on the same account id never continues it. */
  userID: string;
  messages: Message[];
  at: number;
  cursor: string | null;
  /** The host holds only the newest messages of this chat. Older ones exist in Beeper. */
  trimmed?: boolean | undefined;
  changes: string[];
  localAccess?: boolean | undefined;
  draft?: Draft | undefined;
  notes: [string, Annotation][];
  decisions: [string, number][];
  /** The last refresh failed. Nothing but the chat and the last successful time is handed out. */
  paused?: boolean | undefined;
}
export interface KeptList {
  device: string;
  at: number;
  threads: KeptThread[];
  problem?: string | undefined;
  /** A stored copy exists that the host cannot open. Only deleting everything removes it. */
  unreadable?: boolean | undefined;
}

/** Longer drafts stay on the device and are marked as not saved. Nothing is cut off silently. */
export const DRAFT_LIMIT = 20_000;

/** Single entries, so two devices do not overwrite each other. `null` removes an entry. */
export interface KeptPatch {
  localAccess?: boolean | undefined;
  draft?: Draft | null | undefined;
  notes?: [string, Annotation | null][] | undefined;
  decisions?: [string, number | null][] | undefined;
}

export function unpackThread(kept: KeptThread): Thread {
  const { chat, messages, at, cursor, trimmed, changes, localAccess, draft } = kept;
  return { chat, messages, at, cursor, trimmed, changes, localAccess, draft, kept: true, notes: new Map(kept.notes), decisions: new Map(kept.decisions) };
}

export function packThread(thread: Thread, userID: string): KeptThread {
  const { chat, messages, at, cursor, trimmed, changes, localAccess, draft } = thread;
  return { chat, userID, messages, at, cursor, trimmed, changes, localAccess, draft, notes: [...thread.notes ?? []], decisions: [...thread.decisions ?? []] };
}

/** Same content, whatever the order of the fields and without empty ones. */
function same(a: object | number | undefined, b: object | number | undefined): boolean {
  const text = (v: object | number | undefined) => typeof v === "object"
    ? JSON.stringify(Object.entries(v).filter(([, value]) => value !== undefined).sort(([x], [y]) => x < y ? -1 : 1)) : String(v);
  return text(a) === text(b);
}

function changed<T extends object | number>(before: ReadonlyMap<string, T> | undefined, after: ReadonlyMap<string, T> | undefined): [string, T | null][] {
  const ids = new Set([...before?.keys() ?? [], ...after?.keys() ?? []]);
  return [...ids].filter(id => !same(before?.get(id), after?.get(id))).map(id => [id, after?.get(id) ?? null]);
}

/** What this device changed since the host last answered. Undefined means nothing. */
export function patchOf(before: Thread, after: Thread): KeptPatch | undefined {
  const notes = changed(before.notes, after.notes), decisions = changed(before.decisions, after.decisions);
  const patch: KeptPatch = {
    ...!!before.localAccess !== !!after.localAccess && { localAccess: !!after.localAccess },
    ...!same(before.draft, after.draft) && { draft: after.draft ?? null },
    ...notes.length > 0 && { notes },
    ...decisions.length > 0 && { decisions },
  };
  return Object.keys(patch).length ? patch : undefined;
}

/** Entries for messages that are gone are dropped. Evidence and the notes on it disappear together. */
export function applyPatch(thread: Thread, patch: KeptPatch | undefined): Thread {
  if (!patch) return thread;
  const known = new Set(thread.messages.map(m => m.id));
  const merge = <T>(current: ReadonlyMap<string, T> | undefined, changes: readonly [string, T | null][] | undefined): Map<string, T> => {
    const removed = new Set(changes?.filter(([, value]) => value === null).map(([id]) => id));
    const set = changes?.filter((entry): entry is [string, T] => entry[1] !== null && known.has(entry[0])) ?? [];
    return new Map([...[...current ?? []].filter(([id]) => !removed.has(id)), ...set]);
  };
  const draft = patch.draft === undefined ? thread.draft : patch.draft ?? undefined;
  return { ...thread,
    localAccess: patch.localAccess ?? thread.localAccess,
    // The own text survives a deleted reference.
    draft: draft?.original && !known.has(draft.original) ? { body: draft.body } : draft,
    notes: merge(thread.notes, patch.notes), decisions: merge(thread.decisions, patch.decisions) };
}
