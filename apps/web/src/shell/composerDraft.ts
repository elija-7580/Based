// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { DRAFT_PREFIX, keepOnDevice } from "./draftsOnDevice.js";
import { isGuest } from "./guest.js";

// Per tab. Never put a guest's prompts in the owner's session or sync unsent text.
// A copy on this device outlives the app (draftsOnDevice.ts). `tabOnly`: the caller keeps its own copy, or needs none.
export function composerDraft(scope: string | undefined, { tabOnly = false }: { tabOnly?: boolean } = {}) {
  const key = DRAFT_PREFIX + scope;
  const enabled = !!scope && !isGuest();
  function read() {
    try { return enabled ? sessionStorage.getItem(key) ?? "" : ""; }
    catch { return ""; }
  }
  function write(text: string) {
    if (!enabled) return;
    try {
      if (text) sessionStorage.setItem(key, text);
      else sessionStorage.removeItem(key);
    } catch { /* The live field still works in private mode. */ }
    if (!tabOnly) keepOnDevice(scope, text);
  }
  function acknowledge(sent: string) {
    if (read() === sent) write("");
  }
  return { read, write, acknowledge };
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
