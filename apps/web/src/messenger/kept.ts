// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { isGuest } from "../shell/guest.js";
import { syncConfig } from "../shell/storage.js";
import { serverAccess } from "../mail/store.js";
import { applyPatch, patchOf, threadKey, unpackThread, type Chat, type KeptThread, type Thread } from "./model.js";
import { adopt, beginRead, disconnect, keepInTab, KEPT_HERE, onKeptChange, removeThread, snapshot, warn } from "./session.js";

// Chats the owner keeps on the Based host. This device shows them and sends back only its own notes,
// decisions, drafts and local access. Messages are never uploaded and nothing here reaches Beeper.

const SYNC_MS = 5 * 60_000;
const SAVE_MS = 400;
const OFFLINE = "Could not reach Based. Kept chats show their last refresh.";

interface Answer { device: string; thread?: KeptThread; threads?: KeptThread[]; kept?: number; problem?: string }
class HostError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** What the host answered last, per chat. The difference to the screen is what still has to be saved. */
const synced = new Map<string, Thread>();
let access: { url: string; token: string } | undefined;
let started = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let queue: Promise<unknown> = Promise.resolve();

const source = (chat: Chat) => ({ accountID: chat.accountID, chatID: chat.id });
const keptThreads = () => snapshot()?.threads.filter(t => t.kept) ?? [];
const post = (server: { url: string; token: string }, body: object, more: RequestInit = {}) => fetch(server.url.replace(/\/+$/, "") + "/beeper/v1/kept", {
  method: "POST", cache: "no-store", redirect: "error",
  headers: { Authorization: "Bearer " + server.token, "Content-Type": "application/json" }, body: JSON.stringify(body), ...more,
});

function remember(on: boolean) {
  try {
    if (on) localStorage.setItem(KEPT_HERE, "1"); else localStorage.removeItem(KEPT_HERE);
  } catch { /* Private mode: the owner finds the chats again with "Find accounts". */ }
}
function remembered(): boolean {
  try { return !!localStorage.getItem(KEPT_HERE); } catch { return false; }
}

/** One request at a time, so an answer never describes a state from before the last save. */
function inOrder<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job);
  queue = run.catch(() => undefined);
  return run;
}

async function call(body: object): Promise<Answer> {
  const controller = new AbortController();
  const request = beginRead(controller);
  try {
    const server = await serverAccess();
    if (!server || !request.accepts(server)) throw new DOMException("The connection changed.", "AbortError");
    access = server;
    const response = await post(server, body, { signal: controller.signal });
    const answer = await response.json().catch(() => null) as (Partial<Answer> & { error?: unknown }) | null;
    if (!response.ok || !answer?.device) {
      throw new HostError(typeof answer?.error === "string" ? answer.error : "Check your Based connection and sign in as the owner.", response.status);
    }
    if (!request.accepts(server)) throw new DOMException("The connection changed.", "AbortError");
    return answer as Answer;
  } finally { request.finish(); }
}

/** The host's version plus whatever was changed here and is not saved yet. */
function rebase(kept: KeptThread): Thread {
  const host = unpackThread(kept), key = threadKey(host.chat);
  const local = snapshot()?.threads.find(t => threadKey(t.chat) === key);
  // A chat read only in this tab brings its notes and draft along. Local access is never carried over by itself.
  const before = synced.get(key) ?? (local && { ...local, notes: undefined, decisions: undefined, draft: undefined });
  synced.set(key, host);
  return local && before ? applyPatch(host, patchOf(before, local)) : host;
}

function place(answer: Answer) {
  if (!answer.thread) return;
  const { userID } = answer.thread;
  adopt({ device: answer.device, threads: [{ thread: rebase(answer.thread), userID }], gaps: [] }, false);
  schedule();
}

async function saveAll(): Promise<void> {
  for (const { chat } of keptThreads()) {
    const key = threadKey(chat), before = synced.get(key), now = keptThreads().find(t => threadKey(t.chat) === key);
    const patch = before && now && patchOf(before, now);
    if (!patch) continue;
    await call({ do: "save", ...source(chat), ...patch });
    synced.set(key, applyPatch(before, patch));
  }
}

async function load(): Promise<void> {
  const { device, threads = [], problem } = await call({ do: "list" });
  const live = threads.filter(t => !t.paused), keys = new Set(live.map(t => threadKey(t.chat)));
  for (const key of synced.keys()) if (!keys.has(key)) synced.delete(key);
  adopt({ device, problem, threads: live.map(t => ({ thread: rebase(t), userID: t.userID })),
    gaps: threads.filter(t => t.paused).map(({ chat, at }) => ({ chat, at, kept: true })) });
  if (!threads.length && !problem) remember(false);
}

function report(e: unknown) {
  if (e instanceof DOMException && e.name === "AbortError") return;
  if (!(e instanceof HostError)) return warn(OFFLINE);
  if (e.status >= 500 || e.status === 400) return warn(e.message);
  synced.clear();
  // Not the owner, or Beeper was switched off on the host. Nothing read before may stay visible.
  if (e.status === 403 || e.status === 404) remember(false);
  disconnect(e.status === 404 ? "Beeper is switched off on the Based host." : e.message);
}

function schedule() {
  if (timer !== undefined) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    // The chat may have been removed on another device. The next list shows what is left.
    void inOrder(saveAll).catch(e => e instanceof HostError && e.status === 404 ? syncKept() : report(e));
  }, SAVE_MS);
}

/** Saves what is open and takes over the host's state. Never rejects. */
export function syncKept(): Promise<void> {
  if (isGuest() || !remembered()) return Promise.resolve();
  return inOrder(async () => {
    try {
      await saveAll();
    } catch (e) {
      if (!(e instanceof HostError) || e.status !== 404) throw e;
    }
    await load();
  }).catch(report);
}

/** The page is going away, so there is no answer to wait for. Anything larger was saved while typing. */
function lastSave() {
  if (!access) return;
  for (const thread of keptThreads()) {
    const before = synced.get(threadKey(thread.chat)), patch = before && patchOf(before, thread);
    if (patch) void post(access, { do: "save", ...source(thread.chat), ...patch }, { keepalive: true }).catch(() => undefined);
  }
}

export function startKept(): void {
  remember(true);
  if (!started) {
    started = true;
    onKeptChange(schedule);
    syncConfig.subscribe(() => {
      synced.clear();
      access = undefined;
      void syncKept();
    });
    // Before the session clears itself on the same event.
    window.addEventListener("pagehide", lastSave, { capture: true });
    document.addEventListener("visibilitychange", () => void syncKept());
    setInterval(() => { if (document.visibilityState === "visible") void syncKept(); }, SYNC_MS);
  }
  void syncKept();
}

/** After a failed action the host knows best: it may have paused the chat or removed it. */
async function act(body: object): Promise<Answer> {
  try {
    return await inOrder(() => call(body));
  } catch (e) {
    if (e instanceof HostError && remembered()) void syncKept();
    throw e instanceof HostError || e instanceof DOMException ? e : new Error(OFFLINE);
  }
}

export async function keepChat(thread: Thread): Promise<void> {
  const userID = snapshot()?.accounts.find(a => a.accountID === thread.chat.accountID)?.user.id;
  if (!userID) return;
  const last = thread.messages.at(-1);
  place(await act({ do: "keep", chat: thread.chat, userID, cursor: thread.cursor, localAccess: !!thread.localAccess,
    ...last && { oldest: { id: last.id, timestamp: last.timestamp } } }));
  startKept();
}

export async function readKept(chat: Chat, older: boolean): Promise<void> {
  place(await act({ do: older ? "older" : "refresh", ...source(chat) }));
}

/** Deletes the host's copy. With `remove` the chat also leaves this tab. */
export async function releaseChat(chat: Chat, remove: boolean): Promise<void> {
  const { kept } = await act({ do: "drop", ...source(chat) });
  const key = threadKey(chat);
  synced.delete(key);
  if (remove) removeThread(key); else keepInTab(key);
  if (!kept) remember(false);
}

export async function releaseAll(): Promise<void> {
  await act({ do: "drop" });
  synced.clear();
  remember(false);
  disconnect();
}
