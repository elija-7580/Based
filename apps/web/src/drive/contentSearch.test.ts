// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { contentHits, contentSummary } from "./contentSearch.js";

describe("Suche im Inhalt", () => {
  const pages = ["Offer 2026\nfor Acme", "Terms: payment within\n30 days. Payment by transfer.", "", "Appendix payment plan"];

  it("findet die erste Stelle je Seite, Groß/klein egal, über Zeilenwechsel hinweg", () => {
    const hits = contentHits(pages, "Payment");
    expect(hits.map((h) => h.page)).toEqual([2, 4]);
    expect(hits[0]).toEqual({ count: 2, page: 2, before: "Terms: ", match: "payment", after: " within 30 days. Payment by transfer." });
    expect(contentHits(pages, "within 30").map((h) => h.page)).toEqual([2]);
  });

  it("kürzt lange Seiten rund um die Fundstelle und begrenzt die Zahl der Seiten", () => {
    const long = "a ".repeat(100) + "needle" + " b".repeat(100);
    const [hit] = contentHits([long], "needle");
    expect(hit!.before.startsWith("…")).toBe(true);
    expect(hit!.after.endsWith("…")).toBe(true);
    expect(hit!.before.length).toBeLessThanOrEqual(61);
    expect(contentHits(["x1", "x2", "x3", "x4"], "x", { paged: true, max: 2 })).toHaveLength(0);
    expect(contentHits(["xa1", "xa2", "xa3", "xa4"], "xa", { paged: true, max: 2 }).map((h) => h.page)).toEqual([1, 2]);
  });

  it("Dateien ohne Seiten melden Seite 0; zu kurze Suche findet nichts", () => {
    expect(contentHits(["hello world"], "world", { paged: false })[0]!.page).toBe(0);
    expect(contentHits(pages, "p")).toEqual([]);
    expect(contentHits(pages, "  ")).toEqual([]);
  });

  it("Zeile über den Treffern", () => {
    expect(contentSummary(0, 0, true)).toBe("Searching inside documents…");
    expect(contentSummary(0, 0, false)).toBe("");
    expect(contentSummary(1, 1, false)).toBe("1 match in 1 document");
    expect(contentSummary(3, 2, true)).toBe("3 matches in 2 documents so far…");
  });
});
