// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Notion-ID aus Datei- und Linknamen. Was schon galt, bleibt; neu sind nur Titel mit „#“, „?“ oder einer eigenen UUID.
import { describe, expect, it } from "vitest";
import { notionIDInName } from "../src/index.js";

const A = "1a2b3c4d5e6f40718293a4b5c6d7e8f9", B = "ffffeeee00004000800000001111aaaa";
const dash = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;

describe("Notion-ID im Namen", () => {
  it.each([
    [`Plan ${A}.html`, A], [`Plan ${dash(A)}.html`, A], [`Plan%20${A}.html#${B}`, A], [`https://www.notion.so/Plan-${A}?v=${B}`, A],
    [`collection://${dash(A)}`, A], [`${B} ${A}`, A], [`${A} ${dash(B)}`, B], [`Plan ${A}_all`, A],
  ])("wie bisher: %s", (name, id) => { expect(notionIDInName(name)).toBe(dash(id)); });

  it.each([[`Plan.html#${A}`], [`Plan?v=${A}`], [`https://example.org/Plan?q=x ${A}`], [`Plan a${A}`], ["Plan"]])("weiterhin keine: %s", (name) => { expect(notionIDInName(name)).toBeUndefined(); });

  it.each([
    [`C# Guide ${A}.html`, A], [`C# Guide ${A}`, A], [`What now? ${A}.html`, A], [`C# Guide ${A}_all.csv`, A], [`Ticket ${dash(B)} notes ${A}.html`, A],
  ])("Titel mit Sonderzeichen oder fremder UUID: %s", (name, id) => { expect(notionIDInName(name)).toBe(dash(id)); });
});
