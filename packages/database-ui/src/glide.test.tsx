// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// #850, Aufgabenlisten: `data-glide` steht genau dann an der Liste, wenn sich die Reihenfolge geändert hat. Die Bewegung
// selbst ist CSS (apps/web/src/tasks/tasks.css) und wird im Browser geprüft (apps/web/e2e/task-motion.spec.ts).
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDatabase, deleteRows, MemoryPersistence, pv, setGroupBy, setValue, valueCase, WorkspaceStore, type DatabaseView as View, type PropertySchema,
} from "@based/core";
import { DatabaseView } from "./DatabaseView.js";
import { GLIDE_HOLD_MS, sameOrder } from "./layouts/glide.js";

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

let host: HTMLElement, root: Root, measured: { row: string | undefined; gliding: boolean }[];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  measured = [];
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1400);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1400);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    if (this.matches(".dbui-vitem, .dbui-card-slot")) measured.push({ row: this.querySelector<HTMLElement>("[data-row-id]")?.dataset.rowId, gliding: !!this.closest("[data-glide]") });
    return /scroll/.test(this.className) ? 600 : 32;
  });
  HTMLElement.prototype.scrollIntoView = () => undefined;
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { flushSync(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const act = (f: () => void) => { flushSync(f); flushSync(() => undefined); };
const show = (m: Made, noun: readonly [string, string] | undefined = TASKS) =>
  act(() => root.render(<DatabaseView store={m.store} databaseID={m.dbID} viewID={m.viewID} noun={noun} />));
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const order = () => [...new Set([...host.querySelectorAll<HTMLElement>("[data-row-id]")].map((el) => el.dataset.rowId))];
const gliding = () => !!host.querySelector("[data-glide]");
const rank = (m: Made, row: string, n: number) => act(() => setValue(m.store, row, "n", pv("number", n)));

describe.each(["table", "list", "board"])("Aufgaben als %s", (type) => {
  it("nur eine neue Reihenfolge lässt die Zeilen gleiten, und nur kurz", () => {
    const m = make(type);
    show(m);
    expect(order()).toEqual([m.a, m.b, m.c]);
    expect(gliding()).toBe(false);

    act(() => setValue(m.store, m.a, "a", pv("text", "later")));
    rank(m, m.c, 4);
    expect(order()).toEqual([m.a, m.b, m.c]);
    expect(gliding()).toBe(false);

    rank(m, m.a, 9);
    expect(order()).toEqual([m.b, m.c, m.a]);
    expect(gliding()).toBe(true);
    wait(GLIDE_HOLD_MS - 1);
    expect(gliding()).toBe(true);
    wait(1);
    expect(gliding()).toBe(false);
    expect(order()).toEqual([m.b, m.c, m.a]);
  });

  it("eine zweite Änderung mitten in der Bewegung bekommt ihre volle Zeit", () => {
    const m = make(type);
    show(m);
    rank(m, m.a, 9);
    wait(GLIDE_HOLD_MS - 50);
    rank(m, m.a, 0);
    expect(order()).toEqual([m.a, m.b, m.c]);
    wait(GLIDE_HOLD_MS - 1);
    expect(gliding()).toBe(true);
    wait(1);
    expect(gliding()).toBe(false);
  });

  it("Rückgängig bringt die Zeile an ihren Platz zurück", () => {
    const m = make(type);
    show(m);
    act(() => { deleteRows(m.store, [m.b]); });
    expect(order()).toEqual([m.a, m.c]);
    expect(gliding()).toBe(true);
    wait(GLIDE_HOLD_MS);
    act(() => { m.store.undo(); });
    expect(order()).toEqual([m.a, m.b, m.c]);
    expect(gliding()).toBe(true);
  });

  it("andere Datenbanken bleiben, wie sie sind", () => {
    const m = make(type);
    show(m, ["page", "pages"]);
    rank(m, m.a, 9);
    expect(order()).toEqual([m.b, m.c, m.a]);
    expect(gliding()).toBe(false);
  });
});

it.each(["list", "board"])("%s: eine neue Zeile findet das Attribut schon vor, wenn sie gemessen wird", (type) => {
  const m = make(type);
  // Vor dem Öffnen gelöscht: Die Höhe einer schon gezeigten Zeile hätte der Virtualisierer sich gemerkt.
  deleteRows(m.store, [m.b]);
  show(m);
  measured = [];
  act(() => { m.store.undo(); });
  expect(measured.filter((x) => x.row === m.b)[0]).toEqual({ row: m.b, gliding: true });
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

it("Board: abgebrochenes Ziehen nimmt die Markierung der fremden Spalte weg und ändert nichts", () => {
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
  expect(target.classList.contains("drop")).toBe(true);
  // Esc: kein `drop`, und nicht jeder Browser schickt vorher noch ein `dragleave`.
  drag(card, "dragend");
  expect(host.querySelector(".dbui-board-col.drop, .drop-before")).toBeNull();
  expect(order()).toEqual([m.a, m.b, m.c]);
  expect(valueCase(m.store.blocks.get(m.a)?.values?.s)?.[1]).toBe("o1");
  expect(gliding()).toBe(false);
});

it("sameOrder vergleicht Zeilen, nicht Listen", () => {
  const rows = [{ id: "a" }, { id: "b" }];
  expect(sameOrder(rows, rows)).toBe(true);
  expect(sameOrder(rows, [{ id: "a" }, { id: "b" }])).toBe(true);
  expect(sameOrder(rows, [{ id: "b" }, { id: "a" }])).toBe(false);
  expect(sameOrder(rows, [{ id: "a" }])).toBe(false);
});
