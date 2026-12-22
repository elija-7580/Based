// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { guardFileDrops } from "./dropGuard.js";

const drag = (type: string, types: string[]) => Object.assign(new Event(type, { cancelable: true }), { dataTransfer: { types, dropEffect: "copy" } });

describe("Datei neben einem Ablageziel", () => {
  it("öffnet der Browser nicht an Stelle der App", () => {
    const win = new EventTarget();
    const off = guardFileDrops(win as unknown as Window);
    for (const type of ["dragover", "drop"]) {
      const e = drag(type, ["Files"]);
      win.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(true);
    }
    const over = drag("dragover", ["Files"]);
    win.dispatchEvent(over);
    expect(over.dataTransfer.dropEffect).toBe("none");
    const text = drag("drop", ["text/plain"]);
    win.dispatchEvent(text);
    expect(text.defaultPrevented).toBe(false);
    off();
    const after = drag("drop", ["Files"]);
    win.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });
});
