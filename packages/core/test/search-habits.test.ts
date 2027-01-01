// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Anfangsbuchstaben und Gewohnheit in ⌘K (nach Alfred): „bkf“ findet „Based komplett fertigstellen“, Gelerntes rückt vor.
import { describe, expect, it } from "vitest";
import { SearchIndex, titleInitials, type SearchOptions, type WireRecord } from "../src/index.js";

const stamp = { millis: 1, counter: 0, node: "x" };
const rec = (id: string, type: string, parent: string, text: string) => ({ kind: "block", data: { id, type, parent, sk: "a" + id, text, createdAt: 0, updatedAt: 0, stamp } }) as WireRecord;
const index = (pages: Record<string, string>, more: WireRecord[] = []) => SearchIndex.fromRecords([...Object.entries(pages).map(([id, t]) => rec(id, "page", "w", t)), ...more]);
const ids = (idx: SearchIndex, q: string, opts: SearchOptions = {}) => idx.run(q, { extended: true, initials: true, now: 0, ...opts })!.map((h) => h.pageID);

describe("Anfangsbuchstaben", () => {
  it("liest sie aus gefalteten Titeln", () => {
    expect(titleInitials("based komplett fertigstellen")).toBe("bkf");
    expect(titleInitials("pre-launch  (q3) 2026")).toBe("plq2");
    expect(titleInitials("über öl")).toBe("üö");
  });
  it("findet Seiten darüber, hinter Titeln, in denen ein Wort so beginnt", () => {
    const idx = index({ a: "Based komplett fertigstellen", b: "BKF Zahlen", c: "Release Board", d: "Reise buchen Lissabon", e: "Text" }, [rec("t", "text", "b:e", "Arbeit")]);
    expect(ids(idx, "bkf")).toEqual(["b", "a"]);
    expect(ids(idx, "rbl")).toEqual(["d"]);
    // zwei Buchstaben: nur ganz; der Fund mitten in „Arbeit“ steht dahinter
    expect(ids(idx, "rb")).toEqual(["c", "e"]);
  });
  it("folgt Umbenennen und Löschen", () => {
    const idx = index({ a: "Release Board" });
    expect(ids(idx, "rb")).toEqual(["a"]);
    idx.apply({ upserts: [rec("a", "page", "w", "Mail Merge")], deletions: [] });
    expect(ids(idx, "rb")).toEqual([]);
    expect(ids(idx, "mm")).toEqual(["a"]);
    idx.apply({ upserts: [], deletions: ["block:a"] });
    expect(ids(idx, "mm")).toEqual([]);
  });
  it("gilt nur für Quick Find, nicht für die einfache Suche", () => {
    expect(index({ a: "Release Board" }).run("rb", { extended: true, now: 0 })).toEqual([]);
  });
});

describe("Gewohnheit", () => {
  const idx = index({ exact: "Plan", often: "My plan", other: "Plan B", none: "Budget" });
  it("rückt oft Geöffnetes vor, aber nicht vor den genauen Titel", () => {
    expect(ids(idx, "plan")).toEqual(["exact", "other", "often"]);
    expect(ids(idx, "plan", { boost: new Map([["often", 25], ["none", 25], ["gone", 25]]) })).toEqual(["exact", "often", "other"]);
  });
  it("der gelernte Treffer steht oben und fällt nicht hinter die Grenze; passt er nicht, fehlt er", () => {
    expect(ids(idx, "plan", { first: "often", limit: 1 })).toEqual(["often"]);
    expect(ids(idx, "plan", { first: "none" })).toEqual(["exact", "other", "often"]);
  });
});

describe("Kurze Wörter, die es gibt, sind kein Tippfehler (#680)", () => {
  const pages = { a: "Säge", b: "Pages and writing", c: "Your page", d: "Sägen schärfen" };
  it("„Säge“ findet die Säge und nicht „page“ oder „Pages“", () => {
    expect(ids(index(pages), "Säge").sort()).toEqual(["a", "d"]);
  });
  it("die Einzahl bleibt nah, und ein echter Tippfehler findet weiter", () => {
    expect(ids(index(pages), "pages").sort()).toEqual(["b", "c"]);
    expect(ids(index({ b: "Pages and writing", c: "Your page" }), "pgae")).toContain("c");
  });
});
