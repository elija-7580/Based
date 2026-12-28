// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Zweite Durchsicht am 28. 12. 2026, Zellen, Menüs und Formulare: Was hier offen steht, überschreibt nichts, was inzwischen
// woanders geändert wurde, und eine späte Antwort trifft nie die nächste Frage.
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addView, createDatabase, deleteView, MemoryPersistence, QueryEngine, plainText, pv, renameView, setFilter, setGroupBy, setPropertyAutofill, setRelationTarget, setValue, updateProperty, valueCase, WorkspaceStore,
  type FilterGroup, type PropertySchema,
} from "@based/core";
import { DBContext, ShellSlots, useDatabaseContext } from "./context.js";
import { CellEditor } from "./cells/CellEditor.js";
import { CellView } from "./cells/CellView.js";
import { DatabaseView } from "./DatabaseView.js";
import { applyAutofill, autoFillCell, proposeAutofill } from "./logic/autofill.js";
import { planPaste } from "./logic/cellRange.js";
import { cardCover } from "./logic/cover.js";
import { boardLanes } from "./logic/lanes.js";
import { fromInputValue, toInputValue } from "./logic/values.js";
import { AutofillDialog } from "./menus/AutofillDialog.js";
import { FilterEditor } from "./menus/FilterEditor.js";
import { PropertyMenu } from "./menus/PropertyMenu.js";
import { RowProperties } from "./RowProperties.js";
import { useFormFill } from "./useFormFill.js";

const PROPS: PropertySchema[] = [
  { id: "a", name: "Alpha", type: "text" }, { id: "f", name: "Calc", type: "formula", formula: "1" }, { id: "who", name: "Owner", type: "person" }, { id: "rel", name: "Link", type: "relation" },
  { id: "n", name: "Number", type: "number" }, { id: "c", name: "Done", type: "checkbox" }, { id: "due", name: "Due", type: "date" }, { id: "at", name: "Where", type: "place" }, { id: "docs", name: "Docs", type: "files" },
  { id: "tags", name: "Tags", type: "multiSelect", options: [{ id: "ta", name: "A", color: "blue" }, { id: "tb", name: "B", color: "red" }] },
  { id: "s", name: "Kind", type: "select", options: [{ id: "o1", name: "Progress", color: "blue" }, { id: "o2", name: "Two", color: "red" }] },
] as PropertySchema[];

function make(titles = ["R1", "R2", "R3"]) {
  let t = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
  const made = createDatabase(store, { parent: "w", title: "Notes", sampleRows: titles.length, undoable: false });
  const db = structuredClone(store.databases.get(made.databaseID)!);
  db.properties = [...db.properties.filter((p) => p.type === "title"), ...structuredClone(PROPS)];
  store.transact("schema", (tx) => tx.put({ kind: "database", data: db }), { undoable: false });
  const rows = [...store.children("d:" + db.id)];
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

/** Eine Änderung von einem anderen Gerät: nicht im eigenen Undo. */
const remote = (m: Made, f: () => void) => act(() => { f(); void m; });
const put = (m: Made, id: string, value: unknown, row = m.rows[0]!) => remote(m, () => setValue(m.store, row, id, value as never));
const schema = (m: Made, id: string, f: (p: PropertySchema) => void) => act(() => { updateProperty(m.store, m.dbID, id, f); });
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(name));
const click = (el: Element | undefined | null) => act(() => { for (const kind of ["mousedown", "mouseup", "click"]) el!.dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true })); });
const labelled = (name: string) => document.querySelector<HTMLInputElement>(`[aria-label="${name}"]`)!;
const change = (el: HTMLSelectElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); });
const tick = async () => { await new Promise((done) => setTimeout(done, 0)); act(() => undefined); };
const alert = () => [...document.querySelectorAll(".dbui-popover [role=alert]")].map((x) => x.textContent).join(" ");
/** Antworten in der Hand des Tests. */
function later<T>() {
  const calls: { args: unknown[]; ok: (v: T) => Promise<void>; fail: () => Promise<void> }[] = [];
  const ask = (...args: unknown[]) => new Promise<T>((ok, no) => calls.push({ args, ok: async (v) => { ok(v); await tick(); }, fail: async () => { no(new Error("offline")); await tick(); } }));
  return { calls, ask };
}
const signal = () => new AbortController().signal;
const rename = (m: Made, row: string, title: string) => act(() => m.store.transact("t", (tx) => tx.update(row, (x) => { x.text = title; })));

describe("Zellen", () => {
  it("Text: anderswo geändert, während getippt wurde: erst die Wahl, dann das Schreiben", () => {
    const m = make(), row = m.rows[0]!;
    setValue(m.store, row, "a", pv("text", "Price 10"));
    const { onClose } = cellEditor(m, "a");
    type(field()!, "Price 11");
    put(m, "a", pv("text", "Price 12"));
    press(field()!, "Enter");
    expect(text(m, row, "a")).toBe("Price 12");
    expect(field()!.value).toBe("Price 11");
    expect(alert()).toContain("Price 12");
    click(button("Use the other one"));
    expect(text(m, row, "a")).toBe("Price 12");
    expect(onClose).toHaveBeenCalled();
  });

  it("Zahl: ein neues Format währenddessen macht aus 25 nicht 0.25", () => {
    const m = make(), row = m.rows[0]!;
    const { draw } = cellEditor(m, "n");
    type(field()!, "25");
    schema(m, "n", (p) => { p.numberFormat = "percent"; });
    draw();
    press(field()!, "Enter");
    expect(text(m, row, "n")).toBe(25);
  });

  it("Eingabehilfe: Enter und Escape beim Zusammensetzen schließen nichts und legen keine Option an", () => {
    const m = make();
    const a = cellEditor(m, "a");
    type(field()!, "にほん");
    press(field()!, "Enter", { isComposing: true });
    press(field()!, "Escape", { isComposing: true });
    expect(a.onClose).not.toHaveBeenCalled();
    expect(text(m, m.rows[0]!, "a")).toBeUndefined();
    act(() => root.render(<Bench m={m}><PropertyMenu p={prop(m, "s")} view={m.store.views.get(m.viewID)!} anchor={host} onClose={() => undefined} /></Bench>));
    click(document.querySelector("[data-testid=property-edit]"));
    type(labelled("Add an option"), "新");
    press(labelled("Add an option"), "Enter", { isComposing: true });
    expect(prop(m, "s").options).toHaveLength(2);
  });

  it("Relation: alte Treffer sind bei einer neuen Suche nicht mehr zu wählen, ein Fehler steht da", async () => {
    const m = make(["Row", "Anna", "Bob"]);
    setRelationTarget(m.store, m.dbID, "rel", m.dbID);
    const { calls, ask } = later<string[]>();
    cellEditor(m, "rel", { relations: { candidates: ask as never, includeTarget: async () => true } });
    await tick();
    type(field()!, "Anna");
    await tick();
    await calls.at(-1)!.ok([m.rows[1]!]);
    expect(button("Anna")).toBeTruthy();
    type(field()!, "Bob");
    expect(button("Anna")).toBeUndefined();
    await tick();
    await calls.at(-1)!.fail();
    expect(button("Anna")).toBeUndefined();
    expect(alert()).toContain("Couldn’t search");
  });

  it("Relation: ein wartendes Enter gilt nur, solange nichts anderes geschieht", async () => {
    for (const again of [false, true]) {
      const m = make(["Row", "Bo", "Box"]);
      setRelationTarget(m.store, m.dbID, "rel", m.dbID);
      const { calls, ask } = later<string[]>();
      act(() => root.render(null));
      cellEditor(m, "rel", { relations: { candidates: ask as never, includeTarget: async () => true } });
      await tick();
      type(field()!, "Bo");
      await tick();
      press(field()!, "Enter");
      if (again) { type(field()!, "Box"); await tick(); type(field()!, "Bo"); await tick(); }
      await calls.at(-1)!.ok([m.rows[1]!]);
      expect(text(m, m.rows[0]!, "rel")).toEqual(again ? undefined : [m.rows[1]]);
    }
  });

  it("Zeitraum: ein anderswo geändertes Ende bleibt, wenn hier nur der Beginn wandert", async () => {
    const m = make(), row = m.rows[0]!, day = (d: number) => fromInputValue(`2026-12-${String(d).padStart(2, "0")}`)!;
    const range = (a: number, b: number) => pv("date", { start: day(a), end: day(b), includeTime: false });
    setValue(m.store, row, "due", range(1, 10));
    const { draw } = cellEditor(m, "due");
    const start = labelled("Due start");
    type(start, "2026-12-02");
    draw();
    expect(text(m, row, "due")).toMatchObject({ start: day(2), end: day(10) });
    put(m, "due", range(2, 20));
    draw();
    type(labelled("Due start"), "2026-12-03");
    const now = text(m, row, "due") as { start: number; end: number };
    expect([toInputValue(now.start, false), toInputValue(now.end, false)]).toEqual(["2026-12-03", "2026-12-20"]);
  });

  it("Zeitraum mit Uhrzeit: der Kalender setzt die Seite, deren Uhrzeit den Fokus hat", () => {
    const m = make(), row = m.rows[0]!, at = (s: string) => fromInputValue(s)!;
    setValue(m.store, row, "due", pv("date", { start: at("2026-12-01T09:00"), end: at("2026-12-10T10:00"), includeTime: true }));
    cellEditor(m, "due");
    act(() => labelled("Due start").focus());
    act(() => labelled("Due end time").focus());
    const eighth = document.querySelector("[data-nf-act$='2026-12-08']");
    click(eighth);
    expect(text(m, row, "due")).toMatchObject({ start: at("2026-12-01T09:00"), end: at("2026-12-08T10:00") });
  });

  it("Ort: hier die Breite, dort die Länge geändert, beides bleibt", () => {
    const m = make(), row = m.rows[0]!, place = (lat: number, lon: number) => pv("place", JSON.stringify({ lat, lon, name: "Vienna" }));
    setValue(m.store, row, "at", place(48, 16));
    const { draw } = cellEditor(m, "at");
    type(labelled("Latitude"), "49");
    put(m, "at", place(48, 17));
    draw();
    press(labelled("Latitude"), "Enter");
    expect(JSON.parse(String(text(m, row, "at")))).toMatchObject({ lat: 49, lon: 17, name: "Vienna" });
  });

  it("Person: wer schon dasteht, kommt nicht als freier Name dazu", () => {
    const m = make(), row = m.rows[0]!;
    setValue(m.store, row, "who", pv("person", ["agent:x1", "Anna"]));
    cellEditor(m, "who", { assignees: () => [{ value: "agent:x1", name: "Main agent", kind: "agent" }] });
    for (const name of ["main AGENT", "anna"]) {
      type(field()!, name);
      expect(button("Add “")).toBeUndefined();
      press(field()!, "Enter");
    }
    expect(text(m, row, "who")).toEqual(["agent:x1", "Anna"]);
  });

  it("Dateien: scheitert das Hochladen nach dem Schließen oder das Öffnen, sagt es ein Hinweis", async () => {
    const m = make(), failed = vi.fn(), up = later<string>(), open = later<string>();
    const files = { upload: up.ask as never, open: open.ask as never, failed };
    cellEditor(m, "docs", { files });
    const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { value: [new File(["x"], "plan.pdf")] });
    act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    act(() => root.render(null));
    await tick();
    await up.calls[0]!.fail();
    expect(failed).toHaveBeenLastCalledWith(expect.stringContaining("plan.pdf"));
    setValue(m.store, m.rows[0]!, "docs", pv("files", [{ name: "old.pdf", asset: { id: "x", name: "old.pdf" } }]));
    act(() => root.render(<Bench m={m} slots={{ files }}><CellView row={m.store.blocks.get(m.rows[0]!)!} prop={prop(m, "docs")} /></Bench>));
    click(button("old.pdf"));
    await open.calls[0]!.fail();
    expect(failed).toHaveBeenLastCalledWith(expect.stringContaining("old.pdf"));
  });
});

describe("Zeilendetails", () => {
  const row = (name: string) => [...host.querySelectorAll<HTMLElement>(".dbui-rowprop")].find((x) => x.querySelector(".dbui-rowprop-name")?.textContent === name)!.querySelector<HTMLElement>(".dbui-rowprop-value")!;

  it("eine Zahl, die keine ist, bleibt beim Klick auf das nächste Feld offen; der zweite Klick verwirft", () => {
    const m = make();
    act(() => root.render(<Bench m={m}><RowProperties rowID={m.rows[0]!} /></Bench>));
    click(row("Number"));
    type(field()!, "12 pieces");
    click(row("Alpha"));
    expect(field()!.value).toBe("12 pieces");
    expect(document.querySelector(".dbui-popover")!.textContent).toContain("Enter a number");
    click(row("Alpha"));
    expect(field()?.value ?? "").toBe("");
  });

  it("eine automatisch zugeordnete Seite steht da, nicht „Empty“", () => {
    const m = make(["Same", "Other"]);
    const people = createDatabase(m.store, { parent: "w", title: "People", sampleRows: 1, undoable: false });
    const target = m.store.children("d:" + people.databaseID)[0]!;
    rename(m, target, "Same");
    const titleID = (id: string) => m.store.databases.get(id)!.properties.find((p) => p.type === "title")!.id;
    schema(m, "rel", (p) => { p.relation = { databaseID: people.databaseID, rowMatch: { v: 1, sourceID: titleID(m.dbID), targetID: titleID(people.databaseID), mode: "exact" } } as never; });
    act(() => root.render(<Bench m={m}><RowProperties rowID={m.rows[0]!} /></Bench>));
    const engine = new QueryEngine(m.store), v = engine.value(m.store.blocks.get(m.rows[0]!)!, prop(m, "rel"), m.store.databases.get(m.dbID)!);
    expect(v.t === "list" && v.v.length).toBe(1);
    expect(row("Link").textContent).toContain("Same");
  });
});

describe("Menüs", () => {
  const menu = (m: Made, id: string, slots?: Parameters<typeof ShellSlots.Provider>[0]["value"]) => {
    const Live = () => <PropertyMenu p={prop(m, id)} view={m.store.views.get(m.viewID)!} anchor={host} onClose={() => root.render(null)} />;
    act(() => root.render(<Bench m={m} {...(slots ? { slots } : {})}><Live /></Bench>));
    click(document.querySelector("[data-testid=property-edit]"));
  };

  it("Formel: ohne eigene Eingabe geschlossen, bleibt die von woanders", async () => {
    const m = make();
    menu(m, "f");
    await tick();
    schema(m, "f", (p) => { p.formula = "2+2"; });
    expect((labelled("Formula") as unknown as HTMLTextAreaElement).value).toBe("2+2");
    press(field()!, "Escape");
    await tick();
    expect(prop(m, "f").formula).toBe("2+2");
  });

  it("Verknüpfte Datenbank: die letzte Wahl gilt; eine, die nicht lädt, sagt es", async () => {
    const m = make(), near = createDatabase(m.store, { parent: "w", title: "Near", undoable: false }).databaseID, far = createDatabase(m.store, { parent: "w", title: "Far", undoable: false }).databaseID;
    const { calls, ask } = later<boolean>(), has = m.store.databases.has.bind(m.store.databases);
    m.store.databases.has = (id) => id !== far && has(id);
    menu(m, "rel", { databases: { list: async () => [{ id: far, title: "Far" }], include: async () => true }, relations: { candidates: async () => [], includeTarget: ask as never } });
    await tick();
    const select = () => labelled("Related database") as unknown as HTMLSelectElement;
    change(select(), far);
    change(select(), near);
    await calls[0]!.ok(true);
    expect(prop(m, "rel").relation?.databaseID).toBe(near);
    change(select(), far);
    await calls[1]!.fail();
    expect(prop(m, "rel").relation?.databaseID).toBe(near);
    expect(alert()).toContain("Couldn’t load");
  });

  it("Name der Ansicht: unberührt geschlossen, kommt der alte nicht zurück", () => {
    const m = make();
    show(m);
    click(labelled("View settings"));
    remote(m, () => renameView(m.store, m.viewID, "Week"));
    expect(labelled("View name").value).toBe("Week");
    clickAway();
    expect(m.store.views.get(m.viewID)!.name).toBe("Week");
  });

  it("nur ansehen: keine Einstellungen, kein Filter, keine Sperre; gesperrt lässt sich weiter entsperren", () => {
    const m = make();
    setFilter(m.store, m.viewID, { combinator: "and", items: [{ condition: { _0: { id: "c", propertyID: "a", op: "isEmpty" } } }] });
    show(m, { readOnly: true });
    expect(document.querySelector("[aria-label='View settings'], [aria-label=Filter]")).toBeNull();
    expect(document.querySelector<HTMLButtonElement>("[data-testid=filter-chip]")!.disabled).toBe(true);
    click(document.querySelector(".dbui-th-btn"));
    expect(button("Sort ascending")).toBeUndefined();
    clickAway();
    show(m, { readOnly: false });
    click(labelled("View settings"));
    expect(button("Lock database")).toBeTruthy();
  });

  it("Personen-Gruppe: ausgeblendet steht sie weiter in den Einstellungen und lässt sich zurückholen", () => {
    const m = make();
    setValue(m.store, m.rows[0]!, "who", pv("person", ["Anna"]));
    setGroupBy(m.store, m.viewID, { propertyID: "who" });
    show(m);
    const group = () => document.querySelector<HTMLElement>(".dbui-group-tool");
    click(group());
    click(labelled("Hide group Anna"));
    expect(m.store.views.get(m.viewID)!.groupBy?.hiddenGroups).toHaveLength(1);
    click(labelled("Show group Anna"));
    expect(m.store.views.get(m.viewID)!.groupBy?.hiddenGroups).toEqual([]);
  });

  it("⌥L holt den Fokus in die offene Suche zurück", () => {
    const m = make();
    show(m);
    Element.prototype.getClientRects = () => [{}] as never;
    const root_ = host.querySelector<HTMLElement>(".dbui-root")!;
    press(root_, "l", { altKey: true, code: "KeyL" });
    type(labelled("Search this view"), "R");
    act(() => host.querySelector<HTMLElement>("[role=tab], .dbui-tab")?.focus());
    act(() => labelled("Search this view").blur());
    press(root_, "l", { altKey: true, code: "KeyL" });
    expect(document.activeElement).toBe(labelled("Search this view"));
    expect(labelled("Search this view").value).toBe("R");
  });
});

describe("Filter", () => {
  const rule = (id: string, propertyID: string, value?: unknown, op = "contains") => ({ condition: { _0: { id, propertyID, op, ...(value ? { value } : {}) } } });
  const filter = (m: Made) => m.store.views.get(m.viewID)?.filter as FilterGroup | undefined;
  const editor = (m: Made, slots?: Parameters<typeof ShellSlots.Provider>[0]["value"]) => act(() => root.render(<Bench m={m} {...(slots ? { slots } : {})}><FilterEditor view={m.store.views.get(m.viewID)!} anchor={host} onClose={() => undefined} /></Bench>));

  it("eine Regel aus einem anderen Fenster bleibt, wenn hier eine andere geändert wird", () => {
    const m = make();
    setFilter(m.store, m.viewID, { combinator: "and", items: [rule("one", "a")] } as FilterGroup);
    editor(m);
    remote(m, () => setFilter(m.store, m.viewID, { combinator: "and", items: [rule("one", "a"), rule("two", "s")] } as FilterGroup));
    type(labelled("Value"), "x");
    expect(JSON.stringify(filter(m))).toContain('"two"');
    expect(JSON.stringify(filter(m))).toContain('"x"');
  });

  it("verschwindet die Ansicht, bekommt die nächste nicht deren Regeln", () => {
    const m = make(), b = addView(m.store, m.store.databases.get(m.dbID)!.blockID, "list")!;
    setFilter(m.store, m.viewID, { combinator: "and", items: [rule("one", "a", { text: { _0: "R" } })] } as FilterGroup);
    setFilter(m.store, b, { combinator: "and", items: [rule("two", "a")] } as FilterGroup);
    show(m);
    click(labelled("Filter"));
    act(() => deleteView(m.store, m.viewID));
    const value = labelled("Value");
    if (value) type(value, "x");
    expect(JSON.stringify(m.store.views.get(b)!.filter)).not.toContain('"one"');
    expect(JSON.stringify(m.store.views.get(b)!.filter)).toContain('"two"');
  });

  it("Zahl: was keine ist, wird gesagt; danach gilt 2,5 als 2.5", () => {
    const m = make();
    setFilter(m.store, m.viewID, { combinator: "and", items: [rule("one", "n", { number: { _0: 12 } }, "equals")] } as FilterGroup);
    editor(m);
    type(labelled("Value"), "€");
    expect(alert()).toContain("Enter a number");
    expect(JSON.stringify(filter(m))).toContain("12");
    type(labelled("Value"), "2,5");
    expect(alert()).toBe("");
    expect(JSON.stringify(filter(m))).toContain("2.5");
  });

  it("Person: Enter nimmt den ersten freien Treffer, nicht den schon gewählten", () => {
    const m = make();
    setValue(m.store, m.rows[0]!, "who", pv("person", ["Anna"]));
    setValue(m.store, m.rows[1]!, "who", pv("person", ["Annika"]));
    setFilter(m.store, m.viewID, { combinator: "and", items: [rule("one", "who", { options: { _0: ["Anna"] } })] } as FilterGroup);
    editor(m);
    type(labelled("Value"), "Ann");
    press(labelled("Value"), "Enter");
    expect(JSON.stringify(filter(m))).toContain('["Anna","Annika"]');
  });

  it("Relation: Treffer der vorigen Suche sind weg, sobald eine andere läuft", async () => {
    const m = make(["Row", "Anna", "Bob"]);
    setRelationTarget(m.store, m.dbID, "rel", m.dbID);
    setFilter(m.store, m.viewID, { combinator: "and", items: [rule("one", "rel")] } as FilterGroup);
    const { calls, ask } = later<string[]>();
    editor(m, { relations: { candidates: ask as never, includeTarget: async () => true } });
    await tick();
    await calls.at(-1)!.ok([m.rows[1]!]);
    expect(button("Anna")).toBeTruthy();
    type(labelled("Value"), "Bob");
    expect(button("Anna")).toBeUndefined();
    await tick();
    await calls.at(-1)!.fail();
    expect(button("Anna")).toBeUndefined();
    expect(alert()).toContain("Couldn’t search");
  });
});

describe("Ausfüllen mit AI", () => {
  const work = { available: () => true, write: async () => "Progress" };
  const during = (f: () => void, answer = "Progress") => { let n = 0; return { available: () => true, write: async () => { if (!n++) f(); return answer; } }; };
  const auto = (m: Made, on = true) => { act(() => setPropertyAutofill(m.store, m.dbID, "s", { auto: on })); return prop(m, "s"); };

  it("eine währenddessen angelegte und gewählte Option bleibt", async () => {
    const m = make(), row = m.rows[0]!, p = auto(m);
    const ai = during(() => { schema(m, "s", (x) => { x.options!.push({ id: "o9", name: "Brand new", color: "gray" }); }); setValue(m.store, row, "s", pv("select", "o9")); });
    expect(await autoFillCell(m.store, p, row, ai, signal())).toBe(false);
    expect(text(m, row, "s")).toBe("o9");
  });

  it("neuer Titel währenddessen: Die Antwort zum alten gilt nicht, auch nicht aus der Vorschau", async () => {
    const m = make(["Berlin"]), row = m.rows[0]!;
    expect(await autoFillCell(m.store, auto(m), row, during(() => rename(m, row, "Vienna")), signal())).toBe("changed");
    expect(text(m, row, "s")).toBeUndefined();
    const prompts: string[] = [];
    let n = 0;
    const ai = { available: () => true, write: async (_: string, prompt: string) => { prompts.push(prompt); if (!n++) rename(m, row, "Rome"); return "Two"; } };
    const got = await proposeAutofill(m.store, m.store.databases.get(m.dbID)!, prop(m, "s"), ai, signal(), { scope: "all" });
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("Rome");
    expect(got).toHaveLength(1);
    rename(m, row, "Paris");
    expect(applyAutofill(m.store, prop(m, "s"), got)).toBe(0);
  });

  it("Spalte währenddessen abgeschaltet: nichts wird mehr geschrieben", async () => {
    const m = make(), row = m.rows[0]!, p = auto(m);
    expect(await autoFillCell(m.store, p, row, during(() => { auto(m, false); }), signal())).toBe(false);
    expect(text(m, row, "s")).toBeUndefined();
    expect(await autoFillCell(m.store, auto(m), row, work, signal())).toBe(true);
  });

  it("weggegangen und zurück: Es wird neu gefragt, auch wenn die erste Antwort nie kommt", async () => {
    const m = make(["Idea"]);
    auto(m);
    act(() => m.store.transact("fresh", (tx) => tx.update(m.rows[0]!, (x) => { x.createdAt = m.store.now() + 1; })));
    const { calls, ask } = later<string>(), ai = { available: () => true, write: ask as never };
    const open = () => act(() => root.render(<DatabaseView store={m.store} databaseID={m.dbID} viewID={m.viewID} ai={ai} />));
    open();
    await vi.waitFor(() => expect(calls).toHaveLength(1), 4000);
    act(() => root.render(null));
    await tick();
    open();
    await vi.waitFor(() => expect(calls).toHaveLength(2), 4000);
    await calls[0]!.ok("Two");
    expect(text(m, m.rows[0]!, "s")).toBeUndefined();
  }, 10_000);

  const dialog = (m: Made, ai: { available: () => boolean; write: () => Promise<string> }, onClose = vi.fn()) => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
    act(() => root.render(<Bench m={m}><AutofillDialog store={m.store} db={m.store.databases.get(m.dbID)!} p={prop(m, "s")} ai={ai} onClose={onClose} /></Bench>));
    return onClose;
  };

  it("fragt nur für die bestätigten Zeilen und sagt, was nicht übernommen wurde", async () => {
    const m = make(["R1", "R2"]), write = vi.fn(async () => "Progress");
    const onClose = dialog(m, { available: () => true, write });
    act(() => { m.store.transact("new", (tx) => { const r = structuredClone(m.store.blocks.get(m.rows[0]!)!); tx.put({ kind: "block", data: { ...r, id: "late", sk: r.sk + "z" } }); }); });
    click(button("Suggest for 2 rows"));
    await vi.waitFor(() => { act(() => undefined); expect(document.querySelector("[data-testid=autofill-review]")).toBeTruthy(); });
    expect(write).toHaveBeenCalledTimes(2);
    expect(button("Discard suggestions")).toBeTruthy();
    put(m, "s", pv("select", "o2"));
    click(button("Apply 2"));
    expect(document.querySelector("[data-testid=autofill-applied]")!.textContent).toContain("1 of 2 applied");
    expect(onClose).not.toHaveBeenCalled();
    expect([text(m, m.rows[0]!, "s"), text(m, m.rows[1]!, "s")]).toEqual(["o2", "o1"]);
  });
});

describe("Formular, Einfügen, Karten", () => {
  it("Formular: Ein Text ist kein Haken, eine Liste kein Text", () => {
    const m = make();
    let fill!: ReturnType<typeof useFormFill>;
    const Form = () => { fill = useFormFill(m.store, m.store.databases.get(m.dbID)!, m.store.views.get(m.viewID)!); return null; };
    const open = () => { act(() => root.render(null)); act(() => root.render(<Form />)); };
    const ask = (id: string) => fill.questions.find((q) => q.prop.id === id)!;
    const before = m.store.children("d:" + m.dbID).length;
    open();
    act(() => { fill.set(ask("title") ?? fill.questions.find((q) => q.prop.type === "title")!, "Reply"); fill.set(ask("a"), "Nein"); fill.set(ask("tags"), ["ta"]); });
    schema(m, "a", (p) => { p.type = "checkbox"; });
    schema(m, "tags", (p) => { p.type = "text"; });
    open();
    expect([fill.answers.a, fill.answers.tags]).toEqual([undefined, undefined]);
    let ok = true;
    act(() => { ok = fill.submit(); });
    expect(ok).toBe(false);
    expect(Object.keys(fill.errors).sort()).toEqual(["a", "tags"]);
    act(() => { fill.set(ask("a"), true); fill.set(ask("tags"), "fine"); });
    act(() => { ok = fill.submit(); });
    expect(ok).toBe(true);
    const rows = m.store.children("d:" + m.dbID);
    expect(rows).toHaveLength(before + 1);
    expect(plainText(m.store.blocks.get(rows.at(-1)!)!.text)).toBe("Reply");
  });

  it("Einfügen in Haken: Ja, WAHR, Nein; alles andere ändert nichts und wird gemeldet", () => {
    const m = make(["1", "2", "3", "4"]), skipped = vi.fn();
    const got = planPaste([["Ja"], ["WAHR"], ["Nein"], ["?"]], { r0: 0, r1: 3, c0: 0, c1: 0 }, m.rows, [prop(m, "c")], skipped);
    expect(got.map((x) => valueCase(x.value!)?.[1])).toEqual([true, true, false]);
    expect(skipped).toHaveBeenCalledTimes(1);
  });

  it("Karte: Ein hochgeladenes Bild ist die Vorschau, eine andere Datei nicht", () => {
    const m = make(), row = m.rows[0]!, view = { ...m.store.views.get(m.viewID)!, cardCover: { property: { _0: "docs" } } } as never;
    const cover = (files: unknown[]) => { setValue(m.store, row, "docs", pv("files", files as never)); return cardCover(m.store, m.store.databases.get(m.dbID)!, view, m.store.blocks.get(row)!); };
    const photo = { name: "a.jpg", asset: { id: "p", name: "a.jpg", mime: "image/jpeg" } }, pdf = { name: "a.pdf", asset: { id: "d", name: "a.pdf" } }, link = { name: "b", url: "https://x.test/b.png" };
    expect(cover([pdf, photo, link])).toEqual({ asset: "p" });
    expect(cover([pdf, link])).toEqual({ image: "https://x.test/b.png" });
  });

  it("Bahnen nach Tags: Eine Karte mit zweien steht in beiden", () => {
    const m = make(["Both"]);
    setValue(m.store, m.rows[0]!, "tags", pv("multiSelect", ["ta", "tb"]));
    setGroupBy(m.store, m.viewID, { propertyID: "s" });
    const engine = new QueryEngine(m.store), view = m.store.views.get(m.viewID)!;
    const lanes = boardLanes(engine, view, undefined, prop(m, "tags"), engine.run(view, "").groups!);
    expect(lanes.map((l) => l.group.id)).toEqual(["ta", "tb"]);
    expect(lanes.map((l) => l.columns.flatMap((c) => c.rows).length)).toEqual([1, 1]);
  });
});
