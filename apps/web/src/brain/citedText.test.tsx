// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, test } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { BrainChatContext, useCitedText } from "./BrainChatUI.js";
import type { BrainChat, BrainChatState } from "./runtime.js";

test("eine Taste im Eingabefeld zeichnet keine Antwort neu, eine gefundene Quelle schon", () => {
  let state = { draft: "", citations: new Map() } as unknown as BrainChatState, drawn = 0;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<BrainChatState>) => flushSync(() => { state = { ...state, ...patch }; for (const l of listeners) l(); });
  const brain = { getState: () => state, subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l); }, resolveCitations: () => undefined } as unknown as BrainChat;
  function Answer() {
    drawn += 1;
    return <p>{useCitedText("Hello", false)}</p>;
  }
  const host = document.createElement("div"), root = createRoot(host);
  try {
    flushSync(() => root.render(<BrainChatContext.Provider value={brain}><Answer /></BrainChatContext.Provider>));
    expect(host.textContent).toBe("Hello");
    drawn = 0;
    set({ draft: "a" });
    set({ draft: "ab" });
    expect(drawn).toBe(0);
    set({ citations: new Map([["page:1", null]]) });
    expect(drawn).toBe(1);
  } finally { root.unmount(); }
});
