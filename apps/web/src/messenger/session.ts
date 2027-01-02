// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useSyncExternalStore } from "react";
import { isGuest } from "../shell/guest.js";
import { workspaceKey } from "../shell/localWorkspace.js";
import { syncConfig } from "../shell/storage.js";
import { importPage, threadKey, type Account, type Chat, type Message, type Thread } from "./model.js";

/** Set on a device once the owner keeps or loads chats from the host here. Holds no content. */
export const KEPT_HERE = workspaceKey("based.beeper.kept");

export interface Gap { chat: Chat; at: number; kept?: boolean; userID?: string }
/** `fromHost`: only known from the host's kept chats, not read from Beeper by this tab. */
interface KnownAccount extends Account { fromHost?: boolean }
interface Session {
  epoch: number;
  device: string;
  accounts: KnownAccount[];
  threads: Thread[];
  target?: Message;
  gaps?: Gap[];
  problem?: string;
  /** Kept chats with changes the host does not have yet, and why. */
  unsaved?: ReadonlyMap<string, string>;
}
const empty = (epoch: number): Session => ({ epoch, device: "", accounts: [], threads: [] });
let state = empty(0);
const interrupted = new Map<string, Thread>();
let scope: ReturnType<typeof syncConfig.get>;
let server: { url: string; token: string } | undefined;
const listeners = new Set<() => void>();
const pending = new Set<AbortController>();
function publish(next: Session) {
  state = next;
  for (const notify of listeners) notify();
}
export function snapshot() {
  return state.device && (isGuest() || scope !== syncConfig.get()) ? undefined : state;
}
export function useBeeper() {
  return useSyncExternalStore(subscribe, snapshot);
}
/** Goes up with every disconnect. Work that started before must not touch the session after it. */
export const sessionEpoch = (): number => state.epoch;
let resumed = false;
/** Chats kept on the host come back without a click, but only where the owner chose that before. */
function resume() {
  if (resumed || isGuest()) return;
  try { if (!localStorage.getItem(KEPT_HERE)) return; } catch { return; }
  resumed = true;
  void import("./kept.js").then(m => m.startKept(), () => { resumed = false; });
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  resume();
  return () => { listeners.delete(fn); };
}
export function disconnect(problem?: string) {
  for (const controller of pending) controller.abort();
  pending.clear();
  interrupted.clear();
  server = undefined;
  scope = undefined;
  publish({ ...empty(state.epoch + 1), problem });
}
let unsubscribe: (() => void) | undefined;
export function beginRead(controller: AbortController) {
  if (!unsubscribe) {
    unsubscribe = syncConfig.subscribe(() => disconnect());
    window.addEventListener("pagehide", () => disconnect());
  }
  const config = syncConfig.get();
  pending.add(controller);
  return {
    accepts(candidate: { url: string; token: string }) {
      if (controller.signal.aborted || isGuest() || config !== syncConfig.get() || !snapshot()) return false;
      if (server && (candidate.url !== server.url || candidate.token !== server.token)) return false;
      scope = config;
      server = candidate;
      return true;
    },
    finish() { pending.delete(controller); },
  };
}
export function connect(device: string, accounts: Account[]) {
  interrupted.clear();
  scope = syncConfig.get();
  publish({ ...empty(state.epoch), device, accounts });
}
/** A new look at the same connection. Chats of accounts that left or changed hands go, the others stay. */
export function refreshAccounts(accounts: Account[]) {
  if (!snapshot()) return;
  const same = ({ accountID }: Chat) => accounts.some(a => a.accountID === accountID && a.user.id === state.accounts.find(b => b.accountID === accountID)?.user.id);
  for (const [key, { chat }] of interrupted) if (!same(chat)) interrupted.delete(key);
  publish({ ...state, accounts, target: undefined, threads: state.threads.filter(t => same(t.chat)), gaps: state.gaps?.filter(g => same(g.chat)) });
}
let changed: (() => void) | undefined;
/** Called after the owner changed notes, decisions, the draft or local access of a kept chat. */
export function onKeptChange(fn: () => void) { changed = fn; }
export function updateThread(thread: Thread, patch: Partial<Pick<Thread, "draft" | "notes" | "decisions" | "localAccess">>) {
  if (!snapshot()?.threads.includes(thread)) return;
  publish({ ...state, threads: state.threads.map(t => t === thread ? { ...t, ...patch } : t) });
  if (thread.kept) changed?.();
}
export function receive(chat: Chat, page: Parameters<typeof importPage>[1], older: boolean) {
  if (!snapshot()?.accounts.some(a => a.accountID === chat.accountID)) return;
  const match = (t: Thread) => threadKey(t.chat) === threadKey(chat);
  const thread = importPage(chat, page, state.threads.find(match) ?? interrupted.get(threadKey(chat)), older);
  interrupted.delete(threadKey(chat));
  publish({ ...state, target: undefined, threads: [thread, ...state.threads.filter(t => !match(t))], gaps: state.gaps?.filter(g => !matchChat(g.chat, chat)) });
}
const matchChat = (a: Chat, b: Chat) => threadKey(a) === threadKey(b);
export function pauseThread(chat: Chat) {
  const thread = snapshot()?.threads.find(t => matchChat(t.chat, chat));
  if (!thread) return;
  interrupted.set(threadKey(chat), { ...thread, localAccess: false });
  publish({ ...state, target: undefined, gaps: [...state.gaps ?? [], { chat, at: thread.at }],
    threads: state.threads.filter(t => t !== thread) });
}
export function refreshWindow(chat: Chat) {
  if (!snapshot()) return;
  const previous = state.threads.find(t => matchChat(t.chat, chat)) ?? interrupted.get(threadKey(chat));
  if (previous) return { chat, cursor: previous.cursor, trimmed: previous.trimmed, messages: previous.messages.slice(-1).map(({ id, timestamp }) => ({ id, timestamp })) };
}
export function removeThread(key: string) {
  interrupted.delete(key);
  publish({ ...state, target: undefined, gaps: state.gaps?.filter(g => threadKey(g.chat) !== key), threads: state.threads.filter(t => threadKey(t.chat) !== key) });
}
export function focusMessage(message?: Message) {
  if (message && !snapshot()?.threads.some(t => t.messages.includes(message))) return false;
  publish({ ...state, target: message });
  return true;
}

export interface HostChats {
  device: string;
  threads: { thread: Thread; userID: string }[];
  gaps: Gap[];
  problem?: string | undefined;
}
const userOf = (accounts: readonly Account[], accountID: string): string | undefined => accounts.find(a => a.accountID === accountID)?.user.id;

/** An account this tab read itself counts. Otherwise the host's newest chat says who uses it now. */
function knownAccounts(accounts: readonly KnownAccount[], threads: HostChats["threads"]): KnownAccount[] {
  const own = new Set(accounts.filter(a => !a.fromHost).map(a => a.accountID));
  const listed = new Map<string, KnownAccount>();
  for (const { thread: { chat }, userID } of [...threads].sort((a, b) => a.thread.at - b.thread.at)) {
    if (!own.has(chat.accountID)) listed.set(chat.accountID, { accountID: chat.accountID, network: chat.network, user: { id: userID }, fromHost: true });
  }
  const held = new Set(accounts.map(a => a.accountID));
  return [...accounts.map(a => listed.get(a.accountID) ?? a), ...[...listed.values()].filter(a => !held.has(a.accountID))];
}

/** Takes over what the host keeps. Chats that live only in this tab stay as they are. */
export function adopt({ device, threads, gaps, problem }: HostChats, complete = true): void {
  if (!snapshot()) return;
  if (!state.device && !threads.length && !gaps.length) {
    if (problem !== state.problem) publish({ ...state, problem });
    return;
  }
  const accounts = knownAccounts(state.accounts, threads);
  // Someone else uses this account in Beeper now. What the previous person read here goes, and the host
  // removes the chats it still holds for them with its next refresh.
  const same = ({ accountID }: Chat) => [undefined, userOf(accounts, accountID)].includes(userOf(state.accounts, accountID));
  const mine = (accountID: string, userID?: string) => !userID || [undefined, userID].includes(userOf(accounts, accountID));
  const next = new Map(threads.filter(t => mine(t.thread.chat.accountID, t.userID)).map(({ thread }) => [threadKey(thread.chat), thread]));
  const waiting = gaps.filter(g => mine(g.chat.accountID, g.userID));
  const off = new Set(gaps.map(g => threadKey(g.chat)));
  for (const [key, { chat }] of interrupted) if (next.has(key) || off.has(key) || !same(chat)) interrupted.delete(key);
  const current = state.threads.filter(t => same(t.chat) && !off.has(threadKey(t.chat)) && (next.has(threadKey(t.chat)) || !t.kept || !complete));
  const held = new Set(current.map(t => threadKey(t.chat)));
  const merged = [...[...next].filter(([key]) => !held.has(key)).map(([, thread]) => thread),
    ...current.map(t => reuse(t, next.get(threadKey(t.chat)) ?? t))];
  const target = state.target && merged.some(t => t.messages.includes(state.target!)) ? state.target : undefined;
  publish({ ...state, device: state.device || device, accounts, threads: merged, target, problem, gaps: [...(state.gaps ?? [])
    .filter(g => same(g.chat) && !off.has(threadKey(g.chat)) && !next.has(threadKey(g.chat)) && (!g.kept || !complete)), ...waiting] });
}
/** Unchanged messages keep their identity, so an opened one stays open after a refresh. */
function reuse(before: Thread, after: Thread): Thread {
  if (before === after) return after;
  const known = new Map(before.messages.map(m => [m.id, m]));
  return { ...after, messages: after.messages.map(m => {
    const old = known.get(m.id);
    return old && old.text === m.text && old.timestamp === m.timestamp && old.senderID === m.senderID && old.senderName === m.senderName && old.isSender === m.isSender ? old : m;
  }) };
}
/** The host forgot this chat. What is on screen stays until the tab closes. */
export function keepInTab(key: string) {
  if (!snapshot()) return;
  publish({ ...state, threads: state.threads.map(t => threadKey(t.chat) === key ? { ...t, kept: undefined } : t), gaps: state.gaps?.filter(g => !g.kept || threadKey(g.chat) !== key) });
}
export function warn(problem: string) {
  if (snapshot() && problem !== state.problem) publish({ ...state, problem });
}
/** The host's chats may no longer be shown on this device. What this tab read by itself stays. */
export function dropKept(): void {
  const stale = state.threads.some(t => t.kept) || !!state.gaps?.some(g => g.kept) || state.accounts.some(a => a.fromHost);
  if (!stale || !snapshot()) return;
  for (const [key, thread] of interrupted) if (thread.kept) interrupted.delete(key);
  const threads = state.threads.filter(t => !t.kept), gaps = state.gaps?.filter(g => !g.kept);
  const held = new Set([...threads, ...gaps ?? []].map(({ chat }) => chat.accountID));
  const accounts = state.accounts.filter(a => !a.fromHost || held.has(a.accountID));
  if (!accounts.length) return disconnect();
  const target = state.target && threads.some(t => t.messages.includes(state.target!)) ? state.target : undefined;
  publish({ ...state, accounts, threads, gaps, target, problem: undefined, unsaved: undefined });
}
export function markUnsaved(unsaved: ReadonlyMap<string, string>): void {
  const before = state.unsaved;
  const unchanged = (before?.size ?? 0) === unsaved.size && [...unsaved].every(([key, reason]) => before?.get(key) === reason);
  if (!unchanged && snapshot()) publish({ ...state, unsaved });
}
