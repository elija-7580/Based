// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// canonicalStringify schreibt die Records in die Datei: Der Text muss Byte für Byte derselbe bleiben wie der der
// ersten, einfachen Fassung (hier als Vorlage), auch für ungewöhnliche Schlüssel und Werte.
import { describe, expect, it } from "vitest";
import { canonicalStringify } from "../src/index.js";

function reference(value: unknown): string {
  if (value === null || typeof value !== "object") {
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("not JSON");
    const s = JSON.stringify(value) as string | undefined;
    if (s === undefined) throw new Error("not JSON");
    return s;
  }
  if (Array.isArray(value)) return "[" + value.map((v) => (v === undefined ? "null" : reference(v))).join(",") + "]";
  const entries = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return "{" + entries.map(([k, v]) => JSON.stringify(k) + ":" + reference(v)).join(",") + "}";
}

const STRINGS = ["", "a", "Z", "_0", "10", "9", "1", "-1", "ä", "é", "日本", "😀", "\ud800", "a\"b", "back\\slash", "new\nline", "\u0000", "\u2028", "</script>", "constructor", "toString", "8F2A-11", "stamp", "id"];
const SCALARS: unknown[] = [null, true, false, 0, -0, 1, -1.5, 1e21, 1e-7, 0.1 + 0.2, Number.MAX_SAFE_INTEGER, ...STRINGS];

describe("canonicalStringify", () => {
  it("gleich wie die Vorlage für zufällige Werte", () => {
    let seed = 11;
    const rnd = (n: number) => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) % n;
    const make = (depth: number): unknown => {
      const pick = depth > 3 ? 0 : rnd(5);
      if (pick === 3) return Array.from({ length: rnd(5) }, () => (rnd(6) === 0 ? undefined : make(depth + 1)));
      if (pick === 4 || depth === 0) {
        const out: Record<string, unknown> = {};
        for (let i = rnd(depth === 0 ? 60 : 8); i > 0; i--) out[rnd(3) === 0 ? `k${rnd(99)}` : STRINGS[rnd(STRINGS.length)]!] = rnd(7) === 0 ? undefined : make(depth + 1);
        return out;
      }
      return SCALARS[rnd(SCALARS.length)];
    };
    for (let i = 0; i < 5000; i++) {
      const value = make(0);
      expect(canonicalStringify(value)).toBe(reference(value));
    }
  });
  it("Sonderfälle wie bisher", () => {
    for (const v of [...SCALARS, {}, [], { a: undefined }, new Date(0), { d: new Date(0) }, Object.create(null)]) expect(canonicalStringify(v)).toBe(reference(v));
    for (const v of [undefined, Number.NaN, Infinity, () => 1, Symbol("x"), { a: Number.NaN }, [() => 1], 1n]) expect(() => canonicalStringify(v)).toThrow();
  });
  it("viele verschiedene Schlüssel (Property-IDs) füllen keinen Speicher und bleiben richtig", () => {
    for (let i = 0; i < 10_000; i++) expect(canonicalStringify({ [`p"${i}`]: i })).toBe(`{"p\\"${i}":${i}}`);
  });
});
