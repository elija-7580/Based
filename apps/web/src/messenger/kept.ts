// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { isGuest } from "../shell/guest.js";
import { syncConfig } from "../shell/storage.js";
import { bind, call, current, HostError, isGone, SAVE_MS, sendLast, still, unbind, type Answer, type Binding } from "./host.js";
import { applyPatch, DRAFT_LIMIT, patchOf, threadKey, unpackThread, type Chat, type KeptPatch, type KeptThread, type Thread } from "./model.js";
import { adopt, disconnect, dropKept, keepInTab, KEPT_HERE, markUnsaved, onKeptChange, removeThread, snapshot, warn } from "./session.js";

// Chats the owner keeps on the Based host. This device shows them and sends back only its own notes,
// decisions, drafts and local access. Messages are never uploaded and nothing here reaches Beeper.

const SYNC_MS = 5 * 60_000;
const TYPING_MS = 400;
const OFFLINE = "Could not reach Based. Kept chats show their last refresh.";
const TOO_LONG = `The draft is longer than ${DRAFT_LIMIT.toLocaleString("en")} characters. Shorten it to save it.`;

interface Ref { accountID: string; chatID: string; userID: string }
/** One stored copy. Its name and age, never what was written. */
export interface Copy { chat: Chat; userID: string; at: number }
export interface Copies { device: string; list: Copy[]; problem?: string | undefined; unreadable?: boolean | undefined }

/** What the host answered last, per chat. The difference to the screen is what still has to be saved. */
const synced = new Map<string, { thread: Thread; userID: string }>();
/** Changes of a chat that was paused before they were saved. The screen no longer holds them. */
const parked = new Map<string, Ref & { patch: KeptPatch }>();
let watching = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let queue: Promise<unknown> = Promise.resolve();
/** Only counts where the browser stores nothing, such as some private windows. */
let here = false;

const keptThreads = () => snapshot()?.threads.filter(t => t.kept) ?? [];
const shownAs = (key: string) => keptThreads().find(t => threadKey(t.chat) === key);

/** A new value each time, so other tabs of this device notice that something was chosen, revoked or deleted. */
function remember(on: boolean): void {
  here = on;
  try {
    localStorage.setItem(KEPT_HERE, String(Math.random()));
    if (!on) localStorage.removeItem(KEPT_HERE);
  } catch { /* See `here`. */ }
}
/** Whether this device shows the host's chats. */
export function remembered(): boolean {
  try { return !!localStorage.getItem(KEPT_HERE); } catch { return here; }
}

/** One request at a time, so an answer never describes a state from before the last save. */
function inOrder<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job);
  queue = run.catch(() => undefined);
  return run;
}

/** Whom the chat belongs to, as this tab knows it. The host refuses when someone else uses the account now. */
function personOf(chat: Chat): string | undefined {
  const key = threadKey(chat), session = snapshot();
  return synced.get(key)?.userID ?? session?.gaps?.find(g => threadKey(g.chat) === key)?.userID
    ?? session?.accounts.find(a => a.accountID === chat.accountID)?.user.id;
}
function refOf(chat: Chat, userID = personOf(chat)): Ref {
  if (!userID) throw new Error("Refresh accounts first.");
  return { accountID: chat.accountID, chatID: chat.id, userID };
}

/** The host's version plus whatever this person changed here and is not saved yet. */
function rebase(kept: KeptThread): Thread {
  const host = unpackThread(kept), key = threadKey(host.chat), { userID } = kept;
  const local = snapshot()?.threads.find(t => threadKey(t.chat) === key);
  const mine = personOf(host.chat) === userID, entry = synced.get(key), waiting = parked.get(key);
  synced.set(key, { thread: host, userID });
  parked.delete(key);
  if (!local) return waiting?.userID === userID ? applyPatch(host, waiting.patch) : host;
  if (!mine) return host;
  // A chat read only in this tab brings its notes and draft along. Local access is never carried over by itself.
  return applyPatch(host, patchOf(entry?.thread ?? { ...local, notes: undefined, decisions: undefined, draft: undefined }, local));
}

/** Runs within the queued job, before the next one looks at the chat. */
function place(answer: Answer, bound: Binding): void {
  still(bound);
  if (!answer.thread) return;
  adopt({ device: answer.device, threads: [{ thread: rebase(answer.thread), userID: answer.thread.userID }], gaps: [], problem: answer.problem }, false);
  schedule();
}

/** What is open for each chat right now, also for chats that are paused meanwhile. */
function openChanges(): (Ref & { key: string; patch: KeptPatch })[] {
  const live = keptThreads().flatMap(thread => {
    const key = threadKey(thread.chat), entry = synced.get(key), patch = entry && patchOf(entry.thread, thread);
    return patch ? [{ key, patch, ...refOf(thread.chat, entry.userID) }] : [];
  });
  return [...live, ...[...parked].map(([key, rest]) => ({ key, ...rest }))];
}

/** Revoked access goes alone, so nothing else in the same change can hold it up. */
const revocation = (patch: KeptPatch): KeptPatch | undefined => patch.localAccess === false ? { localAccess: false } : undefined;
const tooLong = ({ draft }: KeptPatch): boolean => (draft?.body.length ?? 0) > DRAFT_LIMIT;
function sendable(patch: KeptPatch): KeptPatch | undefined {
  const { draft: _draft, ...rest } = patch, fits = tooLong(patch) ? rest : patch;
  return Object.keys(fits).length ? fits : undefined;
}

async function savePart(key: string, ref: Ref, part: KeptPatch, bound: Binding): Promise<void> {
  const entry = synced.get(key), waiting = parked.get(key);
  await call({ do: "save", ...ref, ...part }, bound, SAVE_MS);
  if (entry && synced.get(key) === entry) synced.set(key, { ...entry, thread: applyPatch(entry.thread, part) });
  if (waiting && parked.get(key) === waiting) {
    const left = Object.fromEntries(Object.entries(waiting.patch).filter(([name]) => !(name in part))) as KeptPatch;
    if (Object.keys(left).length) parked.set(key, { ...waiting, patch: left }); else parked.delete(key);
  }
  // Other tabs of this device should not go on showing what was just revoked.
  if (part.localAccess === false && remembered()) remember(true);
}

/**
 * Saves every chat on its own. One that cannot be saved is marked and does not stop the others.
 * Returns true when the host no longer knows a chat, so the list has to be read again.
 */
async function saveAll(bound: Binding): Promise<boolean> {
  still(bound);
  const failed = new Map<string, string>();
  let stale = false, offline = false;
  for (const pick of [revocation, sendable]) for (const { key, patch: _patch, ...ref } of openChanges()) {
    const patch = openChanges().find(o => o.key === key)?.patch, part = patch && pick(patch);
    if (!part) continue;
    if (offline) { failed.set(key, OFFLINE); continue; }
    try {
      await savePart(key, ref, part, bound);
    } catch (e) {
      if (isGone(e) || (e instanceof HostError && denied(e))) throw e;
      if (e instanceof HostError && e.status === 404) { stale = true; continue; }
      offline = !(e instanceof HostError);
      failed.set(key, e instanceof HostError ? e.message : OFFLINE);
    }
  }
  still(bound);
  // Whatever got through meanwhile is no longer open.
  markUnsaved(new Map(openChanges().flatMap(({ key, patch }): [string, string][] => {
    const reason = tooLong(patch) ? TOO_LONG : failed.get(key);
    return reason ? [[key, reason]] : [];
  })));
  if (offline) warn(OFFLINE);
  return stale;
}
const denied = (e: HostError): boolean => e.status === 401 || e.status === 403;

async function load(bound: Binding): Promise<void> {
  const { device, threads = [], problem, unreadable } = await call({ do: "list" }, bound);
  if (!remembered()) forget();
  still(bound);
  const paused = threads.filter(t => t.paused), live = threads.filter(t => !t.paused);
  for (const { chat, userID } of paused) park(chat, userID);
  const people = new Map(threads.map(t => [threadKey(t.chat), t.userID])), keys = new Set(live.map(t => threadKey(t.chat)));
  for (const [key, { userID }] of [...parked]) if (people.get(key) !== userID) parked.delete(key);
  for (const key of [...synced.keys()]) if (!keys.has(key)) synced.delete(key);
  adopt({ device, problem, threads: live.map(t => ({ thread: rebase(t), userID: t.userID })),
    gaps: paused.map(({ chat, at, userID }) => ({ chat, at, userID, kept: true })) });
  if (!threads.length && !problem && !unreadable) remember(false);
}

/** The chat leaves the screen until Beeper answers again. What was typed meanwhile waits for it. */
function park(chat: Chat, userID: string): void {
  const key = threadKey(chat), entry = synced.get(key), thread = shownAs(key);
  if (!entry || !thread || entry.userID !== userID) return;
  const { localAccess, ...rest } = patchOf(entry.thread, thread) ?? {};
  // A failed refresh ends local access, also one that was given a moment ago. A revocation still has to arrive.
  const patch: KeptPatch = localAccess === false ? { ...rest, localAccess } : rest;
  if (Object.keys(patch).length) parked.set(key, { ...refOf(chat, userID), patch });
}

/** Before the session lets go of its chats for another reason. What is not saved yet outlives that. */
export function holdChanges(): void {
  for (const { chat } of keptThreads()) {
    const entry = synced.get(threadKey(chat));
    if (entry) park(chat, entry.userID);
  }
}

/** The list comes first: what was removed or revoked elsewhere disappears even if nothing can be saved. */
async function sync(bound: Binding): Promise<void> {
  let failure: unknown;
  try {
    await load(bound);
  } catch (e) {
    if (isGone(e) || (e instanceof HostError && (denied(e) || e.status === 404))) throw e;
    failure = e;
  }
  if (await saveAll(bound)) await load(bound);
  if (failure) throw failure;
}

function report(e: unknown, bound: Binding): void {
  if (isGone(e) || !current(bound) || (e instanceof HostError && !e.status)) return;
  if (!(e instanceof HostError)) return warn(OFFLINE);
  if (e.status !== 404 && !denied(e)) return warn(e.message);
  // Not the owner, or Beeper was switched off on the host. Nothing read before may stay visible.
  if (e.status !== 401) remember(false);
  clear();
  disconnect(e.status === 404 ? "Beeper is switched off on the Based host." : e.message);
}

function schedule(): void {
  clearTimeout(timer);
  const bound = bind();
  timer = setTimeout(() => {
    timer = undefined;
    // The chat may have been removed on another device. The next list shows what is left.
    void inOrder(() => saveAll(bound)).then(stale => { if (stale) void syncKept(); }).catch((e: unknown) => report(e, bound));
  }, TYPING_MS);
}

/** Forgets what the host said. Jobs that still wait find themselves unbound. */
function clear(): void {
  unbind();
  clearTimeout(timer);
  timer = undefined;
  queue = Promise.resolve();
  synced.clear();
  parked.clear();
}
/** The host's chats are no longer shown on this device: messages, search, previews and counters. */
function forget(): void {
  clear();
  dropKept();
}

/** Takes over the host's state and saves what is open. Never rejects. */
export function syncKept(): Promise<void> {
  if (isGuest()) return Promise.resolve();
  if (!remembered()) {
    // Another tab of this device deleted the copies or disconnected.
    if (synced.size || parked.size || keptThreads().length || snapshot()?.gaps?.some(g => g.kept)) forget();
    return Promise.resolve();
  }
  const bound = bind();
  return inOrder(() => sync(bound)).catch((e: unknown) => report(e, bound));
}

function lastSave(): void {
  for (const { key: _key, patch, ...ref } of openChanges()) {
    const part = sendable(patch);
    if (part) sendLast({ do: "save", ...ref, ...part });
  }
}

function watch(): void {
  if (watching) return;
  watching = true;
  onKeptChange(schedule);
  syncConfig.subscribe(() => {
    clear();
    // Once the session has let go of the old connection as well.
    queueMicrotask(() => void syncKept());
  });
  window.addEventListener("storage", e => {
    if (e.key !== KEPT_HERE && e.key !== null) return;
    if (remembered()) void syncKept(); else forget();
  });
  // Before the session clears itself on the same event.
  window.addEventListener("pagehide", lastSave, { capture: true });
  document.addEventListener("visibilitychange", () => void syncKept());
  setInterval(() => { if (document.visibilityState === "visible") void syncKept(); }, SYNC_MS);
}

/** Shows the host's chats on this device, now and after a reload. */
export function startKept(): void {
  if (!remembered()) remember(true);
  watch();
  void syncKept();
}

/** After a failed action the host knows best: it may have paused the chat or removed it. */
async function act<T>(body: object, done: (answer: Answer, bound: Binding) => T): Promise<T> {
  watch();
  const bound = bind();
  try {
    return await inOrder(async () => done(await call(body, bound), bound));
  } catch (e) {
    if (e instanceof HostError && remembered()) void syncKept();
    throw e instanceof HostError || isGone(e) ? e : new Error(OFFLINE);
  }
}

/** Local access is not sent along. It was given to this tab, and a kept chat is on every device. */
export async function keepChat(thread: Thread): Promise<void> {
  const last = thread.messages.at(-1), { userID } = refOf(thread.chat);
  const body = { do: "keep", chat: thread.chat, userID, cursor: thread.cursor, ...last && { oldest: { id: last.id, timestamp: last.timestamp } } };
  try {
    await act(body, (answer, bound) => {
      place(answer, bound);
      remember(true);
    });
  } catch (e) {
    // Without an answer the host may have kept it all the same. The next list tells.
    if (!(e instanceof HostError) && !isGone(e)) remember(true);
    throw e;
  }
}

export async function readKept(chat: Chat, older: boolean): Promise<void> {
  await act({ do: older ? "older" : "refresh", ...refOf(chat) }, place);
}

/** Deletes the host's copy. With `remove` the chat also leaves this tab. Returns what went wrong at the host, if anything. */
export async function releaseChat(chat: Chat, remove: boolean, userID?: string): Promise<string | undefined> {
  const key = threadKey(chat), ref = refOf(chat, userID);
  return act({ do: "drop", ...ref }, ({ kept, problem }) => {
    // The copy of someone who used this account before. What the present person chose stays.
    if (personOf(chat) === ref.userID) {
      const shown = snapshot()?.threads.find(t => threadKey(t.chat) === key);
      synced.delete(key);
      parked.delete(key);
      if (remove && (!shown || shown.kept)) removeThread(key); else keepInTab(key);
    }
    if (!kept && !problem) remember(false); else if (remembered()) remember(true);
    if (problem) warn(problem);
    return problem;
  });
}

/** Deletes every copy on the host, with notes and drafts. Chats read only in this tab stay. */
export async function releaseAll(): Promise<string | undefined> {
  return act({ do: "dropAll" }, ({ problem }) => {
    remember(false);
    forget();
    if (problem) warn(problem);
    return problem;
  });
}

/** This device stops showing the host's chats. The copies and everything saved with them stay there. */
export function leaveHere(): void {
  lastSave();
  remember(false);
  clear();
  disconnect();
}

/** Which copies exist, asked for by the owner. It shows no messages and turns nothing on. */
export function findCopies(): Promise<Copies> {
  return act({ do: "inventory" }, ({ device, threads = [], problem, unreadable }) =>
    ({ device, problem, unreadable, list: threads.map(({ chat, userID, at }) => ({ chat, userID, at })) }));
}
