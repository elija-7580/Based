// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useLayoutEffect, useSyncExternalStore } from "react";
import { composerDraft } from "../shell/composerDraft.js";

const workspaces = new WeakMap<object, ReturnType<typeof inputs>>();
function inputs() {
  const editors = new Map<HTMLTextAreaElement, { key: string; home: boolean }>();
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach(fn => fn());
  const selection = (key: string, el: HTMLTextAreaElement) => ({
    key, revision: composerDraft(key).revision(), focused: el === document.activeElement,
    start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection,
  });
  let previous: ReturnType<typeof selection> | undefined;
  const chat = (key: string) => {
    for (const [field, editor] of editors) if (!editor.home && editor.key === key) return field;
  };
  return {
    chat,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    mount(key: string, id: string, home: boolean) {
      const field = document.getElementById(id);
      if (!(field instanceof HTMLTextAreaElement)) return;
      // Home is still mounted when a lazy panel opens. Full-size switches unmount first.
      for (const [el, editor] of editors) if (editor.key === key && editor.home) previous = selection(key, el);
      if (previous?.key === key && previous.revision === composerDraft(key).revision()) {
        const active = document.activeElement;
        if (previous.focused && (active === document.body || (active instanceof HTMLTextAreaElement && editors.has(active)))) {
          field.focus({ preventScroll: true });
        }
        field.setSelectionRange(previous.start, previous.end, previous.direction);
      }
      previous = undefined;
      editors.set(field, { key, home });
      if (!home) changed();
      return () => {
        editors.delete(field);
        if (!home || !chat(key)) previous = selection(key, field);
        if (!home) changed();
      };
    },
  };
}

function forClient(client: object) {
  let state = workspaces.get(client);
  if (!state) workspaces.set(client, state = inputs());
  return state;
}

/** Only an actual editor takes ownership. An open dock may be showing settings, search or a different chat. */
export function useChatInput(client: object, key: string, inputID: string, enabled = true) {
  const state = forClient(client);
  useLayoutEffect(() => enabled ? state.mount(key, inputID, false) : undefined, [state, key, inputID, enabled]);
}

export function useHomeInput(client: object, key: string, enabled: boolean) {
  const state = forClient(client);
  const chat = useSyncExternalStore(state.subscribe, () => enabled ? state.chat(key) : undefined);
  useLayoutEffect(() => enabled && !chat ? state.mount(key, "home-ask", true) : undefined, [state, key, chat, enabled]);
  return chat;
}
