// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindDigit, defaultBindings, moveAction, readBindings, saveBindings } from "./createPrefs.js";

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

describe("Sorting Create", () => {
  const commands = Array.from({ length: 14 }, (_, i) => ({ id: String(i + 1) }));
  const defaults = defaultBindings(commands);

  it("moves rows across the numbered boundary and preserves the order below it", () => {
    const moved = moveAction(defaults, 11, 1);
    expect(moved.slots).toEqual(["1", "12", "2", "3", "4", "5", "6", "7", "8"]);
    expect(moved.more).toEqual(["9", "10", "11", "13", "14"]);
    expect(moveAction(moved, 1, 11)).toEqual(defaults);
    expect(moveAction(defaults, 10, 13).more).toEqual(["10", "12", "13", "14", "11"]);
  });

  it("fills empty digits without losing actions or remapping other digits", () => {
    const cleared = bindDigit(defaults, 2, "");
    expect(cleared.more[0]).toEqual("3");
    expect(moveAction(cleared, 9, 2)).toEqual(defaults);
    expect(bindDigit(defaults, 2, "12").more).toEqual(["10", "11", "3", "13", "14"]);
  });
});

describe("Previous Create preferences", () => {
  afterEach(() => vi.unstubAllGlobals());
  const commands = ["page", "database", "chat", "task", "upload"].map(id => ({ id }));
  it("keeps existing free digits and appends the rest in their original order", () => {
    const previous = { direct: "page", slots: ["task", "", "page", "", "", "", "", "", "database"] };
    vi.stubGlobal("localStorage", { getItem: () => JSON.stringify(previous) });
    expect(readBindings(commands)).toEqual({ ...previous, more: ["chat", "upload"] });
  });
  it("persists a reordered tail and ignores stale or duplicate commands", () => {
    const previous = { direct: "removed", slots: ["page", "removed", "page", "", "", "", "", "", ""],
      more: ["upload", "removed", "page", "chat", "chat"] };
    vi.stubGlobal("localStorage", { getItem: () => JSON.stringify(previous) });
    expect(readBindings(commands)).toEqual({ direct: "", slots: ["page", "", "", "", "", "", "", "", ""], more: ["upload", "chat", "database", "task"] });
  });
});
