// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Wächter für schnelle Selektoren (docs/design/elements.md, „Schnelle Selektoren“, 25.12.2026). Eine einzige Regel
// dieser Formen lässt den Browser bei jedem Tastendruck und Rollschritt ganze Teilbäume neu rechnen, auch auf Seiten,
// auf denen sie nie greift: Enter in einer Seite mit 2 000 Blöcken kostete so 525 statt 80 ms Rechenzeit.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compounds, selectors, split, without } from "./selectors.mjs";

const root = new URL("../", import.meta.url).pathname;
const files = execFileSync("git", ["ls-files", "apps/web/src/*.css", "packages/*.css"], { cwd: root, encoding: "utf8" }).trim().split("\n");

/** Trägt das Stück eine Klasse, Kennung oder ein Attribut? Was nur in `:not()` oder `:has()` steht, zählt nicht. */
const named = (compound) => {
  const list = /^:(?:is|where)\((.*)\)[^)]*$/.exec(compound);
  return list ? split(list[1], ",").every((part) => named(compounds(part).at(-1) ?? "")) : /[.#[]/.test(without(without(compound, "not"), "has"));
};
// Steht in einer langen Seite tausendfach: als Ziel hinter `:has()` so teuer wie gar keine Klasse.
const EVERYWHERE = /^\.bx2-(?:row|block)(?![\w-])/;

/** Warum dieser Selektor alle bremst, sonst undefined. */
export function slow(selector) {
  const parts = compounds(selector), subject = parts.at(-1), before = parts.slice(0, -1);
  if (before.some((c) => c.includes(":has(")) && (!named(subject) || EVERYWHERE.test(subject))) return "`:has()` vor einem Ziel ohne eigene Klasse";
  if (/:has\(\s*[+~]/.test(subject) && !named(subject) && !/^[a-z]/.test(subject)) return "`:has(~ …)` an einem Ziel ohne Klasse";
  if (before.some((c) => /:(?:is|not)\([^]*:focus-within/.test(c))) return "`:focus-within` in `:is()` oder `:not()` vor einem Nachfahren";
  if (/:nth-|-of-type/.test(subject) && !named(subject) && /^(?:$|:|\*|span|div|svg|p\b)/.test(subject)) return "`:nth-child()` ohne Klasse";
  return undefined;
}

test("Der Wächter erkennt die teuren Formen und lässt die schnellen durch", () => {
  for (const s of ["dialog:has(.a) > div", ".a:has(> .b) > :not(.b)", ".a:has(.b) :is(.c, .d > :has(> .e))", ".a:is(:hover, :focus-within) .b", ".a:not(:focus-within, .c) > .b",
    ".row > :nth-child(2)", ".facts > span:nth-child(odd)", ".a > :not(.b):has(~ .b)", ".bx2-block:has(+ .x) > .bx2-row"]) assert.ok(slow(s), s);
  for (const s of [".a:has(.b)", ".a:has(.b) .c", ".a > svg:has(~ .b)", ".a:hover .b", ".a:focus-within .b", ".a:is(:hover, :focus-within)", ".row > .cell:nth-child(2)", ".a[data-b] > :not(.c)"]) assert.equal(slow(s), undefined, s);
});

test("Keine CSS-Regel bremst die ganze App", () => {
  const found = files.flatMap((file) => selectors(readFileSync(root + file, "utf8")).flatMap(({ line, selector }) => {
    const why = slow(selector);
    return why ? [`${file}:${line} ${selector}\n    ${why}`] : [];
  }));
  assert.deepEqual(found, [], "Statt dessen: Ziel mit Klasse, Attribut am Vorfahren (shell/markAncestors.ts) oder je Fall ein eigener Selektor.");
});
