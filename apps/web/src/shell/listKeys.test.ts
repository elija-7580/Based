// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { listKeyAction } from "./listKeys.js";

describe("Tasten einer Liste", () => {
  it("E erledigt je Druck eine Zeile: nicht gehalten, nicht mit Shift; Feststelltaste zählt nicht als Shift", () => {
    expect(listKeyAction({ key: "e" }, 0, 3)).toEqual({ kind: "done" });
    expect(listKeyAction({ key: "E" }, 0, 3)).toEqual({ kind: "done" });
    expect(listKeyAction({ key: "e", repeat: true }, 0, 3)).toBeUndefined();
    expect(listKeyAction({ key: "E", shiftKey: true }, 0, 3)).toBeUndefined();
  });
  it("Blättern läuft gehalten weiter", () => {
    expect(listKeyAction({ key: "j", repeat: true }, 0, 3)).toEqual({ kind: "move", index: 1 });
  });
});
