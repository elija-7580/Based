// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, describe, expect, it, vi } from "vitest";
import { openSystemMenu, pickEntry, setSystemUI, systemItems, type SystemUI } from "../src/native/systemUI.js";
import type { MenuEntry } from "../src/native/logic.js";

afterEach(() => { setSystemUI(undefined); });

describe("Menüs des Systems", () => {
  it("behält Reihenfolge und Index, lässt Tasten weg", () => {
    const run = vi.fn();
    const entries: MenuEntry[] = [
      { label: "Rename", run: () => undefined, hint: "⌘E" }, { separator: true },
      { label: "Status", run: () => undefined, hint: "To do", checked: true }, { label: "Delete", run, danger: true },
    ];
    expect(systemItems(entries)).toEqual([{ label: "Rename" }, {}, { label: "Status", detail: "To do", checked: true }, { label: "Delete", danger: true }]);
    pickEntry(entries, 3);
    expect(run).toHaveBeenCalledOnce();
  });

  it("führt nur aus, was gewählt wurde: nichts bei Abbruch, gesperrt oder Fehler", async () => {
    const run = vi.fn(), off = vi.fn();
    const entries: MenuEntry[] = [{ label: "Open", run }, { label: "Move", run: off, disabled: true }];
    const at = { x: 0, y: 0, width: 1, height: 1 };
    const ui = (menu: SystemUI["menu"]): SystemUI => ({ menu, confirm: async () => false, symbol: () => undefined });
    await openSystemMenu(ui(async () => undefined), entries, at);
    await openSystemMenu(ui(async () => 1), entries, at);
    await openSystemMenu(ui(async () => { throw new Error("weg"); }), entries, at);
    expect(run).not.toHaveBeenCalled(); expect(off).not.toHaveBeenCalled();
    await openSystemMenu(ui(async () => 0), entries, at);
    expect(run).toHaveBeenCalledOnce();
  });
});
