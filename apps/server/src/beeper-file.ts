// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// The sealed file with the kept Beeper chats beside the database. It is only ever replaced as a whole, so a
// failed write leaves the previous one intact. Every failure is thrown. Nothing here decides what to delete.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { DRAFT_LIMIT, newest, packThread, threadKey, unpackThread, type Thread } from "@based/brain/messenger";
import { z } from "zod";
import { chatShape, id, messageShape } from "./beeper-read.js";
import { MailVault } from "./mail/store.js";

const SEALED_FOR = "beeper";
const REMOVED_FOR = "beeper-removed";

const text = z.string().max(2048);
export const annotation = z.object({
  person: text.optional(), company: text.optional(), project: text.optional(), task: text.optional(), email: text.optional(),
  completedTask: z.boolean().optional(), confirmed: z.boolean().optional(), rejected: z.boolean().optional(),
  reason: z.enum(["Question for you", "Your promise", "Waiting for them"]).optional(), read: z.boolean().optional(),
}).strict();
export const draft = z.object({ body: z.string().max(DRAFT_LIMIT), original: id.optional() }).strict();
export const decision = z.number().min(0).max(8.64e15);
const stored = z.object({ v: z.literal(1), threads: z.array(z.object({
  chat: chatShape, userID: id, messages: z.array(messageShape.extend({ isSender: z.boolean() })), at: z.number(), cursor: id.nullable(),
  trimmed: z.boolean().optional(), changes: z.array(id), localAccess: z.boolean().optional(), draft: draft.optional(),
  notes: z.array(z.tuple([id, annotation])), decisions: z.array(z.tuple([id, decision])), paused: z.boolean().optional(),
  missing: z.number().optional(), found: z.array(z.tuple([id, z.number()])),
})) });
const removed = z.object({ of: z.string(), keys: z.array(z.string()) });

export interface StoredChat {
  thread: Thread;
  userID: string;
  found: ReadonlyMap<string, number>;
  paused: boolean;
  /** When this host first saw the account missing in Beeper. */
  missing?: number | undefined;
}

/** `<db>.beeper`. Without a database file kept chats live in memory only. */
export function beeperFile(db: string | undefined): string | undefined {
  return db && db !== ":memory:" ? db.replace(/(\.sqlite)?$/, ".beeper") : undefined;
}

/** Tries every path, so one that is stuck does not save the others. */
function removeAll(paths: readonly string[]): void {
  const failures = paths.flatMap(path => {
    try { rmSync(path, { force: true }); return []; } catch (e) { return [e]; }
  });
  if (failures.length) throw new AggregateError(failures, "Kept Beeper chats could not be deleted");
}
const current = (file: string): string[] => [file, file + ".tmp", file + ".removed", file + ".removed.tmp"];
const aside = (file: string): string => file + ".unreadable";
const keyFile = (file: string): string => file + ".key";

/** Also takes half-written and unreadable copies along, and the key, which then opens nothing any more. */
export function removeKept(file: string): void { removeAll([...current(file), aside(file), keyFile(file)]); }

function replace(path: string, bytes: Uint8Array): void {
  const next = path + ".tmp";
  try {
    writeFileSync(next, bytes, { mode: 0o600 });
    renameSync(next, path);
  } catch (e) {
    // A half-written copy only takes up space. The failure itself is what the caller has to know.
    try { rmSync(next, { force: true }); } catch { /* Removed with the next write or deletion. */ }
    throw e;
  }
}

export class KeptFile {
  private vault: MailVault | undefined;
  private broken = false;
  /** A complete deletion that did not finish. It comes first before anything is written again. */
  private wiping = false;
  /** Removed chats whose bytes are still in the file because it could not be rewritten. */
  private leftover: ReadonlySet<string> = new Set();

  constructor(private readonly path: string | undefined) {}

  /** Something was deleted that is still on the disk. */
  get overdue(): boolean { return this.wiping || this.leftover.size > 0; }
  /** A copy exists that cannot be opened. It stays until the owner deletes it. */
  get unreadable(): boolean { return this.broken || (!!this.path && existsSync(aside(this.path))); }
  get exists(): boolean { return !!this.path && (existsSync(this.path) || this.unreadable); }

  /** An unreadable file gives nothing back and is left alone. */
  read(limit: number): Map<string, StoredChat> {
    const { path } = this;
    if (!path || !existsSync(path)) return new Map();
    try {
      // Without its key the file says nothing. Creating a new one here would only hide that.
      if (!existsSync(keyFile(path))) throw new Error("no key");
      const { threads } = stored.parse(this.unseal(path, SEALED_FOR));
      this.leftover = this.readRemoved(path);
      return new Map(threads.map((kept): [string, StoredChat] => [threadKey(kept.chat), {
        thread: newest(unpackThread(kept), limit), userID: kept.userID, paused: !!kept.paused, missing: kept.missing, found: new Map(kept.found),
      }]).filter(([key]) => !this.leftover.has(key)));
    } catch {
      this.broken = true;
      return new Map();
    }
  }

  write(chats: ReadonlyMap<string, StoredChat>): void {
    const { path } = this;
    if (!path) return;
    if (this.wiping) this.clear();
    if (!chats.size) {
      if (!this.broken) removeAll(current(path));
    } else {
      const threads = [...chats.values()].map(({ thread, userID, paused, missing, found }) => ({ ...packThread(thread, userID), paused, missing, found: [...found] }));
      const bytes = this.sealer(path).seal(SEALED_FOR, JSON.stringify({ v: 1, threads }));
      // Someone may still have the key for the old copy. It moves out of the way instead of being overwritten.
      if (this.broken) renameSync(path, aside(path));
      this.broken = false;
      replace(path, bytes);
      // Void for the new file anyway, so a failure here changes nothing.
      try { rmSync(path + ".removed", { force: true }); } catch { /* Goes with the next deletion. */ }
    }
    this.leftover = new Set();
  }

  /** Everything, including a copy that cannot be read. */
  clear(): void {
    if (!this.path) return;
    this.wiping = true;
    removeKept(this.path);
    this.vault = undefined;
    this.wiping = this.broken = false;
    this.leftover = new Set();
  }

  /** When the file cannot be rewritten, a small note beside it keeps removed chats from coming back after a restart. */
  markRemoved(keys: readonly string[]): void {
    const { path } = this;
    if (!path || !existsSync(path)) return;
    this.leftover = new Set([...this.leftover, ...keys]);
    replace(path + ".removed", this.sealer(path).seal(REMOVED_FOR, JSON.stringify({ of: version(path), keys: [...this.leftover] })));
  }

  /** Only counts for the file it was written for. A chat kept again later is not affected by an old note. */
  private readRemoved(path: string): ReadonlySet<string> {
    if (!existsSync(path + ".removed")) return new Set();
    const note = removed.parse(this.unseal(path + ".removed", REMOVED_FOR, path));
    return new Set(note.of === version(path) ? note.keys : []);
  }

  private unseal(file: string, purpose: string, path = file): unknown {
    return JSON.parse(this.sealer(path).open(purpose, readFileSync(file)) ?? "");
  }

  /** The key is only created once something is kept. Half a key from a full disk would block every later attempt. */
  private sealer(path: string): MailVault {
    if (this.vault) return this.vault;
    const key = keyFile(path), fresh = !existsSync(key);
    try {
      this.vault = new MailVault(key);
      return this.vault;
    } catch (e) {
      if (fresh) rmSync(key, { force: true });
      throw e;
    }
  }
}

/** The random start and the checksum of a sealed file. Different after every write. */
const version = (path: string): string => readFileSync(path).subarray(1, 29).toString("hex");
