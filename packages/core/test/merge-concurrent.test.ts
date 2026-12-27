// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { mergeConcurrentBlock, mergeConcurrentText, textDistance, type RichText, type WireRecord } from "../src/index.js";
import { expectWithinBudget } from "./perf-budget.js";

const merge = (base: RichText | undefined, ours: RichText | undefined, theirs: RichText | undefined) => mergeConcurrentText(base, ours, theirs);

describe("Zwei Geräte ändern denselben Text", () => {
  it("vorn und hinten, auch mehrere Stellen auf einmal", () => {
    expect(merge("Gemeinsam", "Gemeinsam OFFA", "ONB Gemeinsam")).toBe("ONB Gemeinsam OFFA");
    expect(merge("eins zwei drei vier", "EINS zwei drei VIER", "eins zwei und drei vier")).toBe("EINS zwei und drei VIER");
    expect(merge("Milch, Brot, Käse", "Milch, Käse", "Milch, Brot, Käse, Obst")).toBe("Milch, Käse, Obst");
  });
  it("an derselben Stelle bleibt beides", () => {
    expect(merge("Einkauf", "Einkauf Brot", "Einkauf Milch")).toBe("Einkauf Milch Brot");
    expect(merge("rot", "blau", "grün")).toBe("grün blau");
    expect(merge(undefined, "X", "Y")).toBe("YX");
  });
  it("im selben Wort", () => {
    expect(merge("Haus", "Hausboot", "Vorhaus")).toBe("Vorhausboot");
    expect(merge("Haus", "Hausboot", "xHaus")).toBe("xHausboot");
  });
  it("nichts steht doppelt da", () => {
    expect(merge("a", "a neu", "a neu")).toBe("a neu");
    expect(merge("a", "a neu", "a neu und mehr")).toBe("a neu und mehr");
    expect(merge("a", "b a neu", "b a neu")).toBe("b a neu");
  });
  it("Formatierung und Text getrennt, Erwähnungen ganz", () => {
    const mention = { t: "Plan", mention: { page: { _0: "P" } } };
    expect(merge("alles fett", [{ t: "alles fett", m: { b: true } }], "alles sehr fett")).toEqual([{ t: "alles ", m: { b: true } }, { t: "sehr " }, { t: "fett", m: { b: true } }]);
    expect(merge([{ t: "siehe " }, mention], [{ t: "siehe " }, mention, { t: " heute" }], [{ t: "bitte siehe " }, mention])).toEqual([{ t: "bitte siehe " }, mention, { t: " heute" }]);
  });
  it("Emoji und Schrift ohne Leerzeichen", () => {
    expect(merge("👨‍👩‍👧 da", "👨‍👩‍👧 da!", "wir 👨‍👩‍👧 da")).toBe("wir 👨‍👩‍👧 da!");
    expect(merge("今日は雨", "今日は雨です", "明日も今日は雨")).toBe("明日も今日は雨です");
    expect(merge("مرحبا بك", "مرحبا بك اليوم", "أهلا مرحبا بك")).toBe("أهلا مرحبا بك اليوم");
  });
  it("nur formatiert und am selben Wort getippt: die Formatierung bleibt an den alten Zeichen", () => {
    const bold = [{ t: "abcd", m: { b: true } }];
    const both = [{ t: "ab", m: { b: true } }, { t: "X" }, { t: "cd", m: { b: true } }];
    expect(merge("abcd", bold, "abXcd")).toEqual(both);
    expect(merge("abcd", "abXcd", bold)).toEqual(both);
    expect(merge("abcd", bold, "ganz anders")).toBe("ganz anders");
  });
  it("fett hier, kursiv dort: beides", () => {
    const b = [{ t: "wichtig", m: { b: true } }], i = [{ t: "wichtig", m: { i: true } }], all = [{ t: "wichtig", m: { b: true, i: true } }];
    expect(merge("wichtig", b, i)).toEqual(all);
    expect(merge("wichtig", i, b)).toEqual(all);
    expect(merge(all, b, all)).toEqual(b);
  });
  it("zwei Erwähnungen mit gleichem Namen bleiben zwei, und keine verdoppelt sich", () => {
    const at = (id: string) => ({ t: "Alex", mention: { page: { _0: id } } });
    const r = merge(undefined, [at("P")], [at("Q")]) as { mention?: unknown }[];
    expect(r.flatMap((x) => (x.mention ? [x.mention] : []))).toEqual([at("Q").mention, at("P").mention]);
    const swapped = merge("rot", [at("P")], "blau") as { t: string; mention?: unknown }[];
    expect(swapped).toEqual([{ t: "blau " }, at("P")]);
  });
  it("Emoji mit Hautton oder als Familie: kein halbes bleibt stehen", () => {
    expect(merge("👍", "👍🏻", "👍🏿")).toBe("👍🏿👍🏻");
    expect(merge("👨‍👩‍👧", "👨‍👩‍👦", "👨‍👩‍👧 da")).toBe("👨‍👩‍👦 da");
  });
  it("lange Texte bleiben schnell", () => {
    const long = Array.from({ length: 6000 }, (_, i) => `w${i}`).join(" ");
    expectWithinBudget("Zusammenführen", { ms: 1500 }, () => {
      const t0 = performance.now();
      expect(merge(long, `A ${long} B`, long.replace("w3000", "neu")) === `A ${long.replace("w3000", "neu")} B`).toBe(true);
      return { ms: performance.now() - t0 };
    });
  });
});

describe("Zwei Geräte ändern denselben Block", () => {
  const stamp = (millis: number) => ({ millis, counter: 0, node: "n" });
  const block = (data: Record<string, unknown>) => ({ kind: "block", data: { id: "x", type: "todo", parent: "b:p", sk: "a", text: "Milch", stamp: stamp(1), ...data } }) as unknown as WireRecord;
  it("Häkchen, Text und Platz", () => {
    const r = mergeConcurrentBlock(block({}), block({ props: { checked: true }, stamp: stamp(3) }), block({ text: "Milch holen", parent: "b:q", sk: "b", stamp: stamp(2) }));
    expect(r?.data).toMatchObject({ text: "Milch holen", parent: "b:q", sk: "b", props: { checked: true } });
  });
  it("Datenbankzeile: jede Spalte für sich, in derselben gilt die spätere", () => {
    const r = mergeConcurrentBlock(block({ values: { a: 1, b: 1, c: 1 } }), block({ values: { a: 2, b: 1, c: 2 }, stamp: stamp(2) }), block({ values: { a: 1, b: 3, c: 3 }, stamp: stamp(3) }));
    expect((r?.data as unknown as { values: unknown }).values).toEqual({ a: 2, b: 3, c: 3 });
  });
  it("letzte Spalte hier geleert, dort eine andere gefüllt; Spalten dürfen heißen, wie sie wollen", () => {
    const values = (r: WireRecord | undefined) => (r?.data as unknown as { values?: unknown }).values;
    expect(values(mergeConcurrentBlock(block({ values: { a: 1 } }), block({ stamp: stamp(3) }), block({ values: { a: 1, b: 2 }, stamp: stamp(2) })))).toEqual({ b: 2 });
    expect(values(mergeConcurrentBlock(block({ values: { a: 1 } }), block({ stamp: stamp(3) }), block({ stamp: stamp(2) })))).toBeUndefined();
    const odd = JSON.parse('{"__proto__":1,"constructor":2}') as object;
    const r = values(mergeConcurrentBlock(block({ values: {} }), block({ values: odd, stamp: stamp(3) }), block({ values: { toString: 3 }, stamp: stamp(2) })));
    expect(JSON.parse(JSON.stringify(r))).toEqual(JSON.parse('{"__proto__":1,"constructor":2,"toString":3}'));
    expect(Object.keys(r as object).sort()).toEqual(["__proto__", "constructor", "toString"]);
  });
  it("ein Platz kommt immer ganz von einer Seite, Papierkorb bleibt", () => {
    const r = mergeConcurrentBlock(block({}), block({ parent: "b:q", sk: "m", stamp: stamp(2) }), block({ sk: "z", trashedAt: 9, stamp: stamp(3) }));
    expect(r?.data).toMatchObject({ parent: "b:p", sk: "z", trashedAt: 9 });
  });
});

describe("Zusammenführen: lange und dichte Texte", () => {
  it("viele gleiche Stücke ohne Halt: nichts steht doppelt da", () => {
    const base = "x ".repeat(3000) + "x";
    expect(mergeConcurrentText(base, `A${base}`, `${base} B`)).toBe(`A${base} B`);
    const many = Array.from({ length: 4000 }, (_, i) => (i % 2 ? "a" : "b")).join(" ");
    expect(mergeConcurrentText(many, `eins ${many} zwei`, many.replace("b a", "b neu a"))).toBe(`eins ${many.replace("b a", "b neu a")} zwei`);
  });

  it("mehrere Änderungen im selben Wort: zeichenweise", () => {
    expect(mergeConcurrentText("Donaudampfschiff", "(Donaudampfschiffe)", "Donaudampf-schiff")).toBe("(Donaudampf-schiffe)");
    expect(mergeConcurrentText("https://example.com/path/file", "http://example.com/path/file2", "https://example.org/path/files")).not.toMatch(/path.*path/);
  });

  it("dieselbe Stelle ganz ersetzt: beides steht da, auch wenn das eine im anderen vorkommt", () => {
    expect(mergeConcurrentText("nice", "cold", "warm")).toBe("warm cold");
    expect(mergeConcurrentText("I like ", "I like a", "I like banana")).toContain("banana");
    expect(String(mergeConcurrentText("I like ", "I like a", "I like banana")).replace("banana", "")).toContain("a");
  });

  it("Abstand: der nähere Stand", () => {
    const theirs = "milk and very fresh bread";
    expect(textDistance("milk and fresh bread", theirs)).toBeLessThan(textDistance("milk", theirs));
    expect(textDistance("milk", "milk")).toBe(0);
  });

  it("löscht einer im Wort, das der andere ändert, steht der Rest nicht doppelt da", () => {
    expect(mergeConcurrentText("e下u万丈不专丞", "e下u万两丈专丞", "eu万丈丞")).toBe("eu万两丈丞");
  });

  it("kommt ein Wort zweimal vor, zählt das an derselben Stelle", () => {
    expect(String(mergeConcurrentText("st丆ar丄t七", "丑丛 与s丝t丆art七", "专s上t丆ar三且 万丕丄t七")).match(/丆/g)).toHaveLength(1);
  });

  it("beide haben fast denselben Satz eingefügt: Er steht einmal da, mit beiden Änderungen", () => {
    expect(mergeConcurrentText("Milk. Bread.", "Milk. Please buy some fresh eggs today. Bread.", "Milk. Please buy some eggs today or tomorrow. Bread.")).toBe("Milk. Please buy some fresh eggs today or tomorrow. Bread.");
    // Zwei verschiedene Sätze bleiben zwei
    const two = String(mergeConcurrentText("Milk.", "Milk. Call the plumber.", "Milk. Book a train to Graz."));
    expect(two).toContain("Call the plumber.");
    expect(two).toContain("Book a train to Graz.");
  });

  it("Chinesische Zeichen halten einzeln zusammen, auch wenn sich die Wortgrenzen verschieben", () => {
    const both = String(mergeConcurrentText("丄丁 一s下tar万t", "丄 一业 s下ta丞r万丒丘专丕t", "丁 一不 両丣s下t丌a七丏 r丗 且丙丐丟万世t丂"));
    for (const c of "一业丞万丒丘专丕不両丣丌七丏丗且丙丐丟世丂") expect(both.split(c), c).toHaveLength(2);
  });
});

describe("Zwei Geräte ändern denselben Termin (M223)", () => {
  const HOUR = 3_600_000;
  const event = { v: 1, revision: "r0", title: "Vet", startMs: HOUR, endMs: 2 * HOUR, allDay: false, zone: "Europe/Vienna", location: "", notes: "" };
  const at = (wall: number, change: Record<string, unknown>) => {
    const calendarEvent = { ...event, ...change };
    return { kind: "block", data: { id: "e", type: "calendarEvent", parent: "w", sk: "a", text: calendarEvent.title, props: { calendarEvent }, stamp: { wall, counter: 0, node: "n" + wall } } } as unknown as WireRecord;
  };
  const both = (ours: WireRecord, theirs: WireRecord) => (mergeConcurrentBlock(at(1, {}), ours, theirs)!.data as unknown as { text: string; props: { calendarEvent: Record<string, unknown> } });

  it("Ort hier, Notiz dort: beides bleibt, auf beiden Geräten mit derselben neuen Revision", () => {
    const a = at(2, { revision: "ra", location: "North gate" }), b = at(3, { revision: "rb", notes: "Bring papers" });
    const x = both(a, b).props.calendarEvent, y = both(b, a).props.calendarEvent;
    expect(x).toMatchObject({ location: "North gate", notes: "Bring papers", startMs: HOUR });
    expect(y).toEqual(x);
    expect(["r0", "ra", "rb"]).not.toContain(x.revision);
    expect(x.revision).toMatch(/^[^:]+$/);
  });
  it("die Zeit kommt als Ganzes von einer Seite, der Titel steht nur einmal da", () => {
    const got = both(at(2, { revision: "ra", startMs: 3 * HOUR, endMs: 4 * HOUR, title: "Vet Mira" }), at(3, { revision: "rb", endMs: 5 * HOUR, title: "Vet Otis" }));
    expect(got.props.calendarEvent).toMatchObject({ startMs: HOUR, endMs: 5 * HOUR, title: "Vet Otis" });
    expect(got.text).toBe("Vet Otis");
    // Verschoben hier, umbenannt dort
    expect(both(at(2, { revision: "ra", startMs: 3 * HOUR, endMs: 4 * HOUR }), at(3, { revision: "rb", title: "Vet Otis" })).props.calendarEvent).toMatchObject({ startMs: 3 * HOUR, endMs: 4 * HOUR, title: "Vet Otis" });
  });
  it("zwei geänderte Tage einer Serie bleiben beide", () => {
    const got = both(at(2, { revision: "ra", exceptions: { "2026-01-05": null } }), at(3, { revision: "rb", exceptions: { "2026-01-06": { title: "Later" } } }));
    expect(got.props.calendarEvent.exceptions).toEqual({ "2026-01-05": null, "2026-01-06": { title: "Later" } });
  });
  it("nur eine Seite hat geändert: ihr Stand samt Revision", () => {
    const a = at(2, { revision: "ra", location: "North gate" });
    expect(both(a, at(3, {})).props.calendarEvent).toEqual({ ...event, revision: "ra", location: "North gate" });
  });
});
