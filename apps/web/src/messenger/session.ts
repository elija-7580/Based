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
  problem?: string;
}
const empty = (epoch: number): Session => ({ epoch, device: "", accounts: [], threads: [] });
let state = empty(0);
let scope: ReturnType<typeof syncConfig.get>;
let server: { url: string; token: string } | undefined;
const listeners = new Set<() => void>();
const pending = new Set<AbortController>();
function publish(next: Session) {
  state = next;
  for (const notify of listeners) notify();
}
function snapshot() {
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
  scope = syncConfig.get();
  publish({ ...empty(state.epoch), device, accounts });
}
export function updateThread(thread: Thread, patch: Partial<Pick<Thread, "draft" | "notes" | "decisions">>) {
  if (snapshot()?.threads.includes(thread)) publish({ ...state, threads: state.threads.map(t => t === thread ? { ...t, ...patch } : t) });
}
export function receive(chat: Chat, page: Parameters<typeof importPage>[1], older: boolean) {
  if (!snapshot()?.accounts.some(a => a.accountID === chat.accountID)) return;
  const match = (t: Thread) => threadKey(t.chat) === threadKey(chat);
  const thread = importPage(chat, page, state.threads.find(match), older);
  publish({ ...state, target: undefined, threads: [thread, ...state.threads.filter(t => !match(t))] });
}
export function removeThread(key: string) {
  publish({ ...state, target: undefined, threads: state.threads.filter(t => threadKey(t.chat) !== key) });
}
export function focusMessage(message?: Message) {
  if (message && !snapshot()?.threads.some(t => t.messages.includes(message))) return false;
  publish({ ...state, target: message });
  return true;
}
