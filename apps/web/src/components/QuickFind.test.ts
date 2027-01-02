import { describe, expect, it } from "vitest";
import { enterWaits, highlightRanges, namesFirst } from "./QuickFind.js";

const marked = (text: string, query: string) => highlightRanges(text, query).map(([a, z]) => text.slice(a, z));

describe("Quick Find: Markierung", () => {
  it("markiert die Begriffe, Groß/klein und Akzente egal", () => {
    expect(marked("Café notes for the CAFE team", "cafe")).toEqual(["Café", "CAFE"]);
    expect(marked("Budgetplanung 2027", "budget 2027")).toEqual(["Budget", "2027"]);
  });
  it("markiert bei einem Tippfehler das gemeinte Wort – auch wenn erst der Anfang getippt ist", () => {
    expect(marked("Die Umsatzprognose wird korrigiert", "Umsatzprognsoe")).toEqual(["Umsatzprognose"]);
    expect(marked("Tombstones are collected", "tombstnes")).toEqual(["Tombstones"]);
    expect(marked("Die Umsatzprognose wird korrigiert", "umsatzporg")).toEqual(["Umsatzprognose"]);
  });
  it("kurze Begriffe und Zahlen nie ungefähr; überlappende Stellen werden eine", () => {
    expect(marked("Brot und Butter", "brat")).toEqual(["Brot"]);
    expect(marked("Rot und Tor", "rat")).toEqual([]);
    expect(marked("Jahr 2026", "2027")).toEqual([]);
    expect(marked("meeting notes", "meet meeting")).toEqual(["meeting"]);
  });
  it("ein genauer Treffer markiert nichts, was dem Wort nur ähnlich sieht (#680)", () => {
    expect(highlightRanges("Export a page or the whole workspace", "Säge", true)).toEqual([]);
    expect(highlightRanges("Säge", "Säge", true)).toEqual([[0, 4]]);
  });
  it("ändert die Faltung die Länge (ß), wird nichts an falscher Stelle markiert", () => {
    expect(marked("Jonas Weiß kommt", "weiss")).toEqual([]);
  });
});

describe("Quick Find: Enter vor den Treffern (Review 20.11.)", () => {
  it("wartet auf die Treffer zur Eingabe, wenn eine Seite gewählt ist", () => {
    expect(enterWaits(0, 0, false)).toBe(true);
    expect(enterWaits(2, 2, false)).toBe(true);
  });
  it("öffnet sofort, wenn die Treffer zur Eingabe passen oder ein Befehl gewählt ist", () => {
    expect(enterWaits(0, 0, true)).toBe(false);
    expect(enterWaits(1, 2, false)).toBe(false);
  });
});

describe("Quick Find: genau dieser Name", () => {
  const t = (...titles: string[]) => titles.map((title) => ({ title }));
  it("eine Datei mit genau dem getippten Namen steht vor ähnlichen Seiten", () => {
    expect(namesFirst("Angebot.pdf", t("Angebotsrunde", "Angebot an Max"), t("bild.png", "angebot.pdf"))).toEqual({ ahead: t("angebot.pdf"), rest: t("bild.png") });
  });
  it("heißt eine Seite genau so, bleibt sie vorn; ohne Eingabe ändert sich nichts", () => {
    expect(namesFirst("Kickoff", t("Kickoff"), t("Kickoff"))).toEqual({ ahead: [], rest: t("Kickoff") });
    expect(namesFirst("", [], t(""))).toEqual({ ahead: [], rest: t("") });
  });
});
