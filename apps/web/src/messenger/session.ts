// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useSyncExternalStore } from "react";
import { isGuest } from "../shell/guest.js";
import { syncConfig } from "../shell/storage.js";
import { importPage, threadKey, type Account, type Chat, type Message, type Thread } from "./model.js";

interface Session {
  epoch: number;
  device: string;
  accounts: Account[];
  threads: Thread[];
  target?: Message;
  gaps?: { chat: Chat; at: number }[];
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
function subscribe(fn: () => void) {
  listeners.add(fn);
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
export function updateThread(thread: Thread, patch: Partial<Pick<Thread, "draft" | "notes" | "decisions" | "localAccess">>) {
  if (snapshot()?.threads.includes(thread)) publish({ ...state, threads: state.threads.map(t => t === thread ? { ...t, ...patch } : t) });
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
