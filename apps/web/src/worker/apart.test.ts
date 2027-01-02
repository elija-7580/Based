// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Agent ändert Text, während ein Fenster ihn über Echtzeit-Text schreibt: genau ein Fenster übernimmt ihn, einmal.
// Das Zusammenspiel mit Netz und Server prüft live-text-soak.test.ts.
import { createPage, WorkspaceStore, type Block } from "@based/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApartText, withEdit } from "./apart.js";

let store: WorkspaceStore, apart: ApartText, offered: number[], pushed: number;
const type = (text: string, name = "Agent") => store.transact(name, (tx) => tx.update("x", (b) => { b.text = text; }));

beforeEach(() => {
  vi.useFakeTimers();
  store = new WorkspaceStore({ node: "TEST0001" });
  const page = createPage(store, { title: "P" });
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: "one two", createdAt: 0, updatedAt: 0 } as Block }));
  offered = [];
  pushed = 0;
  let seq = 0;
  apart = new ApartText(store, { seqOf: () => (seq += 1), pushed: () => pushed }, (edits) => offered.push(...edits.map((e) => e.key)));
});
afterEach(() => { apart.close(); vi.useRealTimers(); });
const observe = (live: string[] = []) => store.observe((c) => apart.note(c, new Set(live)));

it("bietet eine Änderung an, und nur das erste Fenster bekommt sie", () => {
  observe();
  type("one two three");
  expect(offered).toHaveLength(1);
  expect(apart.take(offered)).toEqual([{ key: offered[0], id: "x", before: "one two", after: "one two three" }]);
  expect(apart.take(offered)).toEqual([]);
});

it("auch was ein Fenster ohne Echtzeit-Text schickt, wird einem mit angeboten", () => {
  observe();
  const b = store.blocks.get("x")!;
  // Wie `applyLocal`: mit den Stempeln des Fensters
  store.transact("Edit", (tx) => tx.put({ kind: "block", data: { ...b, text: "one two three", stamp: store.clock.now() } }), { undoable: false, keepStamps: true });
  expect(apart.take(offered)).toEqual([{ key: offered[0], id: "x", before: "one two", after: "one two three" }]);
});

it("Text aus dem Fenster selbst, Zusammengeführtes und Häkchen zählen nicht", () => {
  const stop = observe(["x"]);
  type("one two three");
  stop();
  observe();
  type("one two three four", "Merge");
  store.transact("Agent", (tx) => tx.update("x", (b) => { b.checked = true; }));
  expect(offered).toEqual([]);
});

it("meldet sich das Fenster nicht mehr, darf ein anderes; danach ist es erledigt", () => {
  observe();
  type("one two three");
  const [key] = offered;
  apart.take([key!]);
  vi.advanceTimersByTime(6000);
  expect(offered).toEqual([key, key]);
  expect(apart.take([key!])).toHaveLength(1);
  apart.done([key!]);
  vi.advanceTimersByTime(6000);
  expect(offered).toHaveLength(2);
});

it("überschreibt ein eben verbundenes Fenster die Änderung, wird sie noch einmal angeboten, außer sie war schon gesendet", () => {
  observe();
  type("one two three");
  apart.overwritten(["other"]);
  expect(offered).toHaveLength(1);
  apart.overwritten(["x"]);
  expect(offered).toHaveLength(2);
  apart.done(offered);
  type("one two three four");
  pushed = 2; // steht jetzt auch im Y.Doc des Servers
  apart.overwritten(["x"]);
  expect(offered).toHaveLength(3);
});

const text = () => store.blocks.get("x")?.text;
/** Ein verbundenes Fenster schreibt den Stand aus seinem Y.Doc. */
const derive = (value: string) => {
  store.transact("Edit", (tx) => tx.update("x", (b) => { b.text = value; }), { undoable: false, derived: true });
  apart.overwritten(["x"]);
};

it("überschrieben, und kein Fenster übernimmt: dann schreibt der Worker sie selbst, auch wenn der überschriebene Stand gesendet ist", () => {
  observe();
  type("one two three");
  derive("zero one two");
  pushed = 99;
  vi.advanceTimersByTime(4000);
  expect(text()).toBe("zero one two");
  vi.advanceTimersByTime(2000);
  expect(text()).toBe("zero one two three");
});

it("das Fenster bekommt sie und verschwindet, ein anderes überschreibt: wieder angeboten, und am Ende nicht verloren", () => {
  observe();
  type("one two three");
  apart.take(offered);
  derive("one two");
  pushed = 99;
  vi.advanceTimersByTime(5500);
  expect(offered).toHaveLength(2);
  vi.advanceTimersByTime(5000);
  expect(text()).toBe("one two three");
});

it("zwei Änderungen am selben Block gehen an dasselbe Fenster, eine spätere wartet auf die erste", () => {
  observe();
  type("one two three");
  type("one two four");
  const [a, b] = offered;
  expect(apart.take([b!]).map((e) => e.key)).toEqual([a, b]);
  type("one two");
  const c = offered.at(-1)!;
  expect(apart.take([c])).toEqual([]);
  apart.done([a!, b!]);
  expect(offered.at(-1)).toBe(c);
  expect(offered).toHaveLength(4);
  expect(apart.take([c])).toHaveLength(1);
});

it("vom Server zurückgegeben und neu vorgemerkt: gilt noch nicht als gesendet", () => {
  observe();
  type("one two three");
  store.transact("Merge", (tx) => tx.update("x", (b) => { b.text = "zero one two three"; }), { undoable: false });
  pushed = 1;
  derive("one two");
  expect(offered).toHaveLength(2);
  vi.advanceTimersByTime(6000);
  expect(text()).toBe("one two three");
});

// 26.12.2026, Dauertest: Der Agent schrieb, das ging hinaus, danach führte der Abgleich weiteres Tippen zusammen.
it("längst beim Server und danach noch einmal zusammengeführt: Die Änderung kommt kein zweites Mal", () => {
  observe();
  type("one twoX");
  pushed = 1;
  store.transact("Merge", (tx) => tx.update("x", (b) => { b.text = "one twoYX three"; }), { undoable: false });
  derive("one twoYX three four");
  expect(offered).toHaveLength(1);
  expect(apart.take(offered)).toEqual([]);
  vi.advanceTimersByTime(6000);
  expect(text()).toBe("one twoYX three four");
});

it("scheitert das Speichern, wird es wiederholt", () => {
  observe();
  type("one two three");
  derive("zero one two");
  const real = store.transact.bind(store);
  let full = true;
  vi.spyOn(store, "isReadOnly", "get").mockImplementation(() => tried && full);
  let tried = false;
  vi.spyOn(store, "transact").mockImplementation((...args) => { tried = true; if (!full) real(...args); });
  vi.advanceTimersByTime(6000);
  expect(text()).toBe("zero one two");
  full = false;
  vi.advanceTimersByTime(6000);
  expect(text()).toBe("zero one two three");
});

it("führt mit dem zusammen, was inzwischen getippt wurde, und schreibt nichts doppelt", () => {
  const edit = { before: "one two", after: "one two three" };
  expect(withEdit(edit, "zero one two")).toBe("zero one two three");
  expect(withEdit(edit, "zero one two three")).toBe("zero one two three");
});

it("leitet ein Fenster seinen Text ab, bevor es die Änderungen kennt, bleiben sie gespeichert", () => {
  observe();
  type("one two t");
  type("one two th");
  expect(apart.within("x", "one two")).toBe("one two th");
  // Kennt es sie schon, auch nur zum Teil, stehen sie nicht doppelt da; was es selbst hat, bleibt
  expect(apart.within("x", "one two t")).toBe("one two th");
  expect(apart.within("x", "one two th")).toBe("one two th");
  expect(apart.within("x", "zero one two")).toBe("zero one two th");
  expect(apart.within("y", "one two")).toBe("one two");
  apart.done(apart.take(offered).map((e) => e.key));
  expect(apart.within("x", "one two")).toBe("one two");
});

// 28.12.2026: In einer neuen Zeile getippt, bevor ihr Echtzeit-Text da war. Das Fenster schrieb es beim Binden selbst ins
// Y.Doc, übernahm es danach noch einmal von hier, und es stand doppelt da.
it("Getipptes in einer neuen Zeile gilt als erledigt, sobald dasselbe Fenster dafür Echtzeit-Text hat, das andere nicht", () => {
  let window = 1;
  store.observe((c) => apart.note(c, new Set(), { window, soon: ["x"] }));
  type("one two O");
  type("one two Ow");
  window = 2;
  type("zero one two Ow");
  apart.bound({ window: 1, bound: ["x"] });
  expect(apart.within("x", "one two opens Ow t")).toBe("zero one two opens Ow t");
  expect(apart.take(offered).map((e) => e.after)).toEqual(["zero one two Ow"]);
});

it("gelöschte Buchstaben kommen dabei nicht zurück", () => {
  observe();
  type("one tw");
  expect(apart.within("x", "one two")).toBe("one tw");
  type("");
  expect(apart.within("x", "one two")).toBeUndefined();
});

it("übernimmt sie kein Fenster, geht der Record noch einmal hinaus, auch wenn sie darin steht", () => {
  observe();
  type("one two three");
  apart.overwritten(["x"]);
  const before = store.blocks.get("x")!.stamp!, seen: string[] = [];
  store.observe((c) => seen.push(c.origin));
  vi.advanceTimersByTime(6000);
  expect(store.blocks.get("x")!.text).toBe("one two three");
  expect(store.blocks.get("x")!.stamp).not.toEqual(before);
  expect(seen).toEqual(["local"]);
});

it("Astra E18-003: Überschriebenes liegt auf dem Gerät, bis es übernommen ist, und der nächste Start holt es nach", () => {
  let saved: { id: string; before?: unknown; after?: unknown }[] = [];
  const keep = (lost: typeof saved) => { saved = structuredClone(lost); };
  let seq = 0;
  apart.close();
  apart = new ApartText(store, { seqOf: () => (seq += 1), pushed: () => pushed }, (edits) => offered.push(...edits.map((e) => e.key)), () => true, keep as never);
  observe();
  type("one two three");
  expect(saved).toEqual([]);
  // Das Fenster schreibt seine alte Fassung zurück, dann endet der Tab.
  type("one two", "Merge");
  apart.overwritten(["x"]);
  expect(saved).toEqual([{ id: "x", before: "one two", after: "one two three" }]);
  apart.close();
  offered = [];
  apart = new ApartText(store, { seqOf: () => (seq += 1), pushed: () => pushed }, (edits) => offered.push(...edits.map((e) => e.key)), () => true, keep as never);
  apart.restore(structuredClone(saved) as never);
  expect(offered).toHaveLength(1);
  vi.advanceTimersByTime(60_000);
  expect(store.blocks.get("x")?.text).toBe("one two three");
  expect(saved).toEqual([]);
});

// #781: Ging eine überschriebene Änderung als Record hinaus, kann sie über den Server schon im Y.Doc stehen.
/** Was ein Fenster aus seinem Y.Doc schickt, wie in `StoreHost.write`. */
const fromDoc = (value: string) => {
  const both = apart.within("x", value) as string;
  derive(both);
  return both;
};

it.each([
  ["ein Zeichen", "one !two", "1one !two", "1one !two"],
  ["absichtlich zweimal dasselbe", "one !!two", "1one !!two", "1one !!two"],
  ["nur ein Teil kam zurück", "one !?two", "1one !two", "1one !?two"],
])("steht eine überschriebene und inzwischen gesendete Änderung im Y.Doc, kommt sie kein zweites Mal hinzu (%s)", (_, typed, doc, want) => {
  observe();
  type(typed);
  expect(fromDoc("one two")).toBe(typed);
  pushed = 99;
  expect(fromDoc(doc)).toBe(want);
  // Auch nicht, wenn ein Fenster sie erst jetzt übernimmt
  const edits = apart.take(offered.slice(0, 1));
  expect(edits.map((e) => withEdit(e, doc))).toEqual([want]);
});

it("noch nicht gesendet kann sie dort nicht stehen: Dasselbe Zeichen von jemand anderem bleibt daneben", () => {
  observe();
  type("one !two");
  expect(fromDoc("one two")).toBe("one !two");
  expect(fromDoc("1one !two")).toBe("1one !!two");
});

it("schreibt der Worker sie selbst, steht sie im Record schon und kommt kein zweites Mal hinzu", () => {
  observe();
  type("one !two");
  expect(fromDoc("1one two")).toBe("1one !two");
  vi.advanceTimersByTime(6000);
  expect(text()).toBe("1one !two");
});
