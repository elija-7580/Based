// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useSyncExternalStore } from "react";
import { isGuest } from "../shell/guest.js";
import { workspaceKey } from "../shell/localWorkspace.js";
import { syncConfig } from "../shell/storage.js";
import { importPage, threadKey, type Account, type Chat, type Message, type Thread } from "./model.js";

/** Set on a device once the owner keeps or loads chats from the host here. Holds no content. */
export const KEPT_HERE = workspaceKey("based.beeper.kept");

export interface Gap { chat: Chat; at: number; kept?: boolean }
interface Session {
  epoch: number;
  device: string;
  accounts: Account[];
  threads: Thread[];
  target?: Message;
  gaps?: Gap[];
  problem?: string;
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
    unsubscribe = syncConfig.subscribe(disconnect);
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
  if (previous) return { chat, cursor: previous.cursor, messages: previous.messages.slice(-1).map(({ id, timestamp }) => ({ id, timestamp })) };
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
/** Takes over what the host keeps. Chats that live only in this tab stay as they are. */
export function adopt({ device, threads, gaps, problem }: HostChats, complete = true) {
  if (!snapshot()) return;
  if (!state.device && !threads.length && !gaps.length) {
    if (problem !== state.problem) publish({ ...state, problem });
    return;
  }
  const accounts = [...state.accounts];
  for (const { thread: { chat }, userID } of threads) {
    if (!accounts.some(a => a.accountID === chat.accountID)) accounts.push({ accountID: chat.accountID, network: chat.network, user: { id: userID } });
  }
  // Someone else uses this account in Beeper now. The host removes those chats with its next refresh.
  const own = threads.filter(({ thread, userID }) => accounts.some(a => a.accountID === thread.chat.accountID && a.user.id === userID));
  const next = new Map(own.map(({ thread }) => [threadKey(thread.chat), thread]));
  const off = new Set(gaps.map(g => threadKey(g.chat)));
  for (const key of [...next.keys(), ...off]) interrupted.delete(key);
  const current = state.threads.filter(t => !off.has(threadKey(t.chat)) && (next.has(threadKey(t.chat)) || !t.kept || !complete));
  const held = new Set(current.map(t => threadKey(t.chat)));
  const merged = [...[...next].filter(([key]) => !held.has(key)).map(([, thread]) => thread),
    ...current.map(t => reuse(t, next.get(threadKey(t.chat)) ?? t))];
  const target = state.target && merged.some(t => t.messages.includes(state.target!)) ? state.target : undefined;
  publish({ ...state, device: state.device || device, accounts, threads: merged, target, problem,
    gaps: [...(state.gaps ?? []).filter(g => !off.has(threadKey(g.chat)) && !next.has(threadKey(g.chat)) && (!g.kept || !complete)), ...gaps] });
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
