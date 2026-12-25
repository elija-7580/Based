// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-604: canonicalEqual sagt dasselbe wie der Vergleich der kanonischen Texte – nur ohne sie zu bauen.
import { describe, expect, it } from "vitest";
import { canonicalEqual, canonicalStringify } from "../src/index.js";

const byText = (a: unknown, b: unknown) => canonicalStringify(a) === canonicalStringify(b);

describe("canonicalEqual (BSD-604)", () => {
  const values: unknown[] = [
    null, true, false, 0, -0, 1, 1.5, "", "a", "1", [], [null], [undefined], [1, 2], [2, 1], {}, { a: undefined }, { a: 1 }, { a: 1, b: 2 }, { b: 2, a: 1 },
    { a: 1, b: undefined }, { a: null }, { a: [1, { b: "x" }] }, { a: [1, { b: "y" }] }, { a: { b: { c: 1 } } }, { a: { b: { c: 2 } } },
    Object.assign(Object.create(null), { a: 1 }), new Date(0), new Date(1), { d: new Date(0) }, { d: new Date(1) },
    { kind: "block", data: { id: "r1", values: { p: { uniqueID: { _0: 1 } } }, props: undefined } },
    { kind: "block", data: { id: "r1", values: { p: { uniqueID: { _0: 2 } } } } },
    { kind: "block", data: { values: { p: { uniqueID: { _0: 1 } } }, id: "r1" } },
  ];
  it("gleich wie der Text-Vergleich für alle Paare", () => {
    for (const a of values) for (const b of values) expect(canonicalEqual(a, b), `${canonicalStringify(a)} vs ${canonicalStringify(b)}`).toBe(byText(a, b));
  });
  it("wirft wie der Text-Vergleich bei Nicht-JSON ganz oben", () => {
    expect(() => canonicalEqual(undefined, undefined)).toThrow();
    expect(() => canonicalEqual(Number.NaN, Number.NaN)).toThrow();
  });
});

describe("canonicalStringify", () => {
  /** Die einfache Fassung: Paare bilden, sortieren, zusammensetzen. */
  const plain = (v: unknown): string => v === null || typeof v !== "object" ? JSON.stringify(v)
    : Array.isArray(v) ? `[${v.map((x) => (x === undefined ? "null" : plain(x))).join(",")}]`
    : `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => `${JSON.stringify(k)}:${plain(x)}`).join(",")}}`;

  it("schreibt Byte für Byte dasselbe wie die einfache Fassung", () => {
    let seed = 11;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
    const text = () => Array.from({ length: Math.floor(random() * 4) }, () => pick(["a", "Z", "ä", "\u{1F600}", "\uD800", "\"", "\\", "\n", "/", "1", "10", "2", "__proto__"])).join("");
    const value = (depth: number): unknown => {
      const kind = depth > 3 ? Math.floor(random() * 6) : Math.floor(random() * 9);
      if (kind < 2) return text();
      if (kind < 6) return pick([0, -0, 1.5, 1e21, -3, true, false, null, undefined]);
      if (kind === 6) return Array.from({ length: 3 }, () => value(depth + 1));
      return Object.fromEntries(Array.from({ length: 5 }, () => [text(), value(depth + 1)]));
    };
    for (let i = 0; i < 5_000; i++) {
      const v = { value: value(0), id: text() };
      expect(canonicalStringify(v)).toBe(plain(v));
    }
    expect(() => canonicalStringify({ a: Number.NaN })).toThrow();
    expect(() => canonicalStringify(() => 1)).toThrow();
  });
});
