// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Zweite Durchsicht am 27. 12. 2026, Ansichten der Datenbanken: Tasten, Auswahl und Ziehen treffen, was gerade zu sehen
// ist, nie eine alte Zelle, eine verdeckte Zeile oder ein anderes Feld.
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDatabase, deleteRows, MemoryPersistence, plainText, pv, setGroupBy, setValue, startOfMonth, today, valueCase, WorkspaceStore,
  type DatabaseView as View, type PropertySchema,
} from "@based/core";
import { DatabaseView } from "./DatabaseView.js";
import { chartScale } from "./logic/chart.js";
import { conditionItem } from "./logic/filters.js";
import { newRowValues } from "./layouts/shared.js";
import { spotsBetween } from "./layouts/rowPick.js";

const opt = (id: string, name: string) => ({ id, name, color: "blue" });
const PROPS = [
  { id: "a", name: "Alpha", type: "text" }, { id: "n", name: "Number", type: "number" },
  { id: "tags", name: "Tags", type: "multiSelect", options: [opt("ta", "A"), opt("tb", "B")] },
  { id: "s", name: "Kind", type: "select", options: [opt("o1", "One"), opt("o2", "Two"), opt("o3", "Three")] },
  { id: "lane", name: "Lane", type: "select", options: [opt("l1", "Up"), opt("l2", "Down"), opt("l3", "Last")] },
  { id: "from", name: "Start", type: "date" }, { id: "due", name: "Due", type: "date" }, { id: "at", name: "Where", type: "place" },
  { id: "waits", name: "Waits for", type: "relation" },
] as PropertySchema[];

function make(type: string, titles: string[], view: Partial<View> = {}) {
  let t = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
  const made = createDatabase(store, { parent: "w", title: "Notes", sampleRows: titles.length, undoable: false });
  const db = structuredClone(store.databases.get(made.databaseID)!);
  db.properties = [...db.properties.filter((p) => p.type === "title"), ...structuredClone(PROPS)];
  db.properties.find((p) => p.id === "waits")!.relation = { databaseID: db.id };
  store.transact("schema", (tx) => tx.put({ kind: "database", data: db }), { undoable: false });
  const rows = store.children("d:" + db.id);
  rows.forEach((id, i) => store.transact("seed", (tx) => tx.update(id, (x) => { x.text = titles[i]!; delete x.values; }), { undoable: false }));
  const first = [...store.views.values()].find((v) => v.databaseID === db.id)!;
  const m = { store, dbID: db.id, viewID: first.id, rows, id: Object.fromEntries(titles.map((n, i) => [n, rows[i]!])) as Record<string, string> };
  setView(m, { type, properties: db.properties.map((p) => ({ id: p.id, visible: true })), ...view } as Partial<View>);
  return m;
}
type Made = Pick<ReturnType<typeof make>, "store" | "dbID" | "viewID" | "rows" | "id">;
const setView = (m: Pick<Made, "store" | "viewID">, v: Partial<View>) =>
  m.store.transact("view", (tx) => tx.put({ kind: "view", data: { ...structuredClone(m.store.views.get(m.viewID)!), ...v } }), { undoable: false });
const value = (m: Made, row: string, prop: string) => valueCase(m.store.blocks.get(row)?.values?.[prop])?.[1];
const titles = (m: Made) => m.store.children("d:" + m.dbID).filter((id) => m.store.blocks.get(id)?.trashedAt === undefined).map((id) => plainText(m.store.blocks.get(id)!.text));
const day = (n: number) => pv("date", { start: (n - 11323) * 86400, includeTime: false } as never);

let host: HTMLElement, root: Root, under: Element[];
let frames: Map<number, FrameRequestCallback>, frameID = 0;
/** Ein Bild weiter. */
const frame = () => act(() => { const now = [...frames.values()]; frames.clear(); for (const f of now) f(performance.now()); });
const settle = () => { for (let i = 0; i < 6; i++) frame(); };
beforeEach(() => {
  frames = new Map();
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { frames.set(++frameID, f); return frameID; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1400);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return /scroll/.test(this.className) ? 600 : 32; });
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, right: 1400, bottom: 600, width: 1400, height: 600, x: 0, y: 0, toJSON: () => ({}) });
  HTMLElement.prototype.scrollIntoView = () => undefined;
  under = [];
  document.elementsFromPoint = () => under;
  document.elementFromPoint = () => under[0] ?? null;
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
// Der verschluckte Klick nach einem Zug gilt bis zum nächsten Takt.
afterEach(async () => { await new Promise((done) => setTimeout(done, 0)); flushSync(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const act = (f: () => void) => { flushSync(f); flushSync(() => undefined); };
type Extra = Partial<Parameters<typeof DatabaseView>[0]>;
const show = (m: Made, extra: Extra = {}) => { act(() => root.render(<DatabaseView store={m.store} databaseID={m.dbID} viewID={m.viewID} {...extra} />)); settle(); };
const grid = () => host.querySelector<HTMLElement>("[role=grid]")!;
const all = (sel: string) => [...host.querySelectorAll<HTMLElement>(sel)];
const press = (el: Element | Window, key: string, mods: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods })); });
const click = (el: Element, mods: MouseEventInit = {}) => act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...mods })); });
const button = (name: string | RegExp, at: ParentNode = document) => [...at.querySelectorAll<HTMLElement>("button")].find((b) => { const n = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? n === name : name.test(n); })!;
const clipboard = (type: "paste" | "cut", data = "") => {
  const e = new Event(type, { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  const held = { text: data };
  e.clipboardData = { getData: () => held.text, setData: (_t: string, x: string) => { held.text = x; } };
  act(() => { document.dispatchEvent(e); });
  return held.text;
};
/** Zelle aktiv, der Fokus auf dem Raster. */
const activate = (row: string, col: number) => {
  act(() => grid().focus());
  for (let i = 0; i < 40 && !host.querySelector(`[data-cell="${row}:0"].active`); i++) press(grid(), "ArrowDown");
  for (let i = 0; i < col; i++) press(grid(), "ArrowRight");
  expect(host.querySelector(`[data-cell="${row}:${col}"].active`)).toBeTruthy();
};
const field = () => document.querySelector<HTMLInputElement | HTMLTextAreaElement>(".dbui-popover input, .dbui-popover textarea");
const picked = () => document.querySelector("[data-testid=selection-bar] .dbui-data")?.textContent;
const pointer = (el: EventTarget, type: string, x = 0, y = 0) => act(() => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
  Object.defineProperty(e, "pointerId", { value: 1 });
  el.dispatchEvent(e);
});
const dragging = () => { const data = new Map<string, string>(); return { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k), effectAllowed: "", dropEffect: "" }; };
const dragTo = (from: Element, to: Element, before = true) => {
  const dataTransfer = dragging();
  let shownAt = "";
  for (const [el, type] of [[from, "dragstart"], [to, "dragover"], [to, "drop"], [from, "dragend"]] as const) {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 0, clientY: before ? 1 : 599 });
    Object.defineProperty(e, "dataTransfer", { value: dataTransfer });
    act(() => { el.dispatchEvent(e); });
    if (type === "dragover") shownAt = [e.defaultPrevented ? "taken" : "", host.querySelector(".drop-before, .dbui-drop-end, [data-drop]") ? "marked" : ""].join(" ").trim();
  }
  return shownAt;
};

describe("Tabelle: bis das Feld der neuen Zeile offen ist", () => {
  const start = () => {
    const m = make("table", ["Alt", "Zwei"]);
    setValue(m.store, m.id.Alt!, "a", pv("text", "alt"));
    show(m);
    activate(m.id.Alt!, 1);
    return m;
  };
  it("⌫ nimmt das letzte Zeichen zurück und leert nicht die alte Zelle", () => {
    const m = start();
    click(button("New", host));
    press(grid(), "x");
    press(grid(), "Backspace");
    press(grid(), "Delete");
    press(grid(), "Backspace", { metaKey: true });
    expect(value(m, m.id.Alt!, "a")).toBe("alt");
    expect(titles(m)).toHaveLength(3);
    for (const k of "Neu") press(grid(), k);
    settle();
    expect(field()?.value).toBe("Neu");
  });
  it("Einfügen landet im neuen Titel, Ausschneiden trifft nichts", () => {
    const m = start();
    click(button("New", host));
    clipboard("cut");
    clipboard("paste", "Neuer\nTitel\n");
    expect(value(m, m.id.Alt!, "a")).toBe("alt");
    settle();
    expect(field()?.value).toBe("Neuer Titel");
  });
  it("ein alter Bereich gilt nicht mehr", () => {
    const m = start();
    setValue(m.store, m.id.Zwei!, "a", pv("text", "zwei"));
    act(() => undefined);
    press(grid(), "ArrowDown", { shiftKey: true });
    expect(grid().hasAttribute("data-range")).toBe(true);
    click(button("New", host));
    for (const k of "Neu") press(grid(), k);
    press(grid(), "Enter");
    expect(clipboard("cut")).toBe("Neu");
    expect([value(m, m.id.Alt!, "a"), value(m, m.id.Zwei!, "a")]).toEqual(["alt", "zwei"]);
  });
  it("tippen in eine weggerollte Zelle holt sie ins Bild", () => {
    const m = make("table", Array.from({ length: 200 }, (_, i) => "R" + i));
    show(m);
    activate(m.rows[0]!, 1);
    const scroller = host.querySelector<HTMLElement>("[data-testid=table-scroll]")!;
    const to = vi.fn((o: ScrollToOptions) => { scroller.scrollTop = o.top ?? 0; scroller.dispatchEvent(new Event("scroll")); });
    scroller.scrollTo = to as never;
    act(() => { scroller.scrollTop = 6000; scroller.dispatchEvent(new Event("scroll")); });
    settle();
    expect(host.querySelector(`[data-cell="${m.rows[0]}:1"]`)).toBeNull();
    for (const k of "abc") press(grid(), k);
    settle();
    expect(to).toHaveBeenCalled();
    expect(field()?.value).toBe("abc");
  });
});

describe("Tabelle: Auswahl", () => {
  const check = (title: string, n = 0, mods: MouseEventInit = {}) => click(all(`[aria-label="Select ${title}"]`)[n]!, mods);
  it("auch am Ende einer langen Tabelle stehen die Aktionen außerhalb der rollenden Zeilen", () => {
    const m = make("table", Array.from({ length: 1000 }, (_, i) => "Page " + i));
    show(m);
    check("all");
    const bar = host.querySelector("[data-testid=selection-bar]")!;
    expect(picked()).toBe("1000 selected");
    expect(all("[data-row-id]").length).toBeLessThan(100);
    expect(bar.closest(".dbui-scroll")).toBeNull();
    expect(bar.querySelector('[role="status"]')?.textContent).toBe("1000 selected");
    const clear = button("Clear selection", bar);
    clear.focus();
    press(clear, "Escape");
    expect(picked()).toBeUndefined();
    expect(document.activeElement).toBe(grid());
  });
  it("⇧ nimmt nur, was zwischen beiden Kästchen zu sehen ist", () => {
    const m = make("table", ["R", "X", "Y"]);
    setGroupBy(m.store, m.viewID, { propertyID: "tags" });
    setValue(m.store, m.id.R!, "tags", pv("multiSelect", ["ta", "tb"]));
    setValue(m.store, m.id.X!, "tags", pv("multiSelect", ["ta"]));
    setValue(m.store, m.id.Y!, "tags", pv("multiSelect", ["tb"]));
    show(m);
    check("R", 1);
    check("Y", 0, { shiftKey: true });
    expect(picked()).toBe("2 selected");
    click(button("Delete"));
    expect(titles(m)).toEqual(["X"]);
  });
  it("⇧ lässt eine zugeklappte Gruppe aus", () => {
    const m = make("table", ["Eins", "Zwei", "Drei"]);
    setGroupBy(m.store, m.viewID, { propertyID: "s" });
    ["o1", "o2", "o3"].forEach((o, i) => setValue(m.store, m.rows[i]!, "s", pv("select", o)));
    show(m);
    click(button(/^Collapse.*Two/, host) ?? all(".dbui-group-toggle, [aria-expanded]")[1]!);
    expect(all("[data-row-id]")).toHaveLength(2);
    check("Eins");
    check("Drei", 0, { shiftKey: true });
    expect(picked()).toBe("2 selected");
  });
  it("nach „Clear selection“ beginnt ⇧ neu", () => {
    const m = make("table", ["1", "2", "3", "4"]);
    show(m);
    check("1");
    click(button("Clear selection"));
    check("4", 0, { shiftKey: true });
    expect(picked()).toBe("1 selected");
  });
  it("gehaltenes ⌘⌫ und ⌘D wirken einmal, auch ohne aktive Zelle", () => {
    const m = make("table", ["1", "2", "3", "4"]);
    show(m);
    activate(m.id["3"]!, 0);
    check("1");
    check("2");
    for (const repeat of [false, true, true]) press(grid(), "Backspace", { metaKey: true, repeat });
    expect(titles(m)).toEqual(["3", "4"]);
    press(grid(), "Escape");
    press(grid(), "a", { metaKey: true });
    for (const repeat of [false, true]) press(grid(), "d", { metaKey: true, repeat });
    expect(titles(m)).toHaveLength(4);
  });
  it("→ und Ende bleiben in der Gruppe", () => {
    const m = make("table", ["R", "X"]);
    setGroupBy(m.store, m.viewID, { propertyID: "tags" });
    setValue(m.store, m.id.R!, "tags", pv("multiSelect", ["ta", "tb"]));
    show(m);
    act(() => grid().focus());
    press(grid(), "ArrowDown");
    press(grid(), "ArrowDown");
    const group = () => host.querySelector(".dbui-cell.active")?.closest<HTMLElement>("[data-row-id]")?.dataset.groupId;
    expect(group()).toBe("tb");
    for (const k of ["ArrowRight", "ArrowLeft", "End", "Home"]) { press(grid(), k); expect([k, group()]).toEqual([k, "tb"]); }
  });
});

describe("Liste und Board: Auswahl", () => {
  const meta = { metaKey: true }, shift = { shiftKey: true };
  const card = (m: Made, title: string, n = 0) => all(`[data-row-id="${m.id[title]}"]`)[n]!;
  it.each(["list", "board"])("%s: ⇧ beginnt bei der angeklickten Gruppe", (type) => {
    const m = make(type, ["R", "X", "Y"]);
    setGroupBy(m.store, m.viewID, { propertyID: "tags" });
    setValue(m.store, m.id.R!, "tags", pv("multiSelect", ["ta", "tb"]));
    setValue(m.store, m.id.X!, "tags", pv("multiSelect", ["ta"]));
    setValue(m.store, m.id.Y!, "tags", pv("multiSelect", ["tb"]));
    show(m);
    click(card(m, "R", 1), meta);
    click(card(m, "Y"), shift);
    expect(picked()).toBe("2 selected");
    expect(card(m, "X").hasAttribute("data-picked")).toBe(false);
  });
  it("Bahnen: von links nach rechts, zugeklappte Bahnen nicht", () => {
    const m = make("board", ["A", "B", "C", "D", "E"], { swimlanePropertyID: "lane" });
    setGroupBy(m.store, m.viewID, { propertyID: "s" });
    ([["A", "o1", "l1"], ["B", "o2", "l1"], ["C", "o1", "l2"], ["D", "o2", "l2"], ["E", "o1", "l3"]] as const).forEach(([n, s, l]) => { setValue(m.store, m.id[n]!, "s", pv("select", s)); setValue(m.store, m.id[n]!, "lane", pv("select", l)); });
    show(m);
    click(card(m, "A"), meta);
    click(card(m, "B"), shift);
    expect(picked()).toBe("2 selected");
    click(button("Collapse Down", host));
    click(card(m, "E"), shift);
    expect(picked()).toBe("3 selected");
  });
  it("Liste: gehaltenes ⌘⌫ löscht nur die Auswahl", () => {
    const m = make("list", ["1", "2", "3", "4"]);
    show(m);
    click(card(m, "1"), meta);
    click(card(m, "2"), meta);
    const name = card(m, "3").querySelector(".dbui-list-title")!;
    press(name, "Backspace", { metaKey: true });
    press(name, "Backspace", { metaKey: true, repeat: true });
    expect(titles(m)).toEqual(["3", "4"]);
  });
  it("eine Stelle, die nicht mehr da ist, nimmt nur das Ziel", () => {
    const s = (id: string, group: string | null = null) => ({ id, group });
    expect(spotsBetween([s("a"), s("b"), s("c")], s("weg"), s("c"))).toEqual(["c"]);
    // Die Zeile ist inzwischen in eine andere Gruppe gewechselt.
    expect(spotsBetween([s("a", "x"), s("b", "x"), s("c", "y")], s("a", "y"), s("b", "x"))).toEqual(["a", "b"]);
  });
});

describe("Ziehen", () => {
  const cards = (m: Made, title: string, at: ParentNode = host) => at.querySelector<HTMLElement>(`[data-row-id="${m.id[title]}"]`)!;
  it("zwischen zwei Boards mit anderer Gruppierung geht nichts", () => {
    const m = make("board", ["A", "B"]);
    setGroupBy(m.store, m.viewID, { propertyID: "s" });
    setValue(m.store, m.id.A!, "s", pv("select", "o1"));
    m.store.transact("v2", (tx) => tx.put({ kind: "view", data: { ...structuredClone(m.store.views.get(m.viewID)!), id: "v2", groupBy: { propertyID: "lane" } } as View }), { undoable: false });
    setValue(m.store, m.id.B!, "lane", pv("select", "l1"));
    act(() => root.render(<><div id="one"><DatabaseView store={m.store} databaseID={m.dbID} viewID={m.viewID} /></div><div id="two"><DatabaseView store={m.store} databaseID={m.dbID} viewID="v2" /></div></>));
    settle();
    const [one, two] = [host.querySelector("#one")!, host.querySelector("#two")!];
    expect(dragTo(cards(m, "A", one), cards(m, "B", two))).toBe("");
    expect(value(m, m.id.A!, "lane")).toBeUndefined();
    // Im eigenen Board geht es weiter.
    dragTo(cards(m, "A", one), one.querySelector('[data-group-id="o2"]')!);
    expect(value(m, m.id.A!, "s")).toBe("o2");
  });
  it("sortiertes Board: kein Strich in derselben Spalte, dafür „Sort by hand“", () => {
    const m = make("board", ["A", "C"], { sorts: [{ propertyID: "title", ascending: true }] as never });
    setGroupBy(m.store, m.viewID, { propertyID: "s" });
    for (const r of m.rows) setValue(m.store, r, "s", pv("select", "o1"));
    show(m);
    expect(dragTo(cards(m, "C"), cards(m, "A"))).toBe("taken");
    click(button("Sort by hand"));
    settle();
    expect(all(".dbui-card").map((c) => c.dataset.rowId)).toEqual([m.id.C, m.id.A]);
  });
  it("der Kopf der eigenen Gruppe ist kein Ziel", () => {
    const m = make("list", ["A", "B"]);
    setGroupBy(m.store, m.viewID, { propertyID: "s" });
    setValue(m.store, m.id.A!, "s", pv("select", "o1"));
    setValue(m.store, m.id.B!, "s", pv("select", "o2"));
    show(m);
    expect(dragTo(cards(m, "A"), host.querySelector('[data-group-head="o1"]')!)).toBe("");
    dragTo(cards(m, "A"), host.querySelector('[data-group-head="o2"]')!);
    expect(value(m, m.id.A!, "s")).toBe("o2");
  });
  const now = today();
  const timeline = (view: Partial<View> = {}) => {
    const m = make("timeline", ["A", "B"], { datePropertyID: "from", ...view } as Partial<View>);
    for (const r of m.rows) { setValue(m.store, r, "from", day(now)); setValue(m.store, r, "due", day(now)); }
    return m;
  };
  const bar = (m: Made, title: string) => host.querySelector<HTMLElement>(`.dbui-tl-bar[data-row-id="${m.id[title]}"]`)!;
  const startOf = (m: Made, prop: string) => (value(m, m.id.A!, prop) as { start: number }).start;
  it("wechselt das Feld oder wird gesperrt, verschiebt der laufende Zug nichts", () => {
    for (const change of [(m: Made) => setView(m, { datePropertyID: "due" } as Partial<View>), (m: Made) => m.store.transact("lock", (tx) => tx.put({ kind: "database", data: { ...structuredClone(m.store.databases.get(m.dbID)!), locked: true } }), { undoable: false }), undefined]) {
      const m = timeline(), before = [startOf(m, "from"), startOf(m, "due")];
      show(m);
      pointer(bar(m, "A"), "pointerdown", 700, 100);
      pointer(window, "pointermove", 760, 100);
      if (change) act(() => change(m));
      pointer(window, "pointerup", 760, 100);
      if (change) expect([startOf(m, "from"), startOf(m, "due")]).toEqual(before);
      else expect(startOf(m, "from")).toBeGreaterThan(before[0]!);
    }
  });
  it("nach einem Abbruch durch das System wirkt der nächste Klick", () => {
    const m = timeline(), open = vi.fn();
    show(m, { onOpenPage: open });
    pointer(bar(m, "A"), "pointerdown", 700, 100);
    pointer(window, "pointermove", 760, 100);
    pointer(window, "pointercancel");
    click(bar(m, "B"));
    expect(open).toHaveBeenCalledTimes(1);
    // Nach Esc öffnet das Loslassen nichts, egal wie lange die Taste noch gedrückt war.
    pointer(bar(m, "A"), "pointerdown", 700, 100);
    pointer(window, "pointermove", 760, 100);
    press(window, "Escape");
    pointer(window, "pointerup", 760, 100);
    click(bar(m, "A"));
    expect(open).toHaveBeenCalledTimes(1);
  });
  it("Abhängigkeit: verliert die gewählte Aufgabe ihr Datum, öffnet ein Klick wieder", () => {
    const m = timeline(), open = vi.fn();
    show(m, { onOpenPage: open });
    press(bar(m, "A"), "l");
    act(() => setValue(m.store, m.id.A!, "from", null));
    click(bar(m, "B"));
    expect(open).toHaveBeenCalledWith(m.id.B);
    expect(value(m, m.id.B!, "waits")).toBeUndefined();
  });
  it("Abhängigkeit: ein Balken aus einer anderen Zeitleiste ist kein Ziel", () => {
    const m = timeline();
    show(m);
    const other = document.createElement("div");
    other.innerHTML = `<div class="dbui-tl-bar" data-row-id="${m.id.B}"></div>`;
    document.body.append(other);
    const link = (to: Element) => {
      pointer(bar(m, "A").querySelector("[data-testid=bar-connect]")!, "pointerdown");
      under = [to];
      pointer(window, "pointermove", 5, 5);
      pointer(window, "pointerup", 5, 5);
    };
    link(other.firstElementChild!);
    expect(value(m, m.id.B!, "waits")).toBeUndefined();
    link(bar(m, "B"));
    expect(value(m, m.id.B!, "waits")).toEqual([m.id.A]);
    other.remove();
  });
  it("Zeitleiste ohne Balken: Esc in „No date“ geht zum Raster", () => {
    const m = make("timeline", ["A", "B"], { datePropertyID: "from" } as Partial<View>);
    show(m);
    const item = host.querySelector<HTMLElement>("[data-undated-id]")!;
    act(() => item.focus());
    press(item, "Escape");
    expect(document.activeElement).toBe(host.querySelector("[data-testid=timeline-scroll]"));
  });
});

describe("Neue Zeilen und Menüs", () => {
  it("zwei Bedingungen auf dasselbe Feld: die neue Zeile erfüllt beide", () => {
    const m = make("table", ["R"]), db = m.store.databases.get(m.dbID)!;
    const has = (...ids: string[]) => conditionItem({ id: ids.join(), propertyID: "tags", op: "contains", value: { options: { _0: ids } } });
    const tags = (...items: unknown[]) => newRowValues(db, { ...m.store.views.get(m.viewID)!, filter: { combinator: "and", items } as never }, undefined, null).tags;
    const one = tags(has("ta"));
    if (one === undefined) throw new Error("Bedingung nicht gelesen");
    expect(tags(has("ta"), has("tb"))).toEqual(pv("multiSelect", ["ta", "tb"]));
    expect(tags(has("tb"), has("ta"))).toEqual(pv("multiSelect", ["tb", "ta"]));
    expect(tags(has("tb"), has("ta", "tb"))).toEqual(pv("multiSelect", ["tb"]));
  });
  it("nach Datum gruppiert bietet das Board weder oben noch unten „New“", () => {
    const m = make("board", ["A"]);
    setGroupBy(m.store, m.viewID, { propertyID: "from" });
    setValue(m.store, m.id.A!, "from", day(today()));
    show(m);
    expect(all(".dbui-board-col").length).toBeGreaterThan(0);
    expect(all(".dbui-board-col .dbui-new-row")).toHaveLength(0);
  });
  it("eingebettete Spalte: die neue Karte steht nicht hinter „Load more“", () => {
    const m = make("board", Array.from({ length: 60 }, (_, i) => "K" + i));
    setGroupBy(m.store, m.viewID, { propertyID: "s" });
    for (const r of m.rows) setValue(m.store, r, "s", pv("select", "o1"));
    show(m, { inline: true } as Extra);
    expect(button(/^Load more/, host)).toBeTruthy();
    const known = new Set(m.rows);
    click(button("New in One", host));
    const fresh = m.store.children("d:" + m.dbID).find((id) => !known.has(id))!;
    expect(host.querySelector(`[data-row-id="${fresh}"]`)).toBeTruthy();
  });
  it("alle Vorgänger lassen sich einzeln lösen", () => {
    const m = make("list", ["Z", "A", "B", "C", "D", "E"]);
    setValue(m.store, m.id.Z!, "waits", pv("relation", "ABCDE".split("").map((n) => m.id[n]!)));
    show(m);
    click(all(`[data-row-id="${m.id.Z}"] .dbui-row-handle`)[0]!);
    click(document.querySelector("[data-testid=row-waits]")!);
    const items = [...document.querySelectorAll<HTMLElement>("[data-testid=row-unblock]")];
    expect(items).toHaveLength(5);
    click(items[4]!);
    expect(value(m, m.id.Z!, "waits")).toEqual("ABCD".split("").map((n) => m.id[n]));
  });
  it("Galerie: der Titel öffnet sein Feld an der geklickten Karte", () => {
    const m = make("gallery", ["R"]);
    setGroupBy(m.store, m.viewID, { propertyID: "tags" });
    setValue(m.store, m.id.R!, "tags", pv("multiSelect", ["ta", "tb"]));
    show(m);
    const cards = all(".dbui-card.gallery");
    expect(cards).toHaveLength(2);
    vi.stubGlobal("innerWidth", 4000);
    cards.forEach((c, i) => { c.getBoundingClientRect = () => new DOMRect(100 + 400 * i, 0, 300, 40); });
    act(() => { cards[1]!.querySelector(".dbui-card-open")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    settle();
    expect(field()).toBeTruthy();
    expect(document.querySelector<HTMLElement>(".dbui-popover")!.style.left).toBe("500px");
  });
  it("Dashboard: ohne Liste der Quellen steht, warum, und „Try again“", async () => {
    const m = make("dashboard", ["R"]);
    let fail = true;
    const databases = { list: vi.fn(async () => { if (fail) throw new Error("offline"); return [{ id: "x", title: "Andere" }]; }), include: async () => true };
    act(() => root.render(<DatabaseView store={m.store} databaseID={m.dbID} viewID={m.viewID} databases={databases as never} />));
    click(button("Add widget", host));
    await vi.waitFor(() => { act(() => undefined); expect(document.querySelector(".dbui-popover [role=alert]")).toBeTruthy(); });
    fail = false;
    click(document.querySelector("[data-testid=widget-sources-retry]")!);
    await vi.waitFor(() => { act(() => undefined); expect(document.querySelectorAll("[data-testid=widget-source]")).toHaveLength(2); });
    expect(document.querySelector(".dbui-popover [role=alert]")).toBeNull();
  });
});

describe("Kalender, Karte, Diagramm", () => {
  it("Kalender: Monat und Woche bleiben beim Wechsel im selben Zeitraum", () => {
    const m = make("calendar", ["A"], { datePropertyID: "from" } as Partial<View>);
    setValue(m.store, m.id.A!, "from", day(today()));
    show(m);
    const title = () => host.querySelector("[data-testid=calendar-title]")!.textContent!;
    const mode = (name: string) => { click(button(name, host)); settle(); };
    mode("Week");
    const first = () => Number(host.querySelector<HTMLElement>("[data-day]")!.dataset.day);
    const start = first();
    for (let i = 0; i < 9; i++) click(button("Next week", host));
    mode("Month");
    const month = startOfMonth(start + 63 + 3);
    expect(title()).toBe(new Date(month * 86400e3).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }));
    mode("Week");
    expect(first()).toBe(start + 63);
  });
  const mapped = () => {
    const m = make("map", ["1", "2", "3"], { mapPropertyID: "at" } as Partial<View>);
    return m;
  };
  const placeText = JSON.stringify({ name: "Wien", lat: 48.2, lon: 16.37 });
  const place = (m: Made) => { for (const r of m.rows) setValue(m.store, r, "at", pv("place", placeText)); };
  it("Karte: der Zähler stimmt, wenn eine Seite davor wegfällt, und Esc schließt vom Knopf aus", async () => {
    const m = mapped();
    place(m);
    show(m);
    await vi.waitFor(() => expect(host.querySelector("[data-testid=map-cluster]")).toBeTruthy());
    const card = () => host.querySelector<HTMLElement>("[data-testid=map-card]");
    const count = () => card()?.querySelector(".dbui-data")?.textContent;
    for (let i = 0; i < 12 && !card(); i++) { click(host.querySelector("[data-testid=map-cluster]")!); settle(); }
    expect(count()).toBe("1 / 3");
    click(button("Next page here", host));
    click(button("Next page here", host));
    act(() => deleteRows(m.store, [m.rows[0]!]));
    expect(count()).toBe("2 / 2");
    click(button("Previous page here", host));
    expect(count()).toBe("1 / 2");
    const next = button("Next page here", host);
    act(() => next.focus());
    press(next, "Escape");
    expect(card()).toBeNull();
    expect(host.querySelector(".dbui-map-canvas")!.contains(document.activeElement)).toBe(true);
  });
  it("Karte: eine Place-Property, die erst später dazukommt, bringt die Karte", async () => {
    const m = mapped(), db = () => structuredClone(m.store.databases.get(m.dbID)!);
    place(m);
    const without = db();
    without.properties = without.properties.filter((p) => p.type !== "place");
    const full = db();
    m.store.transact("ohne", (tx) => tx.put({ kind: "database", data: without }), { undoable: false });
    show(m);
    expect(host.querySelector(".dbui-map-canvas")).toBeNull();
    act(() => m.store.transact("mit", (tx) => tx.put({ kind: "database", data: full }), { undoable: false }));
    // Messen und Einpassen sind zwei Durchgänge nach dem Zeichnen; auf vollen Rechnern reicht ein Takt dafür nicht.
    await vi.waitFor(() => expect(host.querySelector("[data-testid=map-basemap]")).toBeTruthy());
  });
  it("Diagramm: negative Werte liegen unter null", () => {
    const pts = (...v: number[]) => v.map((x, i) => ({ key: String(i), label: String(i), value: x, color: null }));
    const s = chartScale(pts(-5, 0, 5));
    expect([s.at(-5), s.at(0), s.at(5), s.zero]).toEqual([0, 0.5, 1, 0.5]);
    expect(chartScale(pts(-4, -2)).zero).toBe(1);
    expect([chartScale(pts(0, 4)).zero, chartScale(pts(0.5)).at(0.5), chartScale(pts(0, 4)).below]).toEqual([0, 0.5, false]);
    const m = make("chart", ["A", "B", "C"], { chart: { kind: "bar", xPropertyID: "s", yPropertyID: "n", aggregate: "sum", dateBucket: "month", showLegend: true, showValues: true, sortByValue: false } } as never);
    [["o1", -5], ["o2", 0], ["o3", 5]].forEach(([o, n], i) => { setValue(m.store, m.rows[i]!, "s", pv("select", o)); setValue(m.store, m.rows[i]!, "n", pv("number", n)); });
    show(m);
    const rects = all("[data-testid=chart-bar]").map((g) => { const r = g.querySelector("rect")!; return { label: g.getAttribute("aria-label")!, y: Number(r.getAttribute("y")), h: Number(r.getAttribute("height")) }; });
    const by = (n: string) => rects.find((r) => r.label.startsWith(n))!;
    expect(by("One").h).toBeGreaterThan(10);
    expect(by("One").y).toBeCloseTo(by("Three").y + by("Three").h);
    // Esc schließt die Liste auch von der Marke aus, auf der man Enter drückte.
    const mark = all("[data-testid=chart-bar]")[0]!;
    act(() => mark.focus());
    press(mark, "Enter");
    expect(host.querySelector("[data-testid=chart-rows]")).toBeTruthy();
    press(mark, "Escape");
    expect(host.querySelector("[data-testid=chart-rows]")).toBeNull();
  });
  it("Diagramm: Close gibt den Fokus an die geöffnete Marke zurück, auch wenn zwei gleich heißen", () => {
    const m = make("chart", ["A", "B"], { chart: { kind: "bar", xPropertyID: "s", aggregate: "count", dateBucket: "month", showLegend: true, showValues: true, sortByValue: false } } as never);
    m.store.transact("same name", (tx) => tx.put({ kind: "database", data: { ...m.store.databases.get(m.dbID)!, properties: m.store.databases.get(m.dbID)!.properties.map((p) => (p.id === "s" ? { ...p, options: [opt("o1", "One"), opt("o2", "One")] } : p)) } }), { undoable: false });
    ["o1", "o2"].forEach((o, i) => setValue(m.store, m.rows[i]!, "s", pv("select", o)));
    show(m);
    const marks = () => all("[data-testid=chart-bar]");
    expect(marks().map((el) => el.getAttribute("aria-label"))).toEqual(["One: 1. Show rows", "One: 1. Show rows"]);
    act(() => marks()[1]!.focus());
    press(marks()[1]!, "Enter");
    click(button("Close", host));
    settle();
    expect(document.activeElement).toBe(marks()[1]);
  });
});

describe("Datenbankansichten bedienen", () => {
  const change = (field: HTMLInputElement, text: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  it.each(["board", "calendar"])("%s nennt eine erfolglose Suche, lässt sie löschen und behält die Ansicht", (type) => {
    const m = make(type, ["London"], { datePropertyID: "from" } as Partial<View>);
    setGroupBy(m.store, m.viewID, { propertyID: "s" });
    show(m);
    const before = host.querySelector(type === "board" ? ".dbui-board" : "[data-testid=calendar-title]");
    expect(before).toBeTruthy();
    click(button("Search", host));
    const query = host.querySelector<HTMLInputElement>(".dbui-search")!;
    change(query, "Brighton");
    expect(all('[role="status"]').some(el => el.textContent === "No pages match “Brighton”.")).toBe(true);
    click(button("Clear search", host));
    expect(document.activeElement).toBe(query);
    expect(query.value).toBe("");
    expect(host.contains(before)).toBe(true);
    expect(host.textContent).not.toContain("Brighton");
  });
  it("Kalender nennt und fokussiert auch in der Liste ohne Datum die Aktion zum Öffnen", () => {
    const m = make("calendar", ["London", "Berlin"], { datePropertyID: "from" } as Partial<View>);
    const open = vi.fn();
    show(m, { onOpenPage: open });
    click(button(/^No date/, host));
    settle();
    const item = document.querySelector<HTMLElement>(".dbui-cal-poplist [role=listitem]")!;
    const action = item.querySelector("button");
    expect(action?.textContent).toContain("London");
    expect(item.getAttribute("aria-setsize")).toBe("2");
    expect(document.activeElement).toBe(action);
    click(action!);
    expect(open).toHaveBeenCalledWith(m.id.London);
  });
  it("Liste erlaubt das Ändern und Rückgängigmachen eines Kästchens, außer bei Leserechten", () => {
    const m = make("list", ["Alpha"]);
    const done = { id: "flag", name: "Reviewed", type: "checkbox" } as PropertySchema;
    const db = structuredClone(m.store.databases.get(m.dbID)!);
    db.properties.push(done);
    m.store.transact("field", tx => tx.put({ kind: "database", data: db }), { undoable: false });
    setView(m, { properties: [{ id: "flag", visible: true }] });
    const check = () => host.querySelector<HTMLButtonElement>(".dbui-list-row [role=checkbox]")!;
    show(m);
    expect(check().disabled).toBe(false);
    expect(check().getAttribute("aria-label")).toBe("Reviewed · Alpha");
    click(check());
    expect(value(m, m.id.Alpha!, "flag")).toBe(true);
    show(m, { readOnly: true });
    expect(check().disabled).toBe(true);
    expect(check().getAttribute("aria-checked")).toBe("true");
    act(() => m.store.undo());
    expect(check().getAttribute("aria-checked")).toBe("false");
  });
  it("Enter auf einer verknüpften Seite gehört dem Link und nicht dem Editor der Relation", () => {
    const m = make("list", ["Origin", "Target"]);
    setValue(m.store, m.id.Origin!, "waits", pv("relation", [m.id.Target!]));
    const open = vi.fn();
    show(m, { onOpenPage: open });
    const link = host.querySelector<HTMLElement>(".dbui-relation")!;
    const key = new KeyboardEvent("keydown", { key: "Enter", cancelable: true, bubbles: true });
    act(() => { link.focus(); link.dispatchEvent(key); });
    expect(key.defaultPrevented).toBe(false);
    click(link);
    expect(open).toHaveBeenCalledWith(m.id.Target);
    expect(document.querySelector(".dbui-popover")).toBeNull();
  });
  it("Ein breites Textfeld bleibt beim Verkleinern des Fensters erreichbar", () => {
    const m = make("table", ["London"]);
    vi.stubGlobal("innerWidth", 1728);
    show(m);
    activate(m.id.London!, 0);
    press(grid(), "Enter");
    settle();
    const editor = document.querySelector<HTMLElement>(".dbui-cell-editor")!;
    expect(parseFloat(editor.style.minWidth)).toBe(1400);
    vi.stubGlobal("innerWidth", 375);
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(parseFloat(editor.style.minWidth) + parseFloat(editor.style.left)).toBeLessThan(375);
    expect(editor.contains(document.activeElement)).toBe(true);
  });
  it.each(["Filter", "Sort"])("%s übernimmt keine unbestätigte Texteingabe und springt bei null Treffern nicht zur nächsten Aktion", (label) => {
    const m = make("table", []);
    show(m);
    click(button(label, host));
    const query = document.querySelector<HTMLInputElement>('[aria-label="Search properties"]')!;
    change(query, "Alpha");
    press(query, "Enter", { isComposing: true });
    expect(document.activeElement === query).toBe(true);
    change(query, "zzz");
    press(query, "ArrowDown");
    expect(document.activeElement === query).toBe(true);
    expect(document.querySelector(".dbui-menu-scroll [role=status]")?.textContent).toBe("No property found");
    change(query, "Alpha");
    press(query, "Enter");
    expect(document.querySelector(".dbui-filter-row")).toBeTruthy();
    click(button(label === "Sort" ? "Add sort" : "Add filter rule"));
    click(button("Number", document.querySelector(".dbui-menu-scroll")!));
    const target = () => document.querySelector<HTMLSelectElement>(label === "Sort" ? '[aria-label="Sort property"]' : '[aria-label="Property"]')!;
    const remove = button("Remove " + label.toLowerCase());
    remove.focus();
    click(remove);
    expect(target().value).toBe("n");
    expect(document.activeElement === target()).toBe(true);
  });
});
