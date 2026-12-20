// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindDigit, defaultBindings, readBindings, saveBindings } from "./createPrefs.js";

describe("Create bindings", () => {
  afterEach(() => vi.unstubAllGlobals());
  const actions = ["page", "chat", "meeting", "database"].map(id => ({ id }));

  it("swaps unique keys and lets a digit be cleared", () => {
    const defaults = defaultBindings(actions);
    const swapped = bindDigit(defaults, 3, "page");
    expect(swapped.slots.slice(0, 4)).toEqual(["database", "chat", "meeting", "page"]);
    expect(bindDigit(swapped, 1, "").slots.slice(0, 4)).toEqual(["database", "", "meeting", "page"]);
    expect(defaults.slots[0]).toEqual("page");
  });

  it("honors channel visibility after reload and leaves unavailable digits empty", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: store.get.bind(store), setItem: store.set.bind(store) });
    const prefs = { ...defaultBindings(actions), direct: "chat" };
    expect(saveBindings(prefs)).toBe(true);
    expect(readBindings(actions)).toEqual(prefs);
    const withoutAI = readBindings(actions.filter(c => c.id !== "chat"));
    expect(withoutAI.direct).toEqual("");
    expect(withoutAI.slots.slice(0, 4)).toEqual(["page", "", "meeting", "database"]);
  });

  it("recovers defaults without writable storage", () => {
    vi.stubGlobal("localStorage", { getItem: () => "bad json" });
    expect(readBindings(actions)).toEqual(defaultBindings(actions));
    expect(saveBindings(defaultBindings(actions))).toBe(false);
  });
});
