// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Durchsicht des Codes am 26. 12. 2026, Datenbanken: je schwerem Fehler ein Test.
import { ASK_SETTLE_MS } from "@based/ui/astryx";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADDABLE_PROPERTY_TYPES, createDatabase, MemoryPersistence, pv, setFilter, setGroupBy, setRelationTarget, setValue, titleOf, valueCase, WorkspaceStore, type PropertySchema,
} from "@based/core";
import { DBContext, ShellSlots, useDatabaseContext, type RelationSource } from "./context.js";
import { CellEditor } from "./cells/CellEditor.js";
import { DatabaseView } from "./DatabaseView.js";
import { proposeAutofill, type AutofillProgress } from "./logic/autofill.js";
import { FilterEditor } from "./menus/FilterEditor.js";
import { PropertyMenu } from "./menus/PropertyMenu.js";
import { fromInputValue, withDate } from "./logic/values.js";
import { useFormFill } from "./useFormFill.js";

const PROPS: PropertySchema[] = [
  { id: "a", name: "Alpha", type: "text" }, { id: "f", name: "Calc", type: "formula", formula: "1" }, { id: "who", name: "Owner", type: "person" }, { id: "rel", name: "Link", type: "relation" },
  { id: "s", name: "Kind", type: "select", options: [{ id: "o1", name: "Progress", color: "blue" }, { id: "o2", name: "Two", color: "red" }] },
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

type Slots = Parameters<typeof ShellSlots.Provider>[0]["value"];
function Bench({ m, slots = {}, children }: { m: Made; slots?: Slots; children: React.ReactNode }) {
  const ctx = useDatabaseContext(m.store, m.dbID, {});
  return ctx ? <DBContext.Provider value={ctx}><ShellSlots.Provider value={slots}>{children}</ShellSlots.Provider></DBContext.Provider> : null;
}
const prop = (m: Made, id: string) => m.store.databases.get(m.dbID)!.properties.find((p) => p.id === id)!;
const cellEditor = (m: Made, id: string, slots?: Slots, onClose = vi.fn()) => {
  const Live = () => <CellEditor row={m.store.blocks.get(m.rows[0]!)!} prop={prop(m, id)} anchor={host} onClose={onClose} />;
  const draw = () => act(() => root.render(<Bench m={m} {...(slots ? { slots } : {})}><Live /></Bench>));
  draw();
  return { onClose, draw };
};
const visible = () => [...host.querySelectorAll<HTMLElement>(".dbui-vrow[data-row-id]")].map((r) => r.dataset.rowId!);

describe("Enter in Auswahlfeldern", () => {
  it("Option: leer nimmt nichts weg und schließt; der Anfang eines Namens trifft die Option", () => {
    const m = make(), row = m.rows[0]!;
    setValue(m.store, row, "s", pv("select", "o1"));
    const { onClose, draw } = cellEditor(m, "s");
    press(field()!, "Enter");
    expect(text(m, row, "s")).toBe("o1");
    expect(onClose).toHaveBeenCalledTimes(1);
    draw();
    type(field()!, "progress");
    press(field()!, "Enter");
    expect(text(m, row, "s")).toBe("o1");
    type(field()!, "tw");
    press(field()!, "Enter");
    expect(text(m, row, "s")).toBe("o2");
    expect(prop(m, "s").options).toHaveLength(2);
    draw();
    type(field()!, "gress");
    press(field()!, "Enter");
    expect(prop(m, "s").options?.map((o) => o.name)).toEqual(["Progress", "Two", "gress"]);
  });

  it("Person: der Name eines Agenten meint den Agenten", () => {
    const m = make(), row = m.rows[0]!;
    const slots = { assignees: () => [{ value: "agent:x1", name: "Scout", kind: "agent" as const }] };
    const { draw } = cellEditor(m, "who", slots);
    type(field()!, "scout");
    press(field()!, "Enter");
    expect(text(m, row, "who")).toEqual(["agent:x1"]);
    draw();
    type(field()!, "Me");
    press(field()!, "Enter");
    draw();
    type(field()!, "Ada");
    press(field()!, "Enter");
    expect(text(m, row, "who")).toEqual(["agent:x1", "me", "Ada"]);
  });

  it("Relation: Enter wartet auf die Treffer der getippten Suche", async () => {
    const m = make(["R1", "Berlin", "Rome"]), row = m.rows[0]!;
    setRelationTarget(m.store, m.dbID, "rel", m.dbID);
    const answers: Record<string, (ids: string[]) => void> = {};
    const relations: RelationSource = { candidates: (_d, q) => new Promise((done) => { answers[q] = done; }), includeTarget: async () => true };
    const { onClose } = cellEditor(m, "rel", { relations });
    await vi.waitFor(() => expect(answers[""]).toBeTruthy());
    answers[""]!([m.rows[1]!, m.rows[2]!]);
    await vi.waitFor(() => expect(document.querySelectorAll("[role=option]")).toHaveLength(2));
    type(field()!, "Rome");
    press(field()!, "Enter");
    expect(text(m, row, "rel")).toBeUndefined();
    await vi.waitFor(() => expect(answers.Rome).toBeTruthy());
    answers.Rome!([m.rows[2]!]);
    await vi.waitFor(() => expect(text(m, row, "rel")).toEqual([m.rows[2]]));
    expect(onClose).not.toHaveBeenCalled();
    press(field()!, "Enter");
    expect(onClose).toHaveBeenCalled();
    expect(text(m, row, "rel")).toEqual([m.rows[2]]);
  });
});

describe("Schließen verliert nichts", () => {
  const menu = (m: Made, id: string) => {
    const Menu = () => <PropertyMenu p={prop(m, id)} view={m.store.views.get(m.viewID)!} anchor={host} onClose={() => act(() => root.render(null))} />;
    act(() => root.render(<Bench m={m}><Menu /></Bench>));
  };
  const enter = (label: string) => {
    const go = [...document.querySelectorAll<HTMLElement>(".dbui-popover [role=menuitem]")].find((b) => b.textContent?.includes(label));
    if (go) act(() => go.click());
  };

  it("Beschreibung und Optionsname: Klick daneben speichert", () => {
    const m = make();
    for (const [id, label, value] of [["s", "Rename Two", "Second"], ["s", "Description", "What it is"]] as const) {
      menu(m, id);
      if (!document.querySelector(`[aria-label="${label}"]`)) enter("Edit property");
      const input = document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
      expect(input, document.querySelector(".dbui-popover")?.textContent ?? "").toBeTruthy();
      act(() => input.focus());
      type(input, value);
      clickAway();
    }
    expect(prop(m, "s").options?.[1]?.name).toBe("Second");
    expect(prop(m, "s").description).toBe("What it is");
  });

  it("Formel ohne „Done“ verlassen: bleibt", () => {
    const m = make();
    menu(m, "f");
    if (!document.querySelector("[aria-label=Formula]")) enter("Edit property");
    type(document.querySelector<HTMLTextAreaElement>("[aria-label=Formula]")!, "1 + 2");
    clickAway();
    expect(prop(m, "f").formula).toBe("1 + 2");
  });
});

describe("Durchsicht, mittlere Befunde", () => {
  const item = (label: string) => act(() => [...document.querySelectorAll<HTMLElement>(".dbui-popover [role=menuitem]")].find((b) => b.textContent?.includes(label))!.click());
  const menu = (m: Made, id: string) => {
    const Menu = () => <PropertyMenu p={prop(m, id)} view={m.store.views.get(m.viewID)!} anchor={host} onClose={() => act(() => root.render(null))} />;
    act(() => root.render(<Bench m={m}><Menu /></Bench>));
  };
  it("C11-13: der getippte Spaltenname gilt auch, wenn ein Eintrag das Menü schließt", () => {
    const m = make();
    for (const [label, name] of [["Sort ascending", "One"], ["Filter", "Two"], ["Duplicate property", "Three"]] as const) {
      menu(m, "a");
      type(document.querySelector<HTMLInputElement>('[aria-label="Property name"]')!, name);
      item(label);
      expect(prop(m, "a").name).toBe(name);
    }
    expect(m.store.views.get(m.viewID)!.sorts).toMatchObject([{ propertyID: "a", ascending: true }]);
    expect(m.store.databases.get(m.dbID)!.properties.some((p) => p.id !== "a" && p.name.startsWith("Three"))).toBe(true);
  });

  it("C11-11: eine ungültige Zahl bleibt beim ersten Klick daneben mit Hinweis stehen; Escape verwirft", () => {
    const m = make();
    m.store.transact("n", (tx) => { const d = structuredClone(m.store.databases.get(m.dbID)!); d.properties.push({ id: "n", name: "Count", type: "number" } as PropertySchema); tx.put({ kind: "database", data: d }); });
    const onClose = vi.fn();
    cellEditor(m, "n", undefined, onClose);
    type(field()!, "12 Stück");
    clickAway();
    expect(onClose).not.toHaveBeenCalled();
    expect(field()!.value).toBe("12 Stück");
    expect(document.querySelector(".dbui-popover")!.textContent).toContain("Enter a number");
    press(field()!, "Escape");
    expect(onClose).toHaveBeenCalled();
    expect(text(m, m.rows[0]!, "n")).toBeUndefined();
  });

  it("C11-10: ein Zeitraum läuft nie rückwärts, auch nicht mitten im Tippen", () => {
    const d = { start: 10, end: 30, includeTime: false };
    expect(withDate(d, { start: 50 })).toMatchObject({ start: 50, end: 50 });
    expect(withDate(d, { end: 5 })).toMatchObject({ start: 5, end: 5 });
    expect(withDate(d, { start: 20 })).toMatchObject({ start: 20, end: 30 });
    const m = make();
    m.store.transact("n", (tx) => { const x = structuredClone(m.store.databases.get(m.dbID)!); x.properties.push({ id: "d", name: "When", type: "date" } as PropertySchema); tx.put({ kind: "database", data: x }); });
    const at = (s: string) => fromInputValue(s)!;
    setValue(m.store, m.rows[0]!, "d", pv("date", { start: at("2026-12-03"), end: at("2026-12-20"), includeTime: false }));
    cellEditor(m, "d");
    const end = document.querySelector<HTMLInputElement>('[aria-label="When end"]')!;
    act(() => end.focus());
    type(end, "2026-12-1");
    type(end, "2026-12-15");
    expect(text(m, m.rows[0]!, "d")).toMatchObject({ start: at("2026-12-03"), end: at("2026-12-15") });
  });

  it("C10-10: angefangene Antworten eines Formulars überstehen den Wechsel, nach dem Absenden sind sie weg", () => {
    const m = make();
    let fill!: ReturnType<typeof useFormFill>;
    const Form = () => { fill = useFormFill(m.store, m.store.databases.get(m.dbID)!, m.store.views.get(m.viewID)!); return null; };
    const open = () => act(() => root.render(<Form />));
    open();
    const q = fill.questions.find((x) => x.prop.type === "title") ?? fill.questions[0]!;
    act(() => fill.set(q, "Half an answer"));
    act(() => root.render(null));
    open();
    expect(fill.answers[q.prop.id]).toBe("Half an answer");
    act(() => { fill.submit(); });
    act(() => root.render(null));
    open();
    expect(fill.answers).toEqual({});
  });
});

describe("Filter", () => {
  it("auf eine Relation speichert die Seite, nicht den getippten Titel", () => {
    const m = make(["R1", "Berlin", "Rome"]);
    setRelationTarget(m.store, m.dbID, "rel", m.dbID);
    setFilter(m.store, m.viewID, { combinator: "and", items: [{ condition: { _0: { id: "c", propertyID: "rel", op: "contains" } } }] });
    act(() => root.render(<Bench m={m}><FilterEditor view={m.store.views.get(m.viewID)!} anchor={host} onClose={() => undefined} /></Bench>));
    const value = document.querySelector<HTMLInputElement>("[aria-label=Value]")!;
    type(value, "rom");
    press(value, "Enter");
    expect(JSON.stringify(m.store.views.get(m.viewID)!.filter)).toContain(JSON.stringify({ options: { _0: [m.rows[2]] } }));
    expect(titleOf(m.store, m.rows[2]!)).toBe("Rome");
    expect(document.querySelector(".dbui-choice[aria-pressed=true]")?.textContent).toContain("Rome");
  });
});

describe("Tabelle", () => {
  it("⌘⌫ löscht die Auswahl, auch wenn die aktive Zelle daneben steht", async () => {
    const m = make(["R1", "R2", "R3", "R4"]);
    show(m);
    await vi.waitFor(() => expect(cell(m.rows[0]!, 0)).toBeTruthy());
    const checks = () => [...host.querySelectorAll<HTMLInputElement>(".dbui-vrow .dbui-row-check")];
    act(() => checks()[1]!.click());
    act(() => checks()[2]!.click());
    act(() => grid().focus());
    press(grid(), "ArrowDown");
    press(grid(), "Backspace", { metaKey: true });
    const left = m.rows.filter((r) => m.store.blocks.get(r)?.trashedAt === undefined);
    expect(left).toEqual([m.rows[0], m.rows[3]]);
  });

  it.each([["Delete", {}], ["Backspace", { ctrlKey: true }]] as const)("%s löscht mit dem Kästchen gewählte Zeilen, solange der Fokus noch auf ihm liegt", async (key, mods) => {
    const m = make(["R1", "R2", "R3", "R4"]);
    show(m);
    await vi.waitFor(() => expect(cell(m.rows[0]!, 0)).toBeTruthy());
    const check = (id: string) => host.querySelector<HTMLInputElement>(`.dbui-vrow[data-row-id="${id}"] .dbui-row-check`)!;
    const left = () => m.rows.filter((r) => m.store.blocks.get(r)?.trashedAt === undefined);
    act(() => check(m.rows[0]!).focus());
    press(check(m.rows[0]!), key, mods);
    expect(left()).toEqual(m.rows);
    for (const id of [m.rows[1]!, m.rows[2]!]) act(() => { check(id).focus(); check(id).click(); });
    press(check(m.rows[2]!), key, { ...mods, repeat: true });
    expect(left()).toEqual(m.rows);
    press(check(m.rows[2]!), key, mods);
    expect(left()).toEqual([m.rows[0], m.rows[3]]);
  });

  it("⇧-Klick wählt in der gezeigten Reihenfolge der Gruppen", async () => {
    const m = make(["R1", "R2", "R3", "R4"]);
    m.rows.forEach((r, i) => setValue(m.store, r, "s", pv("select", i % 2 ? "o2" : "o1")));
    setGroupBy(m.store, m.viewID, { propertyID: "s" });
    show(m);
    await vi.waitFor(() => expect(visible()).toHaveLength(4));
    const [first, second, third] = visible();
    expect([first, second, third]).toEqual([m.rows[0], m.rows[2], m.rows[1]]);
    const check = (id: string) => host.querySelector<HTMLInputElement>(`.dbui-vrow[data-row-id="${id}"] .dbui-row-check`)!;
    act(() => check(first!).click());
    act(() => { check(second!).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true })); });
    act(() => grid().focus());
    press(grid(), "ArrowDown");
    press(grid(), "Backspace", { metaKey: true });
    expect(m.rows.filter((r) => m.store.blocks.get(r)?.trashedAt === undefined)).toEqual([m.rows[1], m.rows[3]]);
  });
});

it("Autofill: Fehler des Modells werden gezählt, nicht verschwiegen", async () => {
  const m = make();
  let last: AutofillProgress | undefined;
  const ai = { write: async () => { throw new Error("No model"); } };
  const got = await proposeAutofill(m.store, m.store.databases.get(m.dbID)!, prop(m, "a"), ai as never, new AbortController().signal, { scope: "all" }, (s) => { last = s; });
  expect(got).toEqual([]);
  expect(last).toMatchObject({ done: 3, failed: 3, error: "No model" });
});

describe("Durchsicht vom 26.12.2026, mittlere Befunde, zweiter Teil", () => {
  const change = (m: Made, f: (v: Record<string, unknown>) => void) => m.store.transact("view", (tx) => {
    const v = structuredClone(m.store.views.get(m.viewID)!) as unknown as Record<string, unknown>;
    f(v);
    tx.put({ kind: "view", data: v as never });
  }, { undoable: false });
  const addProp = (m: Made, p: object) => m.store.transact("schema", (tx) => {
    const db = structuredClone(m.store.databases.get(m.dbID)!);
    db.properties.push(p as PropertySchema);
    tx.put({ kind: "database", data: db });
  }, { undoable: false });
  const tags = { id: "t", name: "Tags", type: "multiSelect", options: [{ id: "A", name: "Aa", color: "blue" }, { id: "B", name: "Bb", color: "red" }] };

  it("C10-9: nach Tags gruppiert kommt ↓ auch durch die zweite Gruppe, und nur ein Vorkommen ist aktiv", () => {
    const m = make();
    const [both, onlyB] = m.rows as [string, string, string];
    addProp(m, tags);
    setValue(m.store, both, "t", pv("multiSelect", ["A", "B"]));
    setValue(m.store, onlyB, "t", pv("multiSelect", ["B"]));
    setGroupBy(m.store, m.viewID, { propertyID: "t" });
    show(m);
    const active = () => [...host.querySelectorAll<HTMLElement>(".dbui-vrow[data-active]")].map((r) => `${r.dataset.groupId}:${r.dataset.rowId}`);
    act(() => grid().focus());
    const seen = [active()];
    for (let i = 0; i < 8; i++) { press(grid(), "ArrowDown"); if (String(active()) !== String(seen.at(-1))) seen.push(active()); }
    expect(seen.every((x) => x.length === 1)).toBe(true);
    const flat = seen.map((x) => x[0]);
    expect(flat).toContain(`A:${both}`);
    expect(flat).toContain(`B:${both}`);
    expect(flat).toContain(`B:${onlyB}`);
    expect(new Set(flat).size).toBe(flat.length);
  });

  it("C10-8: ein Board nach Datum bietet kein „New in …“ und nimmt keine Karte aus einer anderen Spalte an", () => {
    const m = make();
    addProp(m, { id: "d", name: "Due", type: "date" });
    change(m, (v) => { v.type = "board"; v.groupBy = { propertyID: "d" }; });
    show(m);
    expect(host.querySelector(".dbui-board-col")).toBeTruthy();
    expect(host.querySelector('[aria-label^="New in"]')).toBeNull();
    change(m, (v) => { v.groupBy = { propertyID: "s" }; });
    show(m);
    expect(host.querySelector('[aria-label="New in Progress"]')).toBeTruthy();
  });

  it("C10-11: ein Widget ohne Datenbank lässt sich entfernen; lässt sich eine Quelle nicht laden, steht es da", async () => {
    const m = make();
    change(m, (v) => { v.type = "dashboard"; v.dashboard = { rows: [{ id: "r", widgets: [{ id: "w", viewID: "gone", width: 6 }] }] }; });
    const include = vi.fn(async () => { throw new Error("offline"); });
    const slots = { databases: { list: async () => [{ id: "other", title: "Other" }], include } } as unknown as Slots;
    act(() => root.render(<DatabaseView store={m.store} databaseID={m.dbID} viewID={m.viewID} {...(slots as object)} />));
    const button = (label: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => b.textContent?.trim() === label);
    act(() => button("Remove widget")!.click());
    expect(m.store.views.get(m.viewID)!.dashboard?.rows.flatMap((r) => r.widgets) ?? []).toEqual([]);
    act(() => button("Add widget")!.click());
    await vi.waitFor(() => expect(button("Other")).toBeTruthy());
    act(() => button("Other")!.click());
    act(() => document.querySelector<HTMLElement>('[data-testid="add-widget-table"]')!.click());
    await vi.waitFor(() => expect(host.querySelector("[role=alert]")?.textContent).toContain("Couldn’t load that database"));
    expect(m.store.views.get(m.viewID)!.dashboard?.rows.flatMap((r) => r.widgets) ?? []).toEqual([]);
  });

  it("C10-7: in einer sortierten Liste sagt das Ziehen mit der Maus, warum die Zeile zurückspringt", () => {
    const m = make();
    change(m, (v) => { v.type = "list"; v.sorts = [{ propertyID: "title", ascending: true }]; });
    show(m);
    const row = (i: number) => host.querySelectorAll<HTMLElement>("[data-row-id]")[i]!;
    const fire = (el: Element, kind: string) => act(() => { el.dispatchEvent(Object.assign(new Event(kind, { bubbles: true, cancelable: true }), { dataTransfer: { setData() {}, types: [] }, clientX: 0, clientY: 0 })); });
    const from = row(0).matches("[draggable=true]") ? row(0) : row(0).querySelector("[draggable=true]")!;
    fire(from, "dragstart");
    fire(row(2), "drop");
    expect(host.textContent).toContain("Sort by hand");
  });

  it("C11-14: eine benutzte Option zu löschen fragt nach und nennt die Zahl; eine unbenutzte geht gleich", async () => {
    const m = make();
    for (const r of m.rows) setValue(m.store, r, "s", pv("select", "o1"));
    const view = m.store.views.get(m.viewID)!;
    act(() => root.render(<Bench m={m}><PropertyMenu p={prop(m, "s")} view={view} anchor={host} onClose={() => {}} /></Bench>));
    act(() => document.querySelector<HTMLElement>('[data-testid="property-edit"]')!.click());
    const del = (name: string) => act(() => document.querySelector<HTMLElement>(`[aria-label="Delete option ${name}"]`)!.click());
    del("Progress");
    const ask = document.querySelector<HTMLElement>("[role=alertdialog]")!;
    expect(ask.textContent).toContain("3 pages use it");
    // Ein Klick gleich nach dem Öffnen gehört noch zum Knopf davor: Er löscht nicht, die Frage bleibt stehen.
    act(() => [...ask.querySelectorAll("button")].find((b) => b.textContent !== "Cancel")!.click());
    expect(document.querySelector("[role=alertdialog]")).not.toBeNull();
    expect(m.rows.map((r) => text(m, r, "s"))).toEqual(["o1", "o1", "o1"]);
    await new Promise((done) => setTimeout(done, ASK_SETTLE_MS + 50));
    act(() => [...ask.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!.click());
    expect(m.rows.map((r) => text(m, r, "s"))).toEqual(["o1", "o1", "o1"]);
    del("Two");
    expect(document.querySelector("[role=alertdialog]")).toBeNull();
    expect(prop(m, "s").options?.map((o) => o.id)).toEqual(["o1"]);
  });

  it("C11-12: nach einem gescheiterten Hochladen bleibt das Fertige, und dieselbe Datei geht noch einmal", async () => {
    const m = make();
    addProp(m, { id: "fi", name: "Files", type: "files" });
    let ok = false;
    const upload = vi.fn(async (f: File) => { if (f.name === "b.txt" && !ok) throw new Error("offline"); return "asset-" + f.name; });
    cellEditor(m, "fi", { files: { upload } } as unknown as Slots);
    const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
    let value = "C:\\fakepath\\a.txt";
    Object.defineProperty(input, "value", { get: () => value, set: (v: string) => { value = v; }, configurable: true });
    const pick = (...names: string[]) => { Object.defineProperty(input, "files", { value: names.map((n) => new File(["x"], n)), configurable: true }); act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); }); };
    const names = () => ((text(m, m.rows[0]!, "fi") ?? []) as { name: string }[]).map((f) => f.name);
    pick("a.txt", "b.txt");
    expect(value).toBe("");
    await vi.waitFor(() => expect(names()).toEqual(["a.txt"]));
    ok = true;
    pick("b.txt");
    await vi.waitFor(() => expect(names()).toEqual(["a.txt", "b.txt"]));
  });

  it("C10-12: „Button“ steht nicht mehr zur Wahl, ein importierter Knopf ist ausgeschaltet", () => {
    expect(ADDABLE_PROPERTY_TYPES).not.toContain("button");
    const m = make();
    addProp(m, { id: "b", name: "Run it", type: "button" });
    change(m, (v) => { (v.properties as object[]).push({ id: "b", visible: true }); });
    show(m);
    expect([...host.querySelectorAll<HTMLButtonElement>(".dbui-btn.small")][0]!.disabled).toBe(true);
  });
});

describe("Fokus beim Öffnen", () => {
  // 27. 12. 2026 (CI, WebKit): Ein Versuch am noch unsichtbaren Feld nahm der Tabelle den Fokus und ließ ihn auf die Seite
  // fallen. Was man gleich nach Enter tippte, war weg.
  it("nimmt das Feld erst, wenn es sichtbar ist, und dann sofort", () => {
    const m = make();
    const tried: string[] = [];
    const focus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, o?: FocusOptions) {
      const pop = this.closest<HTMLElement>(".dbui-popover");
      if (pop) tried.push(pop.style.visibility || "visible");
      focus.call(this, o);
    });
    show(m);
    act(() => cell(m.rows[0]!, 1).click());
    expect(field()).not.toBeNull();
    expect(document.activeElement).toBe(field());
    expect(tried).not.toContain("hidden");
    expect(tried[0]).toBe("visible");
  });
});

describe("Issue 677: Textzelle mit Rich Text", () => {
  const rich = [{ t: "Has a " }, { t: "map", m: { b: true } }, { t: " by " }, { t: "press", m: { link: "https://example.com/p" } }, { t: " " }, { t: "Atlas", mention: { page: { _0: "Q" } } }, { t: " bad", m: { link: "javascript:alert(1)" } }];
  it("zeigt Formatierung, Link und Erwähnung und behält sie beim Bearbeiten", () => {
    const m = make();
    act(() => setValue(m.store, m.rows[0]!, "a", pv("text", rich)));
    show(m);
    const at = cell(m.rows[0]!, 1);
    expect(at.textContent).toContain("Has a map by press Atlas bad");
    expect(at.querySelector(".b")?.textContent).toBe("map");
    // Gekürzt bleibt die Zelle auch mit Link ganz lesbar.
    expect(at.querySelector("[data-tip]")?.getAttribute("data-tip")).toBe("Has a map by press Atlas bad");
    expect([...at.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://example.com/p"]);
    cellEditor(m, "a", { mentions: { href: () => "#x" } as never });
    type(field()!, field()!.value.replace("Has a", "Had a"));
    press(field()!, "Enter");
    expect(text(m, m.rows[0]!, "a")).toEqual([{ t: "Had a " }, ...rich.slice(1)]);
  });
});
