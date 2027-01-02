// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { mergeBlockEdit, mergeText, type WireRecord } from "../src/index.js";

describe("Zwei Änderungen am selben Text", () => {
  it("an verschiedenen Stellen bleiben beide", () => {
    expect(mergeText("mitte", "vorn mitte", "mitte hinten")).toBe("vorn mitte hinten");
    expect(mergeText("mitte", "mitte hinten", "vorn mitte")).toBe("vorn mitte hinten");
    expect(mergeText("eins zwei drei", "eins drei", "eins zwei drei vier")).toBe("eins drei vier");
  });
  it("mehrere Stellen hier, eine dazwischen dort: alle bleiben", () => {
    expect(mergeText("one two three four five", "one two X three four five", "one A two three four B five")).toBe("one A two X three four B five");
    expect(mergeText("one two three four five", "one A two three four B five", "one two X three four five")).toBe("one A two X three four B five");
    expect(mergeText("one two three four five", "two three four", "one two X three four five")).toBe("two X three four");
  });
  it("mehrere Stellen, eine davon verschieden ersetzt: kein Ergebnis", () => {
    expect(mergeText("one two three four five", "ONE two left four five", "one two right four FIVE")).toBeUndefined();
    expect(mergeText("one two three four five", "A one five B", "one two X three four five")).toBeUndefined();
  });
  it("mehrere Stellen, an einer schreiben beide Ähnliches: beides bleibt", () => {
    expect(mergeText("one two three four", "one a two three X four", "Y one and two three four")).toBe("Y one and a two three X four");
  });
  it("mehrere Stellen, eine davon verschieden formatiert: kein Ergebnis", () => {
    const text = (color: string | undefined, end: string) => [{ t: "one " }, { t: "two", m: color ? { c: color } : {} }, { t: ` three${end}` }];
    expect(mergeText("one two three", text("red", " A") as never, text("blue", "") as never)).toBeUndefined();
  });
  it("an derselben Stelle eingefügt: nichts geht verloren", () => {
    expect(mergeText("a", "aX", "aY")).toBe("aYX");
    expect(mergeText(undefined, "X", "Y")).toBe("YX");
  });
  it("dieselbe Stelle verschieden ersetzt: kein Ergebnis", () => {
    expect(mergeText("older", "mine!", "other")).toBeUndefined();
  });
  it("Formatierung, Erwähnungen und Emoji bleiben ganz", () => {
    const mention = { t: "Plan", mention: { page: { _0: "P" } } };
    expect(mergeText([{ t: "siehe " }, mention], [{ t: "siehe " }, mention, { t: " heute" }], [{ t: "siehe", m: { b: true } }, { t: " " }, mention]))
      .toEqual([{ t: "siehe", m: { b: true } }, { t: " " }, mention, { t: " heute" }]);
    expect(mergeText("👍", "👍!", "a👍")).toBe("a👍!");
  });
});

describe("Zwei Änderungen am selben Block", () => {
  const block = (data: Record<string, unknown>) => ({ kind: "block", data: { id: "x", type: "todo", parent: "b:p", sk: "a", text: "Milch", ...data } }) as unknown as WireRecord;
  it("Häkchen hier, Text und Platz dort", () => {
    const r = mergeBlockEdit(block({}), block({ props: { checked: true }, updatedAt: 5 }), block({ text: "Milch holen", sk: "b", updatedAt: 4 }));
    expect(r?.data).toMatchObject({ text: "Milch holen", sk: "b", props: { checked: true }, updatedAt: 5 });
  });
  it("im Papierkorb bleibt im Papierkorb, ein entferntes Feld bleibt entfernt", () => {
    expect(mergeBlockEdit(block({}), block({ text: "Milch 2" }), block({ trashedAt: 9 }))?.data).toMatchObject({ text: "Milch 2", trashedAt: 9 });
    const r = mergeBlockEdit(block({ props: { checked: true } }), block({ props: {} }), block({ props: { checked: true }, text: "Milch 3" }));
    expect(r?.data).toMatchObject({ text: "Milch 3", props: {} });
    expect((r?.data as { props: object }).props).not.toHaveProperty("checked");
  });
  it("zwei Orte zugleich sind ein Widerspruch", () => {
    expect(mergeBlockEdit(block({}), block({ sk: "b" }), block({ sk: "c" }))).toBeUndefined();
  });
  const values = (base: object | undefined, ours: object | undefined, theirs: object | undefined, single?: (id: string) => boolean) => {
    const r = mergeBlockEdit(block({ values: base }), block({ values: ours }), block({ values: theirs }), single);
    return r && ((r.data as { values?: object }).values ?? "keine");
  };
  const num = (n: number) => ({ number: { _0: n } }), rel = (...ids: string[]) => ({ relation: { _0: ids } });
  it("Werte einer Zeile gelten je Spalte", () => {
    expect(values({ a: num(1) }, { a: num(2) }, { a: num(1), b: num(3) })).toEqual({ a: num(2), b: num(3) });
    expect(values(undefined, { a: num(1) }, { b: num(2) })).toEqual({ a: num(1), b: num(2) });
    expect(values({ a: num(1), b: num(1) }, { b: num(1) }, { a: num(1) })).toBe("keine");
  });
  it("dieselbe Zelle zweimal verschieden bleibt ein Widerspruch, auch gelöscht gegen geändert", () => {
    expect(values({ a: num(1) }, { a: num(2) }, { a: num(3) })).toBeUndefined();
    expect(values({ a: num(1) }, {}, { a: num(3) })).toBeUndefined();
    expect(values({ a: num(1) }, { a: rel("x") }, { a: num(3) })).toBeUndefined();
  });
  it("Relationen gelten je Verweis", () => {
    expect(values({ r: rel("t") }, { r: rel("t", "u") }, {})).toEqual({ r: rel("u") });
    expect(values({}, { r: rel("u") }, { r: rel("t") })).toEqual({ r: rel("t", "u") });
    expect(values({ r: rel("a", "b") }, { r: rel("a") }, { r: rel("b") })).toBe("keine");
    expect(values({ r: rel("a", "b") }, { r: rel("b", "c") }, { r: rel("a", "b", "d") })).toEqual({ r: rel("b", "d", "c") });
  });
  it("darf eine Relation nur auf eine Seite zeigen, sind zwei verschiedene Ziele ein Widerspruch", () => {
    const single = (id: string) => id === "r";
    expect(values({ r: rel("a") }, { r: rel("b") }, { r: rel("c") }, single)).toBeUndefined();
    expect(values({ r: rel("a") }, { r: rel("b") }, { r: rel("a"), n: num(1) }, single)).toEqual({ r: rel("b"), n: num(1) });
    expect(values({ r: rel("a") }, { r: rel("b") }, {}, single)).toEqual({ r: rel("b") });
  });
  it("unbekannte Angaben an einer Relation bleiben", () => {
    const more = (ids: string[], x: object, y: object) => ({ relation: { _0: ids, ...x }, ...y });
    expect(values({ r: rel("a") }, { r: more(["a", "b"], { later: 1 }, {}) }, { r: more(["a", "c"], {}, { note: "n" }) })).toEqual({ r: more(["a", "c", "b"], { later: 1 }, { note: "n" }) });
  });
  it("viele Verweise dauern nicht quadratisch", () => {
    const many = Array.from({ length: 20_000 }, (_, i) => `id-${i}`);
    const run = (n: number) => { const at = performance.now(); values({ r: rel(...many.slice(0, n)) }, { r: rel(...many.slice(0, n), "u") }, { r: rel(...many.slice(0, n), "t") }); return performance.now() - at; };
    run(2000);
    // Abwechselnd und neunmal: Eine Pause des Rechners trifft sonst alle großen Läufe auf einmal und sieht aus wie Wachstum.
    const times = Array.from({ length: 9 }, () => [run(2000), run(20_000)] as const);
    const small = Math.min(...times.map(([t]) => t)), large = Math.min(...times.map(([, t]) => t));
    expect(large / Math.max(small, 0.2)).toBeLessThan(40);
  });
});
