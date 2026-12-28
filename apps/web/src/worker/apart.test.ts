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
