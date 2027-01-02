// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Chats the owner chose to keep on this host. Off by default, chat by chat. The same read-only requests as
// beeper-read.ts, repeated in the background, and one sealed file beside the database. Nothing here reaches
// the workspace, its sync, a model, an agent or the log, and nothing is ever written to Beeper.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { applyPatch, importPage, packThread, refreshRange, threadKey, unpackThread,
  type Chat, type KeptList, type KeptPatch, type KeptThread, type Message, type Page, type Thread } from "@based/brain/messenger";
import { z } from "zod";
import { BeeperError, chatID, chatShape, Denied, Gone, id, messageShape, timestamp, type Query, type readBeeper } from "./beeper-read.js";
import type { Logger } from "./log.js";
import { MailVault } from "./mail/store.js";

export const MAX_CHATS = 20;
export const MAX_MESSAGES = 500;
const DAY_MS = 86_400_000;
const INTERVAL_MS = 5 * 60_000;
const FIRST_RUN_MS = 5_000;
const PAGE_TIMEOUT_MS = 15_000;
const SEALED_FOR = "beeper";

const text = z.string().max(2048);
export const annotation = z.object({
  person: text.optional(), company: text.optional(), project: text.optional(), task: text.optional(), email: text.optional(),
  completedTask: z.boolean().optional(), confirmed: z.boolean().optional(), rejected: z.boolean().optional(),
  reason: z.enum(["Question for you", "Your promise", "Waiting for them"]).optional(), read: z.boolean().optional(),
}).strict();
export const draft = z.object({ body: z.string().max(20_000), original: id.optional() }).strict();
export const decision = z.number().min(0).max(8.64e15);
const stored = z.object({ v: z.literal(1), threads: z.array(z.object({
  chat: chatShape, userID: id, messages: z.array(messageShape.extend({ isSender: z.boolean() })), at: z.number(), cursor: id.nullable(),
  changes: z.array(id), localAccess: z.boolean().optional(), draft: draft.optional(), notes: z.array(z.tuple([id, annotation])),
  decisions: z.array(z.tuple([id, decision])), paused: z.boolean().optional(), found: z.array(z.tuple([id, z.number()])),
})) });

/** What the client already shows when the owner keeps a chat. The host reads the same range itself. */
export const keepRequest = z.object({
  chat: chatShape.extend({ id: chatID }), userID: id, cursor: id.nullable(), oldest: z.object({ id, timestamp }).strict().optional(), localAccess: z.boolean().optional(),
});
export type KeepRequest = z.infer<typeof keepRequest>;

/** The chat is not (or no longer) kept here. */
export class NotKept extends BeeperError {
  constructor() { super("This chat is no longer kept on the Based host."); }
}

interface Item { thread: Thread; userID: string; found: ReadonlyMap<string, number>; paused: boolean }
type Read = (input: Query, signal: AbortSignal) => ReturnType<typeof readBeeper>;
type Selection = { accountID?: string | undefined; chatID?: string | undefined; userID?: string | undefined };

export interface BeeperKeptOptions { read: Read; file?: string | undefined; log?: Logger | undefined; now?: (() => number) | undefined }

/** `<db>.beeper`. Without a database file kept chats live in memory only. */
export function beeperFile(db: string | undefined): string | undefined {
  return db && db !== ":memory:" ? db.replace(/(\.sqlite)?$/, ".beeper") : undefined;
}

/** Also takes a half-written copy along, in case the host stopped while saving. */
export function removeKept(file: string): void {
  for (const path of [file, file + ".tmp"]) rmSync(path, { force: true });
}

export class BeeperKept {
  private items: ReadonlyMap<string, Item> = new Map();
  private problem: string | undefined;
  private readonly stops = new Map<string, AbortController>();
  private readonly chains = new Map<string, Promise<unknown>>();
  private vault: MailVault | undefined;
  private readonly now: () => number;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private cycle: Promise<void> | undefined;

  constructor(private readonly o: BeeperKeptOptions) {
    this.now = o.now ?? Date.now;
    this.load();
  }

  get size(): number { return this.items.size; }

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

  /** From memory, without asking Beeper. A paused chat hands out no content. */
  list(): KeptList {
    return { device: hostname(), at: this.now(), threads: [...this.items.values()].map(wire), problem: this.problem };
  }

  async keep(request: KeepRequest): Promise<KeptThread> {
    const { chat, userID } = request, key = threadKey(chat);
    if (this.items.get(key) && this.items.get(key)?.userID !== userID) this.drop(chat);
    if (!this.items.has(key)) {
      const room = () => { if (this.items.size >= MAX_CHATS) throw new BeeperError(`You can keep up to ${MAX_CHATS} chats. Remove one first.`); };
      room();
      await this.queued(key, async lease => {
        const page = await this.fetchRange({ chat, userID, cursor: request.cursor, messages: request.oldest ? [request.oldest] : [] }, lease);
        if (this.items.has(key)) return;
        room();
        // Everything was already on screen when the owner chose it. Nothing counts as new.
        this.set(key, { thread: { ...importPage(chat, page), changes: [], kept: true, localAccess: !!request.localAccess }, userID, found: new Map(), paused: false });
      });
    } else if (this.items.get(key)?.paused) await this.refreshItem(key);
    return this.one(chat);
  }

  async refresh(chat: Pick<Chat, "accountID" | "id">): Promise<KeptThread> {
    await this.refreshItem(threadKey(chat));
    this.save();
    return this.one(chat);
  }

  async older(chat: Pick<Chat, "accountID" | "id">): Promise<KeptThread> {
    const key = threadKey(chat);
    await this.queued(key, async lease => {
      const item = this.item(key), { cursor, messages } = item.thread;
      if (item.paused) throw new BeeperError("Refresh this chat first.");
      if (!cursor) return;
      if (messages.length >= MAX_MESSAGES) throw new BeeperError(`The host keeps the latest ${MAX_MESSAGES} messages of a chat.`);
      const page = await this.page({ chat: item.thread.chat, userID: item.userID }, cursor, lease);
      const current = this.item(key);
      this.set(key, { ...current, thread: importPage(current.thread.chat, page, current.thread, true) });
    });
    return this.one(chat);
  }

  /** Notes, decisions, the draft and local access. Never messages. */
  patch(chat: Pick<Chat, "accountID" | "id">, patch: KeptPatch): void {
    const key = threadKey(chat), item = this.item(key);
    const thread = applyPatch(item.thread, patch);
    // A failed refresh ends local access. A late save from another device must not bring it back.
    this.set(key, { ...item, thread: item.paused ? { ...thread, localAccess: false } : thread });
  }

  /** Ends running requests first. Without a selection everything goes. */
  drop(selection: Selection = {}): void {
    const matches = (key: string) => {
      const [accountID, chatID] = JSON.parse(key) as [string, string];
      const userID = this.items.get(key)?.userID;
      return (selection.accountID ?? accountID) === accountID && (selection.chatID ?? chatID) === chatID
        && (selection.userID ?? userID) === userID;
    };
    for (const key of [...this.stops.keys()].filter(matches)) {
      this.stops.get(key)?.abort();
      this.stops.delete(key);
    }
    this.items = new Map([...this.items].filter(([key]) => !matches(key)));
    if (!this.items.size) this.problem = undefined;
    this.save();
  }

  /** Every failure that says something about access, also one seen by the plain read route. */
  failed(error: unknown, accountID?: string, userID?: string): void {
    if (error instanceof Denied) {
      if (!this.items.size) return;
      this.drop();
      this.problem = error.message + " Kept chats were removed from the host.";
      this.o.log?.warning("Beeper access ended, kept chats removed");
    } else if (error instanceof Gone && error.replaced && accountID) {
      // Another person is signed in now. Nothing of the previous one may stay.
      for (const item of [...this.items.values()].filter(i => i.thread.chat.accountID === accountID && i.userID === userID)) {
        this.drop({ accountID, chatID: item.thread.chat.id });
      }
    }
  }

  /** One chat after the other. A failed one never moves the others or its own last successful time. */
  refreshAll(): Promise<void> {
    this.cycle ??= (async () => {
      for (const key of [...this.items.keys()]) {
        if (this.items.has(key)) await this.refreshItem(key).catch(() => undefined);
      }
      this.save();
    })().finally(() => { this.cycle = undefined; });
    return this.cycle;
  }

  private refreshItem(key: string): Promise<void> {
    return this.queued(key, async lease => {
      const before = this.item(key), { chat } = before.thread;
      try {
        const page = await this.fetchRange({ ...before.thread, userID: before.userID }, lease);
        // Notes may have changed while Beeper answered.
        const current = this.item(key), thread = importPage(chat, page, current.thread);
        const visible = new Set(thread.messages.map(m => m.id)), now = this.now();
        const found = new Map([...current.found, ...thread.changes.map(m => [m, now] as const)]
          .filter(([m, at]) => visible.has(m) && now - at < DAY_MS));
        this.put(key, { ...current, paused: false, found, thread: { ...thread, changes: [...found.keys()] } });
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
    // Beeper lists no accounts while it starts. Only an account that stays away for a day is gone.
    if (e instanceof Gone && this.now() - item.thread.at > DAY_MS) return this.drop({ accountID, chatID });
    this.put(key, { ...item, paused: true, thread: { ...item.thread, localAccess: false } });
  }

  private async fetchRange(range: { chat: Chat; userID: string; cursor: string | null; messages: Pick<Message, "id" | "timestamp">[] }, lease: AbortController): Promise<Page> {
    const first = await this.page(range, undefined, lease);
    return refreshRange(range, first, cursor => this.page(range, cursor, lease), MAX_MESSAGES);
  }

  private async page({ chat, userID }: { chat: Chat; userID: string }, cursor: string | undefined, lease: AbortController): Promise<Page> {
    const signal = AbortSignal.any([lease.signal, AbortSignal.timeout(PAGE_TIMEOUT_MS)]);
    const result = await this.o.read({ read: "messages", accountID: chat.accountID, userID, chatID: chat.id, ...cursor && { cursor } }, signal);
    lease.signal.throwIfAborted();
    if (!("messages" in result)) throw new Error("Unexpected Beeper answer");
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

  private item(key: string): Item {
    const item = this.items.get(key);
    if (!item) throw new NotKept();
    return item;
  }

  private one(chat: Pick<Chat, "accountID" | "id">): KeptThread { return wire(this.item(threadKey(chat))); }

  private put(key: string, item: Item): void {
    this.items = new Map([...this.items, [key, item]]);
    this.problem = undefined;
  }

  private set(key: string, item: Item): void {
    this.put(key, item);
    this.save();
  }

  /** The key is only created once something is kept. */
  private sealer(): MailVault {
    this.vault ??= new MailVault(this.o.file && this.o.file + ".key");
    return this.vault;
  }

  private save(): void {
    const { file, log } = this.o;
    if (!file) return;
    try {
      if (!this.items.size) {
        removeKept(file);
        return;
      }
      const threads = [...this.items.values()].map(({ thread, userID, paused, found }) => ({ ...packThread(thread, userID), paused, found: [...found] }));
      writeFileSync(file + ".tmp", this.sealer().seal(SEALED_FOR, JSON.stringify({ v: 1, threads })), { mode: 0o600 });
      renameSync(file + ".tmp", file);
    } catch {
      this.problem = "The Based host could not save the kept chats. Check its free space.";
      log?.warning("Kept Beeper chats could not be saved");
    }
  }

  private load(): void {
    const { file, log } = this.o;
    if (!file || !existsSync(file)) return;
    try {
      const { threads } = stored.parse(JSON.parse(this.sealer().open(SEALED_FOR, readFileSync(file)) ?? ""));
      this.items = new Map(threads.map(kept => [threadKey(kept.chat), { thread: unpackThread(kept), userID: kept.userID, paused: !!kept.paused, found: new Map(kept.found) }]));
    } catch {
      this.problem = "The kept chats on this host could not be read. Choose them again.";
      log?.warning("Kept Beeper chats could not be read");
    }
  }
}

function wire({ thread, userID, paused }: Item): KeptThread {
  if (!paused) return packThread(thread, userID);
  return { chat: thread.chat, userID, at: thread.at, paused, messages: [], cursor: null, changes: [], notes: [], decisions: [] };
}
