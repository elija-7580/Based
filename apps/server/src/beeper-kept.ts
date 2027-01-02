// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Chats the owner chose to keep on this host. Off by default, chat by chat. The same read-only requests as
// beeper-read.ts, repeated in the background, and one sealed file beside the database. Nothing here reaches
// the workspace, its sync, a model, an agent or the log, and nothing is ever written to Beeper.
import { hostname } from "node:os";
import { applyPatch, importPage, packThread, refreshRange, threadKey,
  type Account, type Chat, type KeptList, type KeptPatch, type KeptThread, type Message, type Page } from "@based/brain/messenger";
import { z } from "zod";
import { KeptFile, type StoredChat } from "./beeper-file.js";
import { BeeperError, chatID, chatShape, connected, Denied, Gone, id, SignedOut, timestamp, type Query, type readBeeper } from "./beeper-read.js";
import type { Logger } from "./log.js";

export const MAX_CHATS = 20;
export const MAX_MESSAGES = 500;
const DAY_MS = 86_400_000;
export const INTERVAL_MS = 5 * 60_000;
const FIRST_RUN_MS = 5_000;
const PAGE_TIMEOUT_MS = 15_000;
const VERIFY_TIMEOUT_MS = 5_000;
/** Checks further apart than this mean the host was off or asleep. Then Beeper gets time to list its accounts. */
const BREAK_MS = 3 * INTERVAL_MS;
const SETTLE_MS = 30 * 60_000;

const UNSAVED = "The Based host could not save the kept chats. Check its free space and permissions.";
const NOT_DELETED = "No longer shown, but the stored copy on the Based host could not be deleted yet. Based keeps trying. Check its free space and permissions.";
const MAY_RETURN = "The stored copy on the Based host could not be deleted. Based keeps trying, but a restart can bring it back. Check its free space and permissions.";
const UNREADABLE = "A stored copy on the Based host cannot be read. It stays there until you delete everything kept on the host.";

/** What the client already shows when the owner keeps a chat. The host reads the same range itself. */
export const keepRequest = z.object({
  chat: chatShape.extend({ id: chatID }), userID: id, cursor: id.nullable(), oldest: z.object({ id, timestamp }).strict().optional(),
});
export type KeepRequest = z.infer<typeof keepRequest>;

/** The chat is not (or no longer) kept here for this Beeper user. */
export class NotKept extends BeeperError {
  constructor() { super("This chat is no longer kept on the Based host."); }
}

interface Item extends StoredChat {
  /** Checked against Beeper since the host started. Before that nothing of it is handed out. */
  verified: boolean;
}
type Read = (input: Query, signal: AbortSignal) => ReturnType<typeof readBeeper>;
type Range = { chat: Chat; userID: string; cursor: string | null; trimmed?: boolean | undefined; messages: Pick<Message, "id" | "timestamp">[] };
/** One chat of one Beeper user. Someone else on the same account never touches it. */
export interface KeptRef { accountID: string; chatID: string; userID: string }

export interface BeeperKeptOptions { read: Read; file?: string | undefined; log?: Logger | undefined; now?: (() => number) | undefined }

const keyOf = (ref: KeptRef): string => threadKey({ accountID: ref.accountID, id: ref.chatID });
const hidden = (item: Item): boolean => item.paused || !item.verified;

export class BeeperKept {
  private items: ReadonlyMap<string, Item>;
  /** Why access ended, and what is wrong with the file. Each is cleared by its own success. */
  private denied: string | undefined;
  private storage: string | undefined;
  private unsaved = false;
  private readonly stops = new Map<string, AbortController>();
  private readonly chains = new Map<string, Promise<unknown>>();
  private readonly file: KeptFile;
  private readonly now: () => number;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private cycle: Promise<void> | undefined;
  private checking: Promise<void> | undefined;
  private lastCheck = -Infinity;
  private awakeSince = 0;

  constructor(private readonly o: BeeperKeptOptions) {
    this.now = o.now ?? Date.now;
    this.file = new KeptFile(o.file);
    this.items = new Map([...this.file.read(MAX_MESSAGES)].map(([key, chat]) => [key, { ...chat, verified: false }]));
    if (this.file.unreadable) o.log?.warning("Kept Beeper chats could not be read");
  }

  get size(): number { return this.items.size; }
  get problem(): string | undefined {
    return [this.denied, this.storage, this.file.unreadable ? UNREADABLE : undefined].filter(Boolean).join(" ") || undefined;
  }

  start(): void {
    const first = setTimeout(() => void this.refreshAll(), FIRST_RUN_MS);
    const again = setInterval(() => void this.refreshAll(), INTERVAL_MS);
    first.unref?.();
    again.unref?.();
    this.timers = [first, again];
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    for (const controller of this.stops.values()) controller.abort();
    this.stops.clear();
  }

  /** From memory. Only the first time after a start Beeper is asked whether this is still the same person. */
  async list(): Promise<KeptList> {
    await this.verify();
    return { ...this.inventory(), threads: [...this.items.values()].map(wire) };
  }

  /** What is stored here, so it can be found and deleted without Beeper. Names and times, never messages or notes. */
  inventory(): KeptList {
    return { device: hostname(), at: this.now(), threads: [...this.items.values()].map(outline), problem: this.problem, unreadable: this.file.unreadable };
  }

  async keep(request: KeepRequest): Promise<KeptThread> {
    const { chat, userID } = request, key = threadKey(chat);
    const held = this.items.get(key);
    if (held?.userID === userID) {
      if (hidden(held)) await this.refreshItem(key, userID);
      return wire(this.item(key, userID));
    }
    const room = () => {
      if (this.items.size - Number(this.items.has(key)) >= MAX_CHATS) throw new BeeperError(`You can keep up to ${MAX_CHATS} chats. Remove one first.`);
    };
    room();
    await this.queued(key, async lease => {
      // Beeper confirms the person first. Until then the chat another person kept stays untouched.
      const page = await this.fetchRange({ chat, userID, cursor: request.cursor, messages: request.oldest ? [request.oldest] : [] }, lease);
      if (this.items.get(key)?.userID === userID) return;
      room();
      // Everything was already on screen when the owner chose it. Nothing counts as new. Local access was given
      // to one tab, so it does not come along. Every device would get it.
      const thread = { ...importPage(chat, page, undefined, false, MAX_MESSAGES), changes: [], kept: true, localAccess: false };
      this.commit(key, { thread, userID, found: new Map(), paused: false, verified: true });
    });
    return wire(this.item(key, userID));
  }

  async refresh(ref: KeptRef): Promise<KeptThread> {
    await this.refreshItem(keyOf(ref), ref.userID);
    this.flush();
    return wire(this.item(keyOf(ref), ref.userID));
  }

  async older(ref: KeptRef): Promise<KeptThread> {
    const key = keyOf(ref);
    await this.queued(key, async lease => {
      const item = this.item(key, ref.userID), { chat, cursor } = item.thread;
      if (hidden(item)) throw new BeeperError("Refresh this chat first.");
      if (!cursor) return;
      const page = await this.page({ chat, userID: item.userID }, cursor, lease);
      const current = this.item(key, ref.userID);
      this.commit(key, { ...current, thread: importPage(chat, page, current.thread, true, MAX_MESSAGES) });
    });
    return wire(this.item(key, ref.userID));
  }

  /** Notes, decisions, the draft and local access. Never messages. */
  patch(ref: KeptRef, patch: KeptPatch): void {
    const key = keyOf(ref), item = this.item(key, ref.userID), thread = applyPatch(item.thread, patch);
    // A failed refresh ends local access. A late save from another device must not bring it back.
    const localAccess = hidden(item) ? !!item.thread.localAccess && !!thread.localAccess : thread.localAccess;
    this.commit(key, { ...item, thread: { ...thread, localAccess } });
  }

  /** Ends running requests first. Without a chat everything goes. Throws while a copy is left on the disk. */
  drop(ref?: KeptRef): void {
    const held = ref && this.items.get(keyOf(ref));
    if (held && held.userID !== ref.userID) throw new NotKept();
    const left = this.discard((account, chat) => !ref || (account === ref.accountID && chat === ref.chatID), !ref);
    if (left) throw left;
    if (!this.items.size) this.denied = undefined;
  }

  /** Every failure that says something about access, also one seen by the plain read route. */
  failed(error: unknown, accountID?: string, userID?: string): void {
    if (error instanceof Denied) {
      if (!this.items.size && !this.file.exists) return;
      const left = this.discard(() => true, true);
      this.denied = error.message + (left ? "" : " Kept chats were removed from the host.");
      this.o.log?.warning("Beeper access ended, kept chats removed");
    } else if (error instanceof Gone && error.replaced && accountID) {
      // Another person is signed in now. Nothing of the previous one may stay.
      this.discard((account, _, owner) => account === accountID && owner === userID);
    }
  }

  /** One chat after the other. A failed one never moves the others or its own last successful time. */
  refreshAll(): Promise<void> {
    this.cycle ??= (async () => {
      for (const key of [...this.items.keys()]) {
        // The reason stays visible: the chat is paused and keeps its last successful time.
        if (this.items.has(key)) await this.refreshItem(key).catch(() => undefined);
      }
      this.flush();
    })().finally(() => { this.cycle = undefined; });
    return this.cycle;
  }

  /** After a start the file proves nothing. One look at the accounts decides before anything is handed out. */
  private verify(): Promise<void> {
    if (![...this.items.values()].some(i => !i.verified && !i.paused)) return Promise.resolve();
    this.checking ??= this.check().finally(() => { this.checking = undefined; });
    return this.checking;
  }

  private async check(): Promise<void> {
    let accounts: Account[];
    try {
      const result = await this.o.read({ read: "accounts" }, AbortSignal.timeout(VERIFY_TIMEOUT_MS));
      accounts = "accounts" in result && result.accounts ? result.accounts : [];
    } catch (e) {
      // Without an answer the chats stay hidden. A rejected token removes them.
      return this.failed(e);
    }
    for (const [key, item] of this.items) {
      const { accountID } = item.thread.chat, account = accounts.find(a => a.accountID === accountID);
      if (item.verified || !account) continue;
      if (account.user.id !== item.userID) this.failed(new Gone("Another person is signed in.", true), accountID, item.userID);
      else if (connected(account)) this.items = new Map([...this.items, [key, { ...item, verified: true }]]);
    }
  }

  private refreshItem(key: string, userID?: string): Promise<void> {
    return this.queued(key, async lease => {
      const before = this.item(key, userID);
      try {
        const page = await this.fetchRange({ ...before.thread, userID: before.userID }, lease);
        // Notes may have changed while Beeper answered.
        const current = this.item(key, before.userID), thread = importPage(before.thread.chat, page, current.thread, false, MAX_MESSAGES);
        const visible = new Set(thread.messages.map(m => m.id)), now = this.now();
        const found = new Map([...current.found, ...thread.changes.map(m => [m, now] as const)]
          .filter(([m, at]) => visible.has(m) && now - at < DAY_MS));
        this.put(key, { ...current, paused: false, verified: true, missing: undefined, found, thread: { ...thread, changes: [...found.keys()] } });
        this.denied = undefined;
      } catch (e) {
        if (!lease.signal.aborted) this.pause(key, before, e);
        throw e;
      }
    });
  }

  private pause(key: string, before: Item, e: unknown): void {
    const { accountID, id: chatID } = before.thread.chat;
    this.failed(e, accountID, before.userID);
    const item = this.items.get(key);
    if (!item) return;
    // Listed again ends the absence. An unreachable Beeper says nothing either way.
    const missing = e instanceof Gone ? item.missing ?? this.now() : e instanceof SignedOut ? undefined : item.missing;
    if (e instanceof Gone && missing !== undefined && this.stayedAway(missing)) {
      this.discard((account, chat) => account === accountID && chat === chatID);
      return;
    }
    this.put(key, { ...item, paused: true, missing, thread: { ...item.thread, localAccess: false } });
  }

  /**
   * Beeper lists no accounts while it starts. Only one that was first seen missing a day ago, and still is after
   * this host has been checking without a break, is gone. Time while the host was off proves nothing.
   */
  private stayedAway(missing: number): boolean {
    const now = this.now();
    if (now - this.lastCheck > BREAK_MS) this.awakeSince = now;
    this.lastCheck = now;
    return now - missing > DAY_MS && now - this.awakeSince >= SETTLE_MS;
  }

  private async fetchRange(range: Range, lease: AbortController): Promise<Page> {
    const first = await this.page(range, undefined, lease);
    return refreshRange(range, first, cursor => this.page(range, cursor, lease), MAX_MESSAGES);
  }

  private async page({ chat, userID }: Pick<Range, "chat" | "userID">, cursor: string | undefined, lease: AbortController): Promise<Page> {
    const signal = AbortSignal.any([lease.signal, AbortSignal.timeout(PAGE_TIMEOUT_MS)]);
    const query: Query = { read: "messages", accountID: chat.accountID, userID, chatID: chat.id, ...cursor && { cursor } };
    // Removed meanwhile: the late answer does not count, and neither does its failure.
    const result = await this.o.read(query, signal).finally(() => lease.signal.throwIfAborted());
    if (!("messages" in result) || !result.messages) throw new Error("Unexpected Beeper answer");
    return { at: this.now(), messages: result.messages, cursor: result.cursor };
  }

  /** Jobs of one chat never overlap. Dropping the chat aborts its lease, and its late answer is discarded. */
  private queued(key: string, job: (lease: AbortController) => Promise<void>): Promise<void> {
    const lease = this.stops.get(key) ?? new AbortController();
    this.stops.set(key, lease);
    const run = (this.chains.get(key) ?? Promise.resolve()).then(() => {
      lease.signal.throwIfAborted();
      return job(lease);
    });
    const settled: Promise<unknown> = run.catch(() => undefined).then(() => { if (this.chains.get(key) === settled) this.chains.delete(key); });
    this.chains.set(key, settled);
    return run;
  }

  private item(key: string, userID?: string): Item {
    const item = this.items.get(key);
    if (!item || (userID !== undefined && item.userID !== userID)) throw new NotKept();
    return item;
  }

  /** What Beeper answered. It is saved at the end of the run, and a failure is retried with the next one. */
  private put(key: string, item: Item): void {
    this.items = new Map([...this.items, [key, item]]);
    this.unsaved = true;
  }

  /** What the owner changed. It only counts once it is on the disk, so a failure changes nothing. */
  private commit(key: string, item: Item): void {
    this.write(new Map([...this.items, [key, item]]));
  }

  private flush(): void {
    if (!this.unsaved && !this.file.overdue) return;
    try { this.write(this.items); } catch { /* Every answer carries the problem until a later run succeeds. */ }
  }

  private write(items: ReadonlyMap<string, Item>): void {
    try {
      this.file.write(items);
    } catch {
      if (!this.file.overdue) this.storage = UNSAVED;
      this.o.log?.warning("Kept Beeper chats could not be saved");
      throw new BeeperError(UNSAVED);
    }
    this.items = items;
    this.unsaved = false;
    this.storage = undefined;
  }

  /** Memory first: whatever the disk says, a removed chat is not handed out again. Other chats are never touched. */
  private discard(matches: (accountID: string, chatID: string, userID?: string) => boolean, everything = false): BeeperError | undefined {
    const chosen = (key: string) => {
      const [accountID, chatID] = JSON.parse(key) as [string, string];
      return matches(accountID, chatID, this.items.get(key)?.userID);
    };
    for (const key of [...this.stops.keys()].filter(chosen)) {
      this.stops.get(key)?.abort(new NotKept());
      this.stops.delete(key);
    }
    const gone = [...this.items.keys()].filter(chosen);
    this.items = new Map([...this.items].filter(([key]) => !gone.includes(key)));
    // An earlier deletion may still be unfinished. Asking again must not look like success.
    if (!everything && !gone.length && !this.file.overdue) return undefined;
    try {
      if (everything) this.file.clear(); else this.file.write(this.items);
      this.unsaved = false;
      this.storage = undefined;
      return undefined;
    } catch {
      return this.keepRemoved(gone);
    }
  }

  private keepRemoved(keys: readonly string[]): BeeperError {
    this.unsaved = true;
    try {
      this.file.markRemoved(keys);
      this.storage = NOT_DELETED;
    } catch {
      this.storage = MAY_RETURN;
    }
    this.o.log?.warning("A removed Beeper chat is still on the disk");
    return new BeeperError(this.storage);
  }
}

function wire(item: Item): KeptThread {
  return hidden(item) ? outline(item) : packThread(item.thread, item.userID);
}

/** Which chat and since when. Nothing that was written in it or about it. */
function outline({ thread, userID }: Item): KeptThread {
  return { chat: thread.chat, userID, at: thread.at, paused: true, messages: [], cursor: null, changes: [], notes: [], decisions: [] };
}
