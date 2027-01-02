// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Issue 850, Aufgabenlisten: Zeilen gleiten genau dann, wenn sich die Reihenfolge geändert hat, und beginnen dort, wo sie
// gerade stehen. jsdom kennt `animate` nicht, hier steht ein Ersatz, der mitschreibt. Die Bewegung selbst wird im
// Browser gemessen (apps/web/e2e/task-motion.spec.ts).
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDatabase, deleteRows, MemoryPersistence, pv, setGroupBy, setValue, valueCase, WorkspaceStore, type DatabaseView as View, type PropertySchema,
} from "@based/core";
import { DatabaseView } from "./DatabaseView.js";
import { FADE, GLIDE, sameOrder } from "./layouts/glide.js";

const PROPS = [
  { id: "a", name: "Alpha", type: "text" }, { id: "n", name: "Number", type: "number" },
  { id: "s", name: "Kind", type: "select", options: [{ id: "o1", name: "One", color: "blue" }, { id: "o2", name: "Two", color: "red" }] },
] as PropertySchema[];
const TITLES = ["A", "B", "C"];
const TASKS = ["task", "tasks"] as const;

/** Drei Zeilen in der Gruppe „One“, nach `n` sortiert: A, B, C. */
function make(type: string) {
  let t = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
  const made = createDatabase(store, { parent: "w", title: "Notes", sampleRows: TITLES.length, undoable: false });
  const db = structuredClone(store.databases.get(made.databaseID)!);
  db.properties = [...db.properties.filter((p) => p.type === "title"), ...structuredClone(PROPS)];
  store.transact("schema", (tx) => tx.put({ kind: "database", data: db }), { undoable: false });
  const rows = store.children("d:" + db.id);
  rows.forEach((id, i) => store.transact("seed", (tx) => tx.update(id, (x) => { x.text = TITLES[i]!; x.values = { n: pv("number", i + 1), s: pv("select", "o1") }; }), { undoable: false }));
  const first = [...store.views.values()].find((v) => v.databaseID === db.id)!;
  const view = { ...structuredClone(first), type, sorts: [{ propertyID: "n", ascending: true }], properties: db.properties.map((p) => ({ id: p.id, visible: true })) } as View;
  store.transact("view", (tx) => tx.put({ kind: "view", data: view }), { undoable: false });
  setGroupBy(store, first.id, { propertyID: "s" });
  const [a, b, c] = rows as [string, string, string];
  return { store, dbID: db.id, viewID: first.id, a, b, c };
}
type Made = ReturnType<typeof make>;

/** Eine angestoßene Bewegung. `progress` stellt der Test: 0 am Anfang, `null` nach dem Ende. */
interface Move { row: string | undefined; from: Keyframe | undefined; options: unknown; progress: number | null; cancelled: boolean }

let host: HTMLElement, root: Root, moves: Move[];
beforeEach(() => {
  moves = [];
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1400);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1400);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return /scroll/.test(this.className) ? 600 : 32; });
  HTMLElement.prototype.scrollIntoView = () => undefined;
  Element.prototype.animate = function (this: Element, frames, options) {
    const move: Move = { row: rowOf(this), from: (frames as Keyframe[])[0], options, progress: 0, cancelled: false };
    moves.push(move);
    const cancel = () => { move.cancelled = true; move.progress = null; };
    return { effect: { getComputedTiming: () => ({ progress: move.progress }) }, cancel } as unknown as Animation;
  };
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  Reflect.deleteProperty(Element.prototype, "animate");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const act = (f: () => void) => { flushSync(f); flushSync(() => undefined); };
const show = (m: Made, noun: readonly [string, string] | undefined = TASKS) =>
  act(() => root.render(<DatabaseView store={m.store} databaseID={m.dbID} viewID={m.viewID} noun={noun} />));
const order = () => [...new Set([...host.querySelectorAll<HTMLElement>("[data-row-id]")].map((el) => el.dataset.rowId))];
const rank = (m: Made, row: string, n: number) => act(() => setValue(m.store, row, "n", pv("number", n)));

const PLACE = ".dbui-vrow, .dbui-vitem, .dbui-card-slot";
const rowOf = (el: Element) => (el.matches("[data-row-id]") ? el : el.querySelector("[data-row-id]"))?.getAttribute("data-row-id") ?? undefined;
/** Wo der Virtualisierer jede Aufgabe hingestellt hat. */
const tops = (): Record<string, number> => Object.fromEntries([...host.querySelectorAll<HTMLElement>(PLACE)]
  .filter((el) => rowOf(el)).map((el) => [rowOf(el)!, Number.parseFloat(el.style.transform.replace("translateY(", ""))]));
/** Die Bewegungen seit dem letzten Aufruf, je Aufgabe die erste Stelle. */
const taken = () => Object.fromEntries(moves.splice(0).map((move) => [move.row, { from: move.from, options: move.options }]));
const glideFrom = (top: number) => ({ from: { transform: `translateY(${top}px)`, offset: 0 }, options: GLIDE });
const fadeIn = { from: { opacity: 0, offset: 0 }, options: FADE };

describe.each(["table", "list", "board"])("Aufgaben als %s", (type) => {
  it("nur eine neue Reihenfolge lässt die Zeilen gleiten", () => {
    const m = make(type);
    show(m);
    expect(order()).toEqual([m.a, m.b, m.c]);
    act(() => setValue(m.store, m.a, "a", pv("text", "later")));
    rank(m, m.c, 4);
    expect(order()).toEqual([m.a, m.b, m.c]);
    // Auch das Nachmessen der Karten nach dem Öffnen (geschätzt höher als 32) bewegt nichts.
    expect(moves).toEqual([]);

    const before = tops();
    rank(m, m.a, 9);
    expect(order()).toEqual([m.b, m.c, m.a]);
    expect(moves).toHaveLength(3);
    expect(taken()).toEqual({ [m.a]: glideFrom(before[m.a]!), [m.b]: glideFrom(before[m.b]!), [m.c]: glideFrom(before[m.c]!) });
  });

  it("eine zweite Änderung beginnt dort, wo die Zeilen gerade stehen", () => {
    const m = make(type);
    show(m);
    const first = tops();
    rank(m, m.a, 9);
    const second = tops();
    const running = moves.splice(0);
    for (const move of running) move.progress = 0.25;
    rank(m, m.a, 0);
    expect(order()).toEqual([m.a, m.b, m.c]);
    expect(running.every((move) => move.cancelled)).toBe(true);
    const seen = (id: string) => glideFrom(first[id]! + (second[id]! - first[id]!) * 0.25);
    expect(taken()).toEqual({ [m.a]: seen(m.a), [m.b]: seen(m.b), [m.c]: seen(m.c) });
  });

  it("Rückgängig blendet die Zeile an ihrem Platz ein, die anderen machen ihr Platz", () => {
    const m = make(type);
    show(m);
    const all = tops();
    act(() => { deleteRows(m.store, [m.b]); });
    expect(order()).toEqual([m.a, m.c]);
    for (const move of moves) move.progress = null;
    expect(taken()).toEqual({ [m.c]: glideFrom(all[m.c]!) });

    const closed = tops();
    act(() => { m.store.undo(); });
    expect(order()).toEqual([m.a, m.b, m.c]);
    expect(taken()).toEqual({ [m.b]: fadeIn, [m.c]: glideFrom(closed[m.c]!) });
    expect(tops()).toEqual(all);
  });

  it("andere Datenbanken bleiben, wie sie sind", () => {
    const m = make(type);
    show(m, ["page", "pages"]);
    rank(m, m.a, 9);
    expect(order()).toEqual([m.b, m.c, m.a]);
    expect(moves).toEqual([]);
  });

  it("mit „Bewegung reduzieren“ steht alles sofort richtig", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)", addEventListener() {}, removeEventListener() {} }));
    const m = make(type);
    show(m);
    rank(m, m.a, 9);
    expect(order()).toEqual([m.b, m.c, m.a]);
    expect(moves).toEqual([]);
  });
});

it("Board: eine noch nie gemessene Karte stößt beim Messen keine zweite Bewegung an", () => {
  const m = make("board");
  // Vor dem Öffnen gelöscht: Die Höhe einer schon gezeigten Karte hätte der Virtualisierer sich gemerkt.
  deleteRows(m.store, [m.b]);
  show(m);
  act(() => { m.store.undo(); });
  const step = tops()[m.b]! - tops()[m.a]!;
  expect(tops()[m.c]! - tops()[m.b]!, "C steht nach dem Messen dicht unter B").toBe(step);
  expect(moves.map((move) => move.row).sort()).toEqual([m.b, m.c].sort());
});

it("Tabelle: die aktive Zelle bleibt an der Aufgabe, die den Platz wechselt", () => {
  const m = make("table");
  show(m);
  const grid = host.querySelector<HTMLElement>("[role=grid]")!;
  act(() => grid.focus());
  const active = () => host.querySelector<HTMLElement>("[data-cell].active")?.dataset.cell;
  const before = { cell: active(), id: grid.getAttribute("aria-activedescendant") };
  expect(before.cell).toBe(m.a + ":0");
  rank(m, m.a, 9);
  expect(order()).toEqual([m.b, m.c, m.a]);
  expect({ cell: active(), id: grid.getAttribute("aria-activedescendant") }).toEqual(before);
  expect(document.activeElement).toBe(grid);
});

it("Board: abgebrochenes Ziehen nimmt die Markierung der fremden Spalte weg und ändert nichts", async () => {
  const m = make("board");
  show(m);
  const card = host.querySelector<HTMLElement>(`.dbui-card[data-row-id="${m.a}"]`)!;
  const target = host.querySelector<HTMLElement>('[data-group-id="o2"]')!;
  const dataTransfer = { setData: () => undefined, getData: () => "", effectAllowed: "", dropEffect: "" };
  const drag = (el: Element, type: string) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, "dataTransfer", { value: dataTransfer });
    act(() => { el.dispatchEvent(e); });
  };
  drag(card, "dragstart");
  drag(target, "dragover");
  // `dragover` kommt laufend: React zeichnet danach erst in der nächsten Runde, `flushSync` zieht das nicht vor.
  await vi.waitFor(() => expect(target.classList.contains("drop")).toBe(true));
  // Esc: kein `drop`, und nicht jeder Browser schickt vorher noch ein `dragleave`.
  await vi.waitFor(() => {
    drag(card, "dragend");
    expect(host.querySelector(".dbui-board-col.drop, .drop-before")).toBeNull();
  });
  expect(order()).toEqual([m.a, m.b, m.c]);
  expect(valueCase(m.store.blocks.get(m.a)?.values?.s)?.[1]).toBe("o1");
  expect(moves).toEqual([]);
});

it("sameOrder vergleicht Zeilen, nicht Listen", () => {
  const rows = [{ id: "a" }, { id: "b" }];
  expect(sameOrder(rows, rows)).toBe(true);
  expect(sameOrder(rows, [{ id: "a" }, { id: "b" }])).toBe(true);
  expect(sameOrder(rows, [{ id: "b" }, { id: "a" }])).toBe(false);
  expect(sameOrder(rows, [{ id: "a" }])).toBe(false);
});
