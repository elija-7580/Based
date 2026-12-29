// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { DRAFT_PREFIX, draftKept, keepInTab, keepOnDevice, noRoom } from "./draftsOnDevice.js";
import { isGuest } from "./guest.js";

// Every change counts, also one that ends in the same words again. Kept per tab, next to the text in its session.
const changes = new Map<string, number>();

// Per tab. Never put a guest's prompts in the owner's session or sync unsent text.
// A copy on this device outlives the app (draftsOnDevice.ts). `tabOnly`: the caller keeps its own copy, or needs none.
export function composerDraft(scope: string | undefined, { tabOnly = false }: { tabOnly?: boolean } = {}) {
  const key = DRAFT_PREFIX + scope;
  const enabled = !!scope && !isGuest();
  function read() {
    try { return enabled ? noRoom.get(scope) ?? sessionStorage.getItem(key) ?? "" : ""; }
    catch { return ""; }
  }
  function write(text: string) {
    if (!enabled) return;
    if (text !== read()) changes.set(key, revision() + 1);
    const inTab = keepInTab(scope, text); // The live field still works in private mode.
    if (!tabOnly) keepOnDevice(scope, text, inTab);
  }
  const revision = () => changes.get(key) ?? 0;
  /** `at`: the `revision` that was sent. Written anew in the same words, it is the next message and stays. */
  function acknowledge(sent: string, at = revision()) {
    if (at === revision() && read() === sent) write("");
  }
  return { read, write, acknowledge, revision };
}

// In the phone apps the tab ends with the app, so what was begun also lies on the device (draftsOnDevice.ts), by the id of
// that device: a new workspace sees nothing of the old one. Never synced, never for guests.
export function deviceDraft(scope: string, lasting = true) {
  const draft = composerDraft(scope, { tabOnly: !lasting });
  return {
    ...draft,
    /** `false`: the device still holds the state before (no room left). If the app ends now, what came after it is lost. */
    kept: async (): Promise<boolean> => !lasting || isGuest() || draftKept(scope),
    /** What it belongs to was deleted. The tab keeps it, for "Undo". */
    leaveDevice() { if (lasting) keepOnDevice(scope, ""); },
  };
}

// A route can unmount while its request is in flight. Only the same workspace
// and draft share that delivery. Never keep draft contents in a global cache.
type Listener = (accepted?: string, edit?: { from: object; text: string }) => void;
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
    // Share live edits only with mounted views of this workspace and draft.
    changed(from: object, text: string) {
      const value = scopes.get(key);
      if (value) for (const listener of value.listeners) listener(undefined, { from, text });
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
