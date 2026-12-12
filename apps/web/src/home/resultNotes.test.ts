// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { composeFollowUp, resultParts } from "./resultNotes.js";

describe("Ergebnis prüfen", () => {
  it("Stellen: nicht leere Zeilen ohne Code-Zäune", () => {
    expect(resultParts("Hi Anna,\n\nthanks for the offer.\n```\nx\n```\n- Price: 10 €  ")).toEqual(["Hi Anna,", "thanks for the offer.", "x", "- Price: 10 €"]);
  });

  it("Nachfrage mit Notizen in der Reihenfolge der Stellen; ohne Text ein Standardsatz", () => {
    const notes = [{ part: 2, quote: "- Price: 10 €", note: "should be 12 €" }, { part: 0, quote: "Hi Anna,", note: "use Dear" }, { part: 1, quote: "x", note: "  " }];
    expect(composeFollowUp("Fix the mail", notes)).toBe('Fix the mail\n\nMy notes on your result:\n1. On "Hi Anna,": use Dear\n2. On "- Price: 10 €": should be 12 €');
    expect(composeFollowUp("", notes.slice(0, 1))).toMatch(/^Revise your result using my notes\./);
    expect(composeFollowUp("  ", [])).toBe("");
    expect(composeFollowUp("only text", [])).toBe("only text");
  });
});
