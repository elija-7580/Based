// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Prüfung 26.12.2026: nichts wird still überschrieben (offene Felder bei Umsortieren, Sperren, fremder Änderung, Wechsel
// der Zeile), und jedes „Undo“ nimmt das Richtige zurück.
import { Component, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addRow, createDatabase, createTaskTracker, deleteOption, deleteProperty, deleteRows, deleteView, ensureWorkspaceRuns, MemoryPersistence, placeProperty, pv, setDatabaseLocked, setFilter, setGroupBy,
  setValue, setValues, titleOf, valueCase, WorkspaceStore, type PropertySchema,
} from "@based/core";
import { DBContext, useDatabaseContext } from "./context.js";
import { DatabaseView } from "./DatabaseView.js";
import type { PeekRenderProps } from "./DatabaseView.js";
import { RowProperties } from "./RowProperties.js";
import { newRowValues } from "./layouts/shared.js";
import { PropertyConfig, PropertyMenu } from "./menus/PropertyMenu.js";
import { restoreCell } from "./logic/cellDraft.js";
import { undoOwner } from "./logic/undoOwner.js";

const PROPS: PropertySchema[] = [
  { id: "a", name: "Alpha", type: "text" }, { id: "b", name: "Beta", type: "text" }, { id: "n", name: "Num", type: "number" }, { id: "p", name: "Spot", type: "place" },
  { id: "s", name: "Kind", type: "select", options: [{ id: "o1", name: "One", color: "blue" }, { id: "o2", name: "Two", color: "red" }] },
] as PropertySchema[];

function make(titles = ["R1", "R2", "R3"]) {
  let t = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
  const made = createDatabase(store, { parent: "w", title: "Notes", sampleRows: titles.length, undoable: false });
  const db = structuredClone(store.databases.get(made.databaseID)!);
  db.properties = [...db.properties.filter((p) => p.type === "title"), ...structuredClone(PROPS)];
  store.transact("schema", (tx) => tx.put({ kind: "database", data: db }), { undoable: false });
  const rows = store.children("d:" + db.id);
  rows.forEach((id, i) => store.transact("seed", (tx) => tx.update(id, (x) => { x.text = titles[i]!; delete x.values; }), { undoable: false }));
  const view = [...store.views.values()].find((v) => v.databaseID === db.id)!;
  store.transact("view", (tx) => tx.put({ kind: "view", data: { ...structuredClone(view), properties: db.properties.map((p) => ({ id: p.id, visible: true })) } }), { undoable: false });
  return { store, dbID: db.id, viewID: view.id, rows };
}
type Made = ReturnType<typeof make>;
const text = (m: Made, row: string, prop: string) => valueCase(m.store.blocks.get(row)?.values?.[prop])?.[1];

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1400);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
  HTMLElement.prototype.scrollIntoView = () => undefined;
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { flushSync(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const act = (f: () => void) => { flushSync(f); flushSync(() => undefined); };
const show = (m: Made, extra: { readOnly?: boolean } = {}) => act(() => root.render(<DatabaseView store={m.store} databaseID={m.dbID} viewID={m.viewID} {...extra} />));
const grid = () => host.querySelector<HTMLElement>("[role=grid]")!;
const cell = (row: string, col: number) => host.querySelector<HTMLElement>(`[data-cell="${row}:${col}"]`)!;
const field = () => document.querySelector<HTMLInputElement | HTMLTextAreaElement>(".dbui-popover input, .dbui-popover textarea");
const press = (el: Element | Window, key: string, mods: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods })); });
const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const clickAway = () => act(() => { for (const kind of ["mousedown", "mouseup", "click"]) document.body.dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true })); });
const open = async (row: string, col: number) => {
  await vi.waitFor(() => expect(cell(row, col)).toBeTruthy());
  act(() => cell(row, col).click());
  await vi.waitFor(() => expect(field()).toBeTruthy());
};
/** Eine Änderung von einem anderen Gerät: nicht im eigenen Undo. */
const remote = (m: Made, row: string, prop: string, value: string) =>
  act(() => { m.store.transact("remote", (tx) => tx.update(row, (x) => { x.values = { ...x.values, [prop]: prop === "p" ? pv("place", value) : pv("text", value) }; }), { undoable: false }); });

describe("offenes Feld", () => {
  it("bleibt bei seiner Property, wenn die Spalten umsortiert werden", async () => {
    const m = make(), row = m.rows[0]!;
    setValue(m.store, row, "b", pv("text", "beta"));
    show(m);
    await open(row, 1);
    type(field()!, "for alpha");
    act(() => placeProperty(m.store, m.store.views.get(m.viewID)!, "a", { after: "b" }));
    press(field()!, "Enter");
    expect(text(m, row, "a")).toBe("for alpha");
    expect(text(m, row, "b")).toBe("beta");
  });

  it("unberührt geschlossen, überschreibt keinen inzwischen neuen Wert; Getipptes steht neben der anderen Fassung zur Wahl", async () => {
    const m = make(), row = m.rows[0]!;
    setValue(m.store, row, "a", pv("text", "old"));
    show(m);
    await open(row, 1);
    remote(m, row, "a", "new");
    clickAway();
    expect(field()).toBeNull();
    expect(text(m, row, "a")).toBe("new");
    await open(row, 1);
    remote(m, row, "a", "newer");
    type(field()!, "mine");
    clickAway();
    // Beide Fassungen bleiben, bis eine gewählt ist.
    expect(text(m, row, "a")).toBe("newer");
    expect(field()!.value).toBe("mine");
    expect(document.querySelector(".dbui-conflict")?.textContent).toContain("newer");
    act(() => [...document.querySelectorAll<HTMLElement>(".dbui-conflict button")].find((b) => b.textContent?.includes("Keep mine"))!.click());
    expect(text(m, row, "a")).toBe("mine");
    expect(field()).toBeNull();
  });

  it("Ort: geschrieben wird nur, was hier geändert wurde", async () => {
    const m = make(), row = m.rows[0]!;
    setValue(m.store, row, "p", pv("place", JSON.stringify({ name: "Cafe", address: "Old St" })));
    show(m);
    await open(row, 4);
    remote(m, row, "p", JSON.stringify({ name: "Cafe", address: "New St" }));
    clickAway();
    expect(JSON.parse(text(m, row, "p") as string)).toMatchObject({ address: "New St" });
    await open(row, 4);
    remote(m, row, "p", JSON.stringify({ name: "Cafe", address: "Third St" }));
    type(field()!, "Bar");
    clickAway();
    expect(JSON.parse(text(m, row, "p") as string)).toMatchObject({ name: "Bar", address: "Third St" });
  });

  it("geht zu und schreibt nicht, wenn die Datenbank gesperrt wird", async () => {
    const m = make(), row = m.rows[0]!;
    show(m);
    for (const col of [1, 5]) {
      await open(row, col);
      if (col === 1) type(field()!, "draft");
      act(() => setDatabaseLocked(m.store, m.dbID, true));
      await vi.waitFor(() => expect(field()).toBeNull());
      expect(m.store.blocks.get(row)?.values).toBeUndefined();
      act(() => setDatabaseLocked(m.store, m.dbID, false));
    }
    // Sperre und Enter im selben Zug, bevor neu gezeichnet ist.
    await open(row, 1);
    type(field()!, "draft");
    flushSync(() => { setDatabaseLocked(m.store, m.dbID, true); field()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(text(m, row, "a")).toBeUndefined();
  });

  it("Peek: der Entwurf gehört zu seiner Zeile, auch wenn sie wechselt", async () => {
    const m = make(), [one, two] = m.rows as [string, string];
    setValue(m.store, two, "a", pv("text", "second"));
    function Peek({ rowID }: { rowID: string }) {
      const ctx = useDatabaseContext(m.store, m.dbID, {});
      return ctx ? <DBContext.Provider value={ctx}><RowProperties rowID={rowID} /></DBContext.Provider> : null;
    }
    act(() => root.render(<Peek rowID={one} />));
    act(() => host.querySelector<HTMLElement>(".dbui-rowprop-value")!.click());
    type(field()!, "first");
    act(() => root.render(<Peek rowID={two} />));
    clickAway();
    await vi.waitFor(() => expect(field()).toBeNull());
    expect(text(m, two, "a")).toBe("second");
    await vi.waitFor(() => expect(text(m, one, "a")).toBe("first"));
  });
});

describe("Feld verschwindet, ohne geschlossen zu werden", () => {
  /** Aufgaben-Tracker mit einer eben über „New“ angelegten, leeren Aufgabe. */
  const task = async (peek?: { render: (p: PeekRenderProps) => ReactNode }) => {
    let t = 1000;
    const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
    const { databaseID: dbID } = createTaskTracker(store, { parent: "w", title: "Tasks", undoable: false });
    const view = [...store.views.values()].find((v) => v.databaseID === dbID && v.type === "table")!;
    if (peek) store.transact("search", (tx) => tx.put({ kind: "view", data: { ...structuredClone(view), type: "list" } }), { undoable: false });
    const create: { current: (() => boolean) | null } = { current: null };
    const seen = new Set(store.children("d:" + dbID));
    const draw = () => act(() => root.render(<DatabaseView store={store} databaseID={dbID} viewID={view.id} createRowRef={create} {...(peek ? { peek, onOpenPage: () => undefined } : {})} />));
    draw();
    const fresh = () => { act(() => create.current!()); const id = store.children("d:" + dbID).find((x) => !seen.has(x))!; seen.add(id); return id; };
    return { store, dbID, view, fresh };
  };

  it("während die Zelle offen ist, wartet ihr Text bei der Shell; die Zeile und Undo bleiben unberührt", async () => {
    const m = make(), kept = new Map<string, [string, string]>();
    const cellDrafts = { keep: (r: string, p: string, was: string, now: string) => void kept.set(r + p, [was, now]), drop: (r: string, p: string) => void kept.delete(r + p) };
    act(() => root.render(<DatabaseView store={m.store} databaseID={m.dbID} viewID={m.viewID} cellDrafts={cellDrafts} />));
    await open(m.rows[0]!, 1);
    expect(kept.size).toBe(0);
    const step = m.store.lastUndoStep;
    type(field()!, "a long"); type(field()!, "a long text");
    expect([...kept]).toEqual([[m.rows[0]! + "a", ["", "a long text"]]]);
    expect([m.store.lastUndoStep, text(m, m.rows[0]!, "a")]).toEqual([step, undefined]);
    // Escape übernimmt den Text wie bisher
    press(field()!, "Escape");
    await vi.waitFor(() => expect(field()).toBeNull());
    expect([kept.size, m.store.blocks.get(m.rows[0]!)!.values?.a]).toEqual([0, pv("text", "a long text")]);
    m.store.undo();
    expect(text(m, m.rows[0]!, "a")).toBeUndefined();
  });

  it("geht der Tab zu, steht der Text in der Zeile; kommt er zurück, gilt das Feld weiter", async () => {
    const m = make();
    show(m); await open(m.rows[0]!, 1);
    type(field()!, "half a"); act(() => { window.dispatchEvent(new Event("pagehide")); });
    expect(text(m, m.rows[0]!, "a")).toBe("half a");
    type(field()!, "half a sentence"); press(field()!, "Enter");
    expect(text(m, m.rows[0]!, "a")).toBe("half a sentence");
  });

  it("der gemerkte Text kommt nur in eine Zelle, die noch so dasteht wie beim Öffnen", () => {
    const m = make(), [row] = m.rows as [string];
    expect(restoreCell(m.store, row, "a", "", "a long text")).toBe(true);
    expect(text(m, row, "a")).toBe("a long text");
    expect(restoreCell(m.store, row, "a", "", "a long text")).toBe(true); // schon eingetragen
    expect(restoreCell(m.store, row, "a", "", "something else")).toBe(false);
    expect(restoreCell(m.store, row, "n", "", "12,x")).toBe(false);
    expect(restoreCell(m.store, row, "gone", "", "text")).toBe(false);
    setDatabaseLocked(m.store, m.dbID, true);
    expect(restoreCell(m.store, row, "b", "", "text")).toBe(false);
    expect([text(m, row, "a"), text(m, row, "b"), text(m, row, "n")]).toEqual(["a long text", undefined, undefined]);
  });

  it("was beim Schließen der App schon als Wert gespeichert ist, gilt als eingetragen, auch wenn es anders getippt war", async () => {
    for (const [prop, typed, stored] of [["n", "1,5", 1.5], ["n", "1.50", 1.5], ["n", "007", 7], ["w", " https://based.example ", "https://based.example"]] as const) {
      const m = make(), row = m.rows[0]!;
      m.store.transact("schema", (tx) => tx.put({ kind: "database", data: { ...structuredClone(m.store.databases.get(m.dbID)!), properties: [...m.store.databases.get(m.dbID)!.properties, { id: "w", name: "Web", type: "url" }] } }), { undoable: false });
      expect(restoreCell(m.store, row, prop, "", typed)).toBe(true);
      expect(text(m, row, prop)).toBe(stored);
      expect(restoreCell(m.store, row, prop, "", typed), typed).toBe(true);
      expect(restoreCell(m.store, row, prop, "", prop === "n" ? "2,5" : "https://other.example")).toBe(false);
      expect(text(m, row, prop)).toBe(stored);
    }
  });

  it("neue Aufgabe: der getippte Name bleibt, wenn die ganze Ansicht verschwindet", async () => {
    const { store, fresh } = await task();
    const id = fresh();
    await vi.waitFor(() => expect(field()).toBeTruthy());
    type(field()!, "Buy bread");
    act(() => root.render(null));
    await vi.waitFor(() => expect(field()).toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    expect(store.blocks.get(id)?.text).toBe("Buy bread");
  });

  it("neue Aufgabe: der getippte Name bleibt, wenn gleich die nächste angelegt wird; eine unberührte geht", async () => {
    const { store, fresh } = await task();
    const one = fresh();
    await vi.waitFor(() => expect(field()).toBeTruthy());
    type(field()!, "Buy bread");
    const two = fresh();
    await vi.waitFor(() => expect(store.blocks.get(one)?.text).toBe("Buy bread"));
    act(() => root.render(null));
    await vi.waitFor(() => expect(store.blocks.has(two)).toBe(false));
    expect(store.blocks.get(one)?.text).toBe("Buy bread");
  });

  it("Peek einer neuen Aufgabe: ein getipptes Feld bleibt mit seiner Zeile, wenn alles verschwindet", async () => {
    const { store, dbID, fresh } = await task({ render: (p) => <RowProperties rowID={p.rowID} /> });
    act(() => store.transact("schema", (tx) => {
      const d = structuredClone(store.databases.get(dbID)!);
      tx.put({ kind: "database", data: { ...d, properties: [...d.properties, PROPS[0]!] } });
    }, { undoable: false }));
    const id = fresh();
    const label = () => [...host.querySelectorAll<HTMLElement>(".dbui-rowprop")].find((r) => r.textContent?.includes("Alpha"));
    await vi.waitFor(() => expect(label()).toBeTruthy());
    act(() => label()!.querySelector<HTMLElement>(".dbui-rowprop-value")!.click());
    await vi.waitFor(() => expect(field()).toBeTruthy());
    type(field()!, "42");
    act(() => root.render(null));
    await new Promise((r) => setTimeout(r, 20));
    expect(valueCase(store.blocks.get(id)?.values?.a)?.[1]).toBe("42");
  });

  it("Ort: auch hier kommt Getipptes noch in seine Zelle", async () => {
    const m = make(), row = m.rows[0]!;
    show(m);
    await open(row, 4);
    type(field()!, "Cafe");
    act(() => root.render(null));
    await vi.waitFor(() => expect(text(m, row, "p")).toContain("Cafe"));
  });

  it("Zeile im Peek gewechselt: Getipptes gilt wie beim Schließen, und ⌘Z holt den fremden Wert zurück", async () => {
    const m = make(), [one, two] = m.rows as [string, string];
    setValue(m.store, one, "a", pv("text", "old"));
    function Peek({ rowID }: { rowID: string }) {
      const ctx = useDatabaseContext(m.store, m.dbID, {});
      return ctx ? <DBContext.Provider value={ctx}><RowProperties rowID={rowID} /></DBContext.Provider> : null;
    }
    act(() => root.render(<Peek rowID={one} />));
    act(() => host.querySelector<HTMLElement>(".dbui-rowprop-value")!.click());
    type(field()!, "mine");
    remote(m, one, "a", "theirs");
    act(() => root.render(<Peek rowID={two} />));
    await vi.waitFor(() => expect(text(m, one, "a")).toBe("mine"));
    m.store.undo();
    expect(text(m, one, "a")).toBe("theirs");
  });

  it("anderer Store mit denselben Kennungen: der Text landet dort, wo er getippt wurde", async () => {
    const m = make(), row = m.rows[0]!;
    const other = new WorkspaceStore({ persistence: new MemoryPersistence(m.store.allRecords()), node: "other" });
    show(m);
    await open(row, 1);
    type(field()!, "mine");
    show({ ...m, store: other });
    await vi.waitFor(() => expect(text(m, row, "a")).toBe("mine"));
    expect(other.blocks.get(row)?.values?.a).toBeUndefined();
  });
});

describe("Tabelle", () => {
  it("⌘⌫ löscht keine Zeile, die der Filter verbirgt", async () => {
    const m = make(), row = m.rows[0]!;
    show(m);
    await open(row, 0);
    press(field()!, "Escape");
    act(() => setFilter(m.store, m.viewID, { combinator: "and", items: [{ condition: { _0: { propertyID: "title", op: "contains", value: { text: { _0: "R2" } } } } }] } as never));
    await vi.waitFor(() => expect(cell(row, 0)).toBeNull());
    expect(cell(m.rows[1]!, 0)).toBeTruthy();
    press(grid(), "Backspace", { metaKey: true });
    press(grid(), "Backspace");
    expect(m.rows.map((id) => m.store.blocks.get(id)?.trashedAt)).toEqual([undefined, undefined, undefined]);
    expect(titleOf(m.store, row)).toBe("R1");
  });

  it("gesperrt oder nur lesbar: keine Griffe für die Spaltenbreite", () => {
    const m = make();
    show(m);
    expect(host.querySelectorAll(".dbui-resize").length).toBeGreaterThan(0);
    show(m, { readOnly: true });
    expect(host.querySelectorAll(".dbui-resize")).toHaveLength(0);
    show(m);
    act(() => setDatabaseLocked(m.store, m.dbID, true));
    expect(host.querySelectorAll(".dbui-resize")).toHaveLength(0);
  });

  it("„Undo“ nach dem Löschen holt genau diese Zeile zurück, nicht den letzten Schritt", async () => {
    const m = make(), [one, two] = m.rows as [string, string];
    show(m);
    await open(one, 0);
    press(field()!, "Escape");
    press(grid(), "Backspace", { metaKey: true });
    expect(m.store.blocks.get(one)?.trashedAt).toBeDefined();
    act(() => setValue(m.store, two, "a", pv("text", "later")));
    act(() => host.querySelector<HTMLElement>("[data-testid=deleted-bar] button")!.click());
    expect(m.store.blocks.get(one)?.trashedAt).toBeUndefined();
    expect(text(m, two, "a")).toBe("later");
  });
});

it("Board: Gruppe weg und wieder da, ohne Absturz", () => {
  const m = make();
  const errors: unknown[] = [];
  class Catch extends Component<{ children: ReactNode }, { bad: boolean }> {
    override state = { bad: false };
    static getDerivedStateFromError() { return { bad: true }; }
    override componentDidCatch(e: unknown) { errors.push(e); }
    override render() { return this.state.bad ? null : this.props.children; }
  }
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  m.store.transact("board", (tx) => tx.put({ kind: "view", data: { ...structuredClone(m.store.views.get(m.viewID)!), type: "board", groupBy: { propertyID: "s" } } }), { undoable: false });
  act(() => root.render(<Catch><DatabaseView store={m.store} databaseID={m.dbID} viewID={m.viewID} /></Catch>));
  expect(host.querySelector("[data-testid=board]")).toBeTruthy();
  act(() => setGroupBy(m.store, m.viewID, { propertyID: "gone" }));
  expect(host.querySelector("[data-testid=board]")).toBeNull();
  act(() => setGroupBy(m.store, m.viewID, { propertyID: "s" }));
  expect(errors).toEqual([]);
  expect(host.querySelector("[data-testid=board]")).toBeTruthy();
});

describe("⌘Z", () => {
  it("geteilte Ansicht: nur die Datenbank mit dem Fokus geht zurück", () => {
    const left = make(), right = make();
    for (const m of [left, right]) setValue(m.store, m.rows[0]!, "a", pv("text", "typed"));
    act(() => root.render(<><section><DatabaseView store={left.store} databaseID={left.dbID} viewID={left.viewID} /></section><section tabIndex={-1}><DatabaseView store={right.store} databaseID={right.dbID} viewID={right.viewID} /></section></>));
    const [, second] = [...host.querySelectorAll<HTMLElement>("[role=grid]")];
    act(() => second!.focus());
    press(second!, "z", { metaKey: true });
    expect([text(left, left.rows[0]!, "a"), text(right, right.rows[0]!, "a")]).toEqual(["typed", undefined]);
    // Danach steht der Fokus nirgends: weiter die zuletzt benutzte.
    act(() => second!.blur());
    press(document.body, "z", { metaKey: true, shiftKey: true });
    expect(text(right, right.rows[0]!, "a")).toBe("typed");
    // Der Bereich selbst hat den Fokus: die Datenbank darin.
    const roots = [...host.querySelectorAll<HTMLElement>(".dbui-root")];
    expect(undoOwner(roots[0]!.parentElement)).toBe(roots[0]);
    expect(undoOwner(roots[1]!.parentElement)).toBe(roots[1]);
  });

  it("Zeile, Ansicht, Property, Option und Fill down kommen ganz zurück", () => {
    const m = make(), { store } = m, [one, two] = m.rows as [string, string];
    setValues(store, m.rows.map((rowID) => ({ rowID, propertyID: "s", value: pv("select", "o1") })));
    setGroupBy(store, m.viewID, { propertyID: "s", hiddenGroups: ["o1"] } as never);
    const extra = structuredClone(store.views.get(m.viewID)!);
    store.transact("second", (tx) => { tx.put({ kind: "view", data: { ...extra, id: "v2", name: "Second", sortKey: "z" } }); tx.update(extra.blockID, (b) => { b.props = { ...b.props, viewIDs: [...new Set([...(b.props?.viewIDs ?? [m.viewID]), "v2"])] }; }); }, { undoable: false });
    const state = () => {
      const strip = (o: object) => JSON.stringify(o, (k, v: unknown) => (["stamp", "updatedAt", "updatedBy"].includes(k) ? undefined : v));
      return [...store.blocks.values(), ...store.databases.values(), ...store.views.values()].map(strip).sort();
    };
    const before = state();
    for (const change of [
      () => deleteRows(store, [one, two]),
      () => deleteView(store, "v2"),
      () => deleteProperty(store, m.dbID, "s"),
      () => deleteProperty(store, m.dbID, "p"), // leer, nur Aufbau
      () => deleteOption(store, m.dbID, "s", "o1"),
      () => setValues(store, [{ rowID: two, propertyID: "s", value: pv("select", "o2") }], "Fill down"),
    ]) {
      change();
      expect(state()).not.toEqual(before);
      store.undo();
      expect(state()).toEqual(before);
    }
  });
});

describe("Menüs", () => {
  const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const menu = (m: Made, node: ReactNode) => {
    function Shell() {
      const ctx = useDatabaseContext(m.store, m.dbID, {});
      return ctx ? <DBContext.Provider value={ctx}>{node}</DBContext.Provider> : null;
    }
    act(() => root.render(<Shell />));
  };
  const schema = (m: Made, f: (db: NonNullable<ReturnType<Made["store"]["databases"]["get"]>>) => void) =>
    act(() => { const db = structuredClone(m.store.databases.get(m.dbID)!); f(db); m.store.transact("schema", (tx) => tx.put({ kind: "database", data: db }), { undoable: false }); });

  it("View settings: der Name bleibt die erste Spalte", () => {
    const m = make();
    show(m);
    act(() => button("View settings").click());
    act(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((x) => x.textContent?.startsWith("Properties"))!.click());
    const order = () => m.store.views.get(m.viewID)!.properties!.map((p) => p.id);
    const title = m.store.databases.get(m.dbID)!.properties[0]!;
    expect(button("Move Alpha up").disabled).toBe(true);
    expect(button(`Move ${title.name} down`).disabled).toBe(true);
    act(() => button("Move Beta up").click());
    expect(order().slice(0, 3)).toEqual([title.id, "b", "a"]);
  });

  it("View settings: eine neue Eigenschaft steht in dieser Ansicht, gesperrt gibt es keine", () => {
    const m = make();
    show(m);
    const open = () => {
      act(() => button("View settings").click());
      act(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((x) => x.textContent?.startsWith("Properties"))!.click());
    };
    const line = () => document.querySelector<HTMLElement>("[data-testid=settings-new-property]");
    open();
    act(() => line()!.click());
    act(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((x) => x.textContent === "Number")!.click());
    const added = m.store.databases.get(m.dbID)!.properties.at(-1)!;
    expect(added).toMatchObject({ name: "Number", type: "number" });
    expect(m.store.views.get(m.viewID)!.properties).toContainEqual({ id: added.id, visible: true });
    expect(document.querySelector<HTMLInputElement>("input[aria-label='Property name']")!.value).toBe("Number");
    schema(m, (db) => { db.locked = true; });
    expect(line()).toBeNull();
  });

  it("Property umbenennen: Enter übernimmt und schließt", () => {
    const m = make(), closed = vi.fn();
    menu(m, <PropertyMenu p={PROPS[0]!} view={m.store.views.get(m.viewID)!} anchor={host} onClose={closed} />);
    const name = document.querySelector<HTMLInputElement>("[aria-label='Property name']")!;
    type(name, "Renamed");
    press(name, "Enter");
    expect(m.store.databases.get(m.dbID)!.properties.find((p) => p.id === "a")?.name).toBe("Renamed");
    expect(closed).toHaveBeenCalled();
  });

  it("Rollup: eine Wahl, die von sich selbst abhinge, wird nicht gespeichert", () => {
    const m = make();
    schema(m, (db) => { db.properties.push({ id: "rel", name: "Rel", type: "relation", relation: { databaseID: db.id } }, { id: "roll", name: "Roll", type: "rollup", rollup: { relationPropertyID: "rel", targetPropertyID: "a", function: "showOriginal" } }); });
    const p = m.store.databases.get(m.dbID)!.properties.find((x) => x.id === "roll")!;
    menu(m, <PropertyConfig p={p} />);
    const pick = document.querySelector<HTMLSelectElement>("[aria-label='Rollup property']")!;
    const choose = (id: string) => act(() => { pick.value = id; pick.dispatchEvent(new Event("change", { bubbles: true })); });
    const target = () => m.store.databases.get(m.dbID)!.properties.find((x) => x.id === "roll")!.rollup!.targetPropertyID;
    choose("roll");
    expect(target()).toBe("a");
    expect(document.querySelector("[role=alert]")?.textContent).toContain("depend on itself");
    choose("b");
    expect(target()).toBe("b");
    expect(document.querySelector("[role=alert]")).toBeNull();
  });

  it("Formel: ein Schreibfehler steht da, auch ohne Zeilen", () => {
    const m = make([]);
    menu(m, <PropertyConfig p={{ id: "f", name: "F", type: "formula", formula: "1 + (" } as PropertySchema} />);
    expect(document.querySelector("[role=alert]")?.textContent).toBeTruthy();
    menu(m, <PropertyConfig key="ok" p={{ id: "f", name: "F", type: "formula", formula: "1 + 1" } as PropertySchema} />);
    expect(document.querySelector("[role=alert]")).toBeNull();
  });

  it("Ort: unbrauchbare Koordinaten nehmen den Namen beim Schließen nicht mit", async () => {
    const m = make(), row = m.rows[0]!;
    setValue(m.store, row, "p", pv("place", JSON.stringify({ name: "Cafe", lat: 48, lon: 16 })));
    show(m);
    await open(row, 4);
    type(field()!, "Bar");
    type(document.querySelector<HTMLInputElement>("[aria-label=Latitude]")!, "999");
    clickAway();
    expect(JSON.parse(text(m, row, "p") as string)).toEqual({ name: "Bar", lat: 48, lon: 16 });
  });
});

it("Board mit Bahnen: eine neue Karte bekommt den Wert ihrer Bahn, jede Art", () => {
  const m = make([]);
  const db = { ...m.store.databases.get(m.dbID)!, properties: [...m.store.databases.get(m.dbID)!.properties, { id: "who", name: "Who", type: "person" }, { id: "many", name: "Many", type: "multiSelect", options: [] }, { id: "ok", name: "Ok", type: "checkbox" }] as PropertySchema[] };
  const view = m.store.views.get(m.viewID)!, column = db.properties.find((p) => p.id === "s");
  for (const [propertyID, id, value] of [["who", "u1", ["u1"]], ["many", "x", ["x"]], ["ok", "true", true]] as const) {
    const v = newRowValues(db, view, column, "o1", { propertyID, id });
    expect([valueCase(v.s)?.[1], valueCase(v[propertyID])?.[1]]).toEqual(["o1", value]);
  }
  expect(newRowValues(db, view, column, "o1", { propertyID: "who", id: "" })).toEqual({ s: pv("select", "o1") });
});

describe("Name eines Felds im Menü", () => {
  const nameOf = (m: Made) => m.store.databases.get(m.dbID)!.properties.find((p) => p.id === "a")!.name;
  function Menu({ m }: { m: Made }) {
    const ctx = useDatabaseContext(m.store, m.dbID, {});
    const p = ctx?.db.properties.find((x) => x.id === "a");
    return ctx && p ? <DBContext.Provider value={ctx}><PropertyMenu p={p} view={m.store.views.get(m.viewID)!} anchor={{ x: 0, y: 0 }} onClose={() => undefined} /></DBContext.Provider> : null;
  }
  const input = () => document.querySelector<HTMLInputElement>("[aria-label='Property name']")!;
  const rename = (m: Made, name: string) => act(() => { const db = structuredClone(m.store.databases.get(m.dbID)!); db.properties.find((p) => p.id === "a")!.name = name; m.store.transact("remote", (tx) => tx.put({ kind: "database", data: db }), { undoable: false }); });

  it("Schließen schreibt keinen alten Namen über einen, der inzwischen von woanders kam", async () => {
    const m = make();
    act(() => root.render(<Menu m={m} />));
    rename(m, "Remote");
    await vi.waitFor(() => expect(input().value).toBe("Remote"));
    clickAway();
    expect(nameOf(m)).toBe("Remote");
  });

  it("nach Enter und ⌘Z bleibt es beim zurückgeholten Namen; Getipptes gilt weiter beim Schließen", async () => {
    const m = make();
    act(() => root.render(<Menu m={m} />));
    type(input(), "Typed");
    press(input(), "Enter");
    expect(nameOf(m)).toBe("Typed");
    act(() => { m.store.undo(); });
    clickAway();
    expect(nameOf(m)).toBe("Alpha");
    type(input(), "Later");
    clickAway();
    expect(nameOf(m)).toBe("Later");
  });
});

it("Runs: die Zeilen bieten in Tabelle und Liste kein „Duplicate“ an, „Delete“ schon", async () => {
  let t = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
  const { databaseID: dbID } = ensureWorkspaceRuns(store)!;
  const id = addRow(store, dbID, { title: "Daily check" })!;
  const view = [...store.views.values()].find((v) => v.databaseID === dbID && v.type === "table")!;
  for (const kind of ["table", "list"]) {
    store.transact("view", (tx) => tx.put({ kind: "view", data: { ...structuredClone(store.views.get(view.id)!), type: kind } as typeof view }), { undoable: false });
    show({ store, dbID, viewID: view.id, rows: [id] });
    await vi.waitFor(() => expect(host.querySelector("[aria-label^='Delete Daily check']")).toBeTruthy());
    expect(host.querySelector("[aria-label^='Duplicate']")).toBeNull();
  }
});

it.each(["board", "gallery", "list"] as const)("%s: „New“ öffnet den Namen der neuen Zeile, danach steht der Fokus auf ihr und nicht auf dem Knopf", async (kind) => {
  const m = make(), before = [...m.rows];
  m.store.transact("view", (tx) => tx.put({ kind: "view", data: { ...structuredClone(m.store.views.get(m.viewID)!), type: kind } }), { undoable: false });
  if (kind === "board") setGroupBy(m.store, m.viewID, { propertyID: "s" });
  show(m);
  const button = () => host.querySelector<HTMLElement>(".dbui-new-row")!;
  await vi.waitFor(() => expect(button()).toBeTruthy());
  act(() => { button().focus(); button().click(); });
  await vi.waitFor(() => expect(field()).toBeTruthy());
  const made = m.store.children("d:" + m.dbID).filter((id) => !before.includes(id));
  expect(made).toHaveLength(1);
  type(field()!, "Water the red roses");
  press(field()!, "Enter");
  expect(titleOf(m.store, made[0]!)).toBe("Water the red roses");
  await vi.waitFor(() => expect(document.activeElement?.closest("[data-row-id]")?.getAttribute("data-row-id")).toBe(made[0]));
});
