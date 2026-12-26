// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { noteDeed, pageNotes, restoredText, type PageStanding } from "./pageNotes.js";

const plain: PageStanding = { trashed: false, forever: true, locked: false, mayUnlock: true, importing: false };
const shown = (s: Partial<PageStanding>) => pageNotes({ ...plain, ...s }).map((n) => `${n.id}: ${n.buttons.map((b) => b.id).join(" ")}`.trim());

describe("Hinweise über einer Seite, die man nur lesen kann", () => {
  it("nennt den Grund und nur, was man gerade darf", () => {
    expect(shown({})).toEqual([]);
    expect(shown({ trashed: true })).toEqual(["trash: restore forever"]);
    expect(shown({ trashed: true, forever: false })).toEqual(["trash: restore"]);
    expect(shown({ locked: true })).toEqual(["locked: unlock"]);
    expect(shown({ locked: true, mayUnlock: false })).toEqual(["locked:"]);
    // Im Papierkorb hilft Entsperren nichts: Erst kommt die Seite zurück.
    expect(shown({ trashed: true, locked: true })).toEqual(["trash: restore forever", "locked:"]);
    expect(shown({ importing: true })).toEqual(["importing:"]);
    expect(shown({ restored: { copied: 0 } })).toEqual(["restored: undo dismiss"]);
  });

  it("sagt bei einer geteilten Seite, von wem sie ist und was man darf", () => {
    expect(pageNotes({ ...plain, shared: { from: "Shared by Ann", may: "You can view" } })[0]!.lines).toEqual(["Shared by Ann · You can view"]);
    expect(pageNotes({ ...plain, shared: { from: "Shared by Ann" } })[0]!.lines).toEqual(["Shared by Ann"]);
  });

  it("nimmt einen Tipp nur an, solange der Knopf noch gilt", () => {
    const trashed = { ...plain, trashed: true };
    expect(noteDeed(trashed, "trash", "forever")).toBe("forever");
    expect(noteDeed(plain, "trash", "forever")).toBeUndefined();
    expect(noteDeed({ ...trashed, forever: false }, "trash", "forever")).toBeUndefined();
    expect(noteDeed({ ...plain, locked: true, mayUnlock: false }, "locked", "unlock")).toBeUndefined();
    expect(noteDeed({ ...trashed, locked: true }, "trash", "unlock")).toBeUndefined();
  });

  it("zählt Kopien in Einzahl und Mehrzahl", () => {
    expect(restoredText(0)).toBe("Version restored. The previous state is kept in Version history.");
    expect(restoredText(1)).toContain("1 block lives on another page");
    expect(restoredText(2)).toContain("2 blocks live on another page");
  });
});
