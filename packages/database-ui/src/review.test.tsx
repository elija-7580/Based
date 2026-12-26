// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Durchsicht des Codes am 26. 12. 2026, Datenbanken: je schwerem Fehler ein Test.
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDatabase, MemoryPersistence, pv, setFilter, setGroupBy, setRelationTarget, setValue, titleOf, valueCase, WorkspaceStore, type PropertySchema,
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
const clickAway = () => act(() => { document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });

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
