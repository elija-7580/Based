// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Notion-ID aus Datei- und Linknamen. `notionIDInName` bleibt, wie es war (BSD-569); Titel mit „#“, „?“ oder einer eigenen
// UUID liest nur `notionIDInFileName`, das der Import des ganzen Workspace benutzt.
import { describe, expect, it } from "vitest";
import { notionIDInFileName, notionIDInName } from "../src/index.js";

const A = "1a2b3c4d5e6f40718293a4b5c6d7e8f9", B = "ffffeeee00004000800000001111aaaa";
const dash = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;

describe("Notion-ID im Namen", () => {
  it.each([
    [`Plan ${A}.html`, A], [`Plan ${dash(A)}.html`, A], [`Plan%20${A}.html#${B}`, A], [`https://www.notion.so/Plan-${A}?v=${B}`, A],
    [`collection://${dash(A)}`, A], [`${B} ${A}`, A], [`${A} ${dash(B)}`, B], [`Plan ${A}_all`, A],
  ])("wie bisher: %s", (name, id) => { expect(notionIDInName(name)).toBe(dash(id)); expect(notionIDInFileName(name)).toBe(dash(id)); });

  it.each([[`Plan.html#${A}`], [`Plan?v=${A}`], [`https://example.org/Plan?q=x ${A}`], [`Plan a${A}`], ["Plan"]])("weiterhin keine: %s", (name) => { expect(notionIDInName(name)).toBeUndefined(); expect(notionIDInFileName(name)).toBeUndefined(); });

  it.each([
    [`C# Guide ${A}.html`, undefined], [`What now? ${A}.html`, undefined], [`C# Guide ${A}_all.csv`, undefined], [`Ticket ${dash(B)} notes ${A}.html`, B],
  ])("Titel mit Sonderzeichen oder fremder UUID: %s", (name, before) => {
    expect(notionIDInName(name)).toBe(before === undefined ? undefined : dash(before));
    expect(notionIDInFileName(name)).toBe(dash(A));
    expect(notionIDInFileName(encodeURIComponent(name))).toBe(dash(A));
  });
});
