// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { nextRow, rowAction } from "./keys.js";

describe("Team per Tastatur", () => {
  it("j/k: erste bzw. letzte Zeile ohne Auswahl, am Rand bleibt sie stehen", () => {
    expect(nextRow(0, -1, 1)).toBe(-1);
    expect(nextRow(3, -1, 1)).toBe(0);
    expect(nextRow(3, -1, -1)).toBe(2);
    expect(nextRow(3, 0, 1)).toBe(1);
    expect(nextRow(3, 2, 1)).toBe(2);
    expect(nextRow(3, 0, -1)).toBe(0);
  });

  it("eine Taste drückt den Knopf der Zeile, der so heißt", () => {
    expect(rowAction("Enter", ["Run now", "Pause", "Edit"])).toBe("Edit");
    expect(rowAction("Enter", ["Open"])).toBe("Open");
    expect(rowAction("Enter", ["Assign task", "Settings"])).toBe("Settings");
    expect(rowAction("p", ["Run now", "Resume", "Edit"])).toBe("Resume");
    expect(rowAction("r", ["Add"])).toBeUndefined();
    expect(rowAction("a", ["Assign task", "Edit"])).toBe("Assign task");
    expect(rowAction("x", ["Edit"])).toBeUndefined();
  });
});
