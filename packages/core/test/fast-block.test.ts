// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// `fastBlock` prüft gewöhnliche Blöcke beim Laden ohne Zod. Es darf nie etwas durchlassen, was das Schema ablehnt, und
// muss denselben Record in derselben Feldfolge liefern. Verglichen über den Korpus und zufällig verfälschte Blöcke.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fastBlock, safeParseRecordOfKind } from "../src/index.js";

const corpus = readFileSync(new URL("../../../fixtures/records/corpus.jsonl", import.meta.url), "utf8").split("\n").filter(Boolean)
  .map((l) => JSON.parse(l) as { kind: string; data: unknown }).filter((r) => r.kind === "block").map((r) => r.data as Record<string, unknown>);

const stamp = { counter: 1, millis: 1_798_220_646_962, node: "5EED0001" };
const base = { createdAt: 1.5, id: "A", parent: "b:P", sk: "a0", stamp, text: "Text", type: "text", updatedAt: 2 };
/** Gewöhnliche Blöcke, wie sie in der Datei stehen (Felder alphabetisch). */
const usual: Record<string, unknown>[] = [
  base,
  { ...base, updatedBy: "me" },
  { ...base, createdBy: "me", updatedBy: "me" },
  { ...base, parent: "w", type: "page", props: { icon: "📄" }, updatedBy: "me" },
  { ...base, props: { checked: true }, createdBy: "me", updatedBy: "me" },
  { ...base, trashedAt: 12.25 },
  { ...base, text: [{ t: "a" }, { m: { b: true }, t: "b" }, { mention: { page: { _0: "P2" } } }, { mention: { page: { _0: "P2" } }, t: "P2" }] },
  { ...base, text: [{ m: { b: true, color: "red", link: "https://example.org" }, t: "b" }, { eq: "x^2", t: "x" }] },
  { ...base, parent: "d:D", type: "page", updatedBy: "me", values: {
    a: { date: { _0: { day: "2026-05-14", includeTime: false, start: 5 } } }, b: { number: { _0: 1.5 } }, c: { status: { _0: "x" } }, d: { text: { _0: "t" } },
    e: { text: { _0: [{ t: "x" }] } }, f: { url: { _0: "u" } }, g: { multiSelect: { _0: ["a", "b"] } }, h: { relation: { _0: ["r"] } }, i: { checkbox: { _0: false } },
    j: { uniqueID: { _0: 7 } }, k: { person: { _0: [] } }, l: { select: { _0: "s" } }, m: { date: { _0: { end: 6, endDay: "2026-05-15", includeTime: true, start: 5 } } } } },
];

/** Ergebnis von Zod und `fastBlock`: gleich bis auf die Reihenfolge – oder `fastBlock` hält sich heraus. */
function compare(data: unknown): boolean {
  const zod = safeParseRecordOfKind("block", structuredClone(data));
  const fast = fastBlock(structuredClone(data), new Map());
  if (fast === undefined) return false;
  expect(zod.ok, `durchgelassen, was das Schema ablehnt: ${JSON.stringify(data)}`).toBe(true);
  // Text, nicht nur Inhalt: auch die Reihenfolge der Felder ist dieselbe.
  expect(JSON.stringify(fast)).toBe(JSON.stringify(zod.ok ? zod.record.data : undefined));
  return true;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

describe("fastBlock = Schema", () => {
  it("gewöhnliche Blöcke gehen den schnellen Weg und kommen gleich heraus", () => {
    for (const b of usual) expect(compare(b), JSON.stringify(b)).toBe(true);
  });

  it("Korpus aus Swift: gleich, wo der schnelle Weg antwortet; unbekannte Felder und Typen über Zod", () => {
    expect(corpus.length).toBeGreaterThan(40);
    expect(corpus.filter(compare).length).toBeGreaterThan(20);
    expect(fastBlock({ ...base, aiSummary: "neu" })).toBeUndefined();
    expect(fastBlock({ ...base, values: { a: { futureCase: { x: 1 } } } })).toBeUndefined();
  });

  it("Ungültiges beantwortet nie der schnelle Weg", () => {
    const bad: unknown[] = [null, 7, "x", [], {}, { ...base, parent: "x:1" }, { ...base, parent: 7 }, { ...base, id: 1 }, { ...base, sk: null }, { ...base, createdAt: "1" },
      { ...base, updatedAt: Infinity }, { ...base, text: 5 }, { ...base, text: [5] }, { ...base, text: [{ t: 5 }] }, { ...base, text: null }, { ...base, stamp: null },
      { ...base, stamp: { ...stamp, millis: 1.5 } }, { ...base, stamp: { ...stamp, counter: -1 } }, { ...base, stamp: { ...stamp, node: 1 } }, { ...base, stamp: { millis: 1, counter: 1 } },
      { ...base, props: null }, { ...base, props: { checked: "ja" } }, { ...base, props: { icon: 5 } }, { ...base, values: [] }, { ...base, values: { a: { number: { _0: 1 }, text: { _0: "x" } } } },
      { ...base, values: { a: { number: { _0: "1" } } } }, { ...base, values: { a: { select: { _0: 1 } } } }, { ...base, values: { a: { multiSelect: { _0: [1] } } } },
      { ...base, values: { a: { date: { _0: { start: 1 } } } } }, { ...base, trashedAt: null }, { ...base, updatedBy: null }];
    for (const b of bad) {
      expect(safeParseRecordOfKind("block", b).ok, JSON.stringify(b)).toBe(false);
      expect(fastBlock(b), JSON.stringify(b)).toBeUndefined();
    }
  });

  it("zufällig verfälschte Blöcke: nie mehr durchgelassen als vom Schema, sonst gleich", () => {
    const rnd = rng(5);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
    const junk = [null, true, false, 0, -1, 1.5, 2 ** 54, Infinity, "", "w", "b:x", "x:y", [], {}, ["a"], [1], [{ t: "x" }], { _0: 1 }, { _0: "x" }, { b: true }, { t: "x" }, { page: { _0: "p" } }, { extra: 1, _0: "x" }];
    const names = ["id", "type", "parent", "sk", "text", "props", "values", "stamp", "t", "m", "mention", "eq", "_0", "date", "number", "page", "b", "color", "checked", "icon", "neu", "origin", "author", "__proto__", "day", "remind"];
    /** Eine Stelle irgendwo im Baum ersetzen, entfernen oder ergänzen. */
    const damage = (v: unknown): unknown => {
      if (typeof v !== "object" || v === null || rnd() < 0.15) return structuredClone(pick(junk));
      if (Array.isArray(v)) {
        const out = [...v] as unknown[];
        if (out.length === 0 || rnd() < 0.2) out.push(structuredClone(pick(junk)));
        else { const i = Math.floor(rnd() * out.length); out[i] = damage(out[i]); }
        return out;
      }
      const out = { ...(v as Record<string, unknown>) };
      const keys = Object.keys(out), r = rnd();
      if (keys.length === 0 || r < 0.2) out[pick(names)] = structuredClone(pick(junk));
      else if (r < 0.35) delete out[pick(keys)];
      else { const k = pick(keys); out[k] = damage(out[k]); }
      return out;
    };
    let fast = 0;
    const all = [...usual, ...corpus];
    for (let i = 0; i < 20_000; i++) {
      let b: unknown = structuredClone(pick(all));
      for (let n = Math.floor(rnd() * 3); n >= 0; n--) b = damage(b);
      if (compare(b)) fast++;
    }
    expect(fast).toBeGreaterThan(500);
  });

  it("teilt gleiche Eltern und Gerätekennungen (ein Text für alle Geschwister), ändert aber keinen Wert", () => {
    const pool = new Map<string, string>();
    const a = fastBlock(JSON.parse(JSON.stringify(base)), pool)!, b = fastBlock(JSON.parse(JSON.stringify({ ...base, id: "B" })), pool)!;
    expect([a.parent, b.parent, a.stamp?.node]).toEqual(["b:P", "b:P", "5EED0001"]);
    expect([...pool.keys()].sort()).toEqual(["5EED0001", "b:P"]);
  });
});
