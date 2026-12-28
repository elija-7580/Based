// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { isGuest } from "./guest.js";
import { deviceNode } from "./storage.js";

// Every change counts, also one that ends in the same words again. Kept per tab, next to the text in its session.
const changes = new Map<string, number>();

// Per tab. Never put a guest's prompts in the owner's session or sync unsent text.
export function composerDraft(scope: string | undefined) {
  const key = "based:unsent:" + scope;
  const enabled = !!scope && !isGuest();
  function read() {
    try { return enabled ? sessionStorage.getItem(key) ?? "" : ""; }
    catch { return ""; }
  }
  function write(text: string) {
    if (!enabled) return;
    if (text !== read()) changes.set(key, revision() + 1);
    try {
      if (text) sessionStorage.setItem(key, text);
      else sessionStorage.removeItem(key);
    } catch { /* The live field still works in private mode. */ }
  }
  const revision = () => changes.get(key) ?? 0;
  /** `at`: the `revision` that was sent. Written anew in the same words, it is the next message and stays. */
  function acknowledge(sent: string, at = revision()) {
    if (at === revision() && read() === sent) write("");
  }
  return { read, write, acknowledge, revision };
}

// In the phone apps the tab ends with the app, so what was begun also lies on the device, by the id of that device: a new
// workspace sees nothing of the old one. Never synced, never for guests. `at` names the place, as older versions know it.
export function deviceDraft(scope: string, lasting = true, at = (device: string) => `based:unsent:${device}:${scope}`) {
  const tab = composerDraft(scope);
  let last: string | undefined;
  const own = () => { const device = lasting && !isGuest() ? deviceNode.get() : undefined; return device ? at(device) : undefined; };
  const device = (next?: string): string => {
    const key = own();
    if (!key) return "";
    try {
      if (next) localStorage.setItem(key, next);
      else if (next === "") localStorage.removeItem(key);
      return localStorage.getItem(key) ?? "";
    } catch { return ""; }
  };
  return {
    read: () => tab.read() || device(),
    /** `false`: the device still holds the state before (no room left). If the app ends now, what came after it is lost. */
    write(text: string): boolean { last = text; tab.write(text); return !own() || device(text) === text; },
    // Without room the device holds only the beginning of what was sent. That goes too, or it would come back as a second one.
    acknowledge(sent: string) {
      const mine = last === undefined ? tab.read() === sent : last === sent;
      if (mine) tab.write(""); else tab.acknowledge(sent);
      if (mine || device() === sent) device("");
    },
    /** What it belongs to was deleted. The tab keeps it, for "Undo". */
    leaveDevice() { device(""); },
  };
}

// A route can unmount while its request is in flight. Only the same workspace
// and draft share that delivery. Never keep draft contents in a global cache.
type Listener = (accepted?: string) => void;
const deliveries = new WeakMap<object, Map<string, { busy: boolean; listeners: Set<Listener> }>>();
export function draftDelivery(client: object, key: string) {
  let scopes = deliveries.get(client);
  if (!scopes) deliveries.set(client, scopes = new Map());
  const entry = () => {
    let value = scopes.get(key);
    if (!value) scopes.set(key, value = { busy: false, listeners: new Set() });
    return value;
  };
  const prune = () => {
    const value = scopes.get(key);
    if (value && !value.busy && !value.listeners.size) scopes.delete(key);
  };
  return {
    busy: () => scopes.has(key) && entry().busy,
    subscribe(listener: Listener) {
      entry().listeners.add(listener);
      return () => { scopes.get(key)?.listeners.delete(listener); prune(); };
    },
    begin() {
      const value = entry();
      if (value.busy) return false;
      value.busy = true;
      for (const listener of value.listeners) listener();
      return true;
    },
    finish(accepted?: string) {
      const value = entry();
      value.busy = false;
      for (const listener of value.listeners) listener(accepted);
      prune();
    },
  };
}
