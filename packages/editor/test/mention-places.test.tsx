// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Das @-Menü setzt die Erwähnung nur dort ein, wo „@…“ steht, im Text und in Tabellenzellen: auch wenn die Antwort der
// Suche spät kommt, sich die Tabelle inzwischen ändert oder die Seite gesperrt ist. Im Zweifel bleibt der Wortlaut.
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blockCommands as cmd, createPage, MemoryPersistence, plainText, WorkspaceStore } from "@based/core";
import { BlockEditor } from "../src/blocks/BlockEditor.js";
import type { PageEditorProps } from "../src/ui/props.js";

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const none = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) });
  Range.prototype.getBoundingClientRect = none as never;
  Range.prototype.getClientRects = (() => []) as never;
  HTMLElement.prototype.scrollIntoView = () => undefined;
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
});
afterEach(() => { flushSync(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const act = (f: () => void) => { flushSync(f); flushSync(() => undefined); };
const later = () => new Promise((r) => setTimeout(r, 30)).then(() => act(() => undefined));
const press = (el: Element, key: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  act(() => { el.dispatchEvent(e); });
  return e;
};
const typeIn = (el: HTMLElement, s: string) => { for (const data of s) act(() => { el.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data, bubbles: true, cancelable: true })); }); };
const atEnd = (el: HTMLElement) => act(() => {
  el.focus();
  document.getSelection()!.selectAllChildren(el);
  document.getSelection()!.collapseToEnd();
  document.dispatchEvent(new Event("selectionchange"));
});
const menu = () => document.querySelector("[data-testid=mention-menu]");
const cellAt = (at: string) => host.querySelector<HTMLElement>(`[data-cell='${at}']`)!;

/** Seite mit einem Textblock und einer Tabelle; in beiden steht „See“. Antworten auf `held` warten auf `release`. */
function make(where: "Text" | "Zelle", held: readonly string[] = []) {
  let t = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
  const page = createPage(store, { title: "Notes" });
  for (const id of store.children("b:" + page)) store.transact("clear", (tx) => tx.remove(`block:${id}`), { undoable: false });
  for (const [id, sk] of [["above", "Zz"], ["text", "a0"], ["grid", "a1"]] as const) store.transact("seed", (tx) => tx.put({ kind: "block", data: { id, type: "text", parent: "b:" + page, sk, text: id === "text" ? "See" : "", createdAt: 1, updatedAt: 1 } }), { undoable: false });
  const table = (cmd.insertTable(store, "grid", true) as { blockId: string }).blockId;
  cmd.setTableCell(store, table, 1, 1, "See");
  const gates = new Map(held.map((q) => { let open = () => {}; const wait = new Promise<void>((r) => { open = r; }); return [q, { open, wait }]; }));
  const pages = { search: async (q: string) => { await gates.get(q)?.wait; return []; }, get: () => undefined, subscribe: () => () => undefined } as never;
  const show = (extra: Partial<PageEditorProps> = {}) => act(() => root.render(<BlockEditor store={store} pageID={page} pages={pages} {...extra} />));
  const runs = () => where === "Text" ? cmd.runsOf(store.blocks.get("text")!.text) : cmd.tableModel(store, table)!.rows.flatMap((r) => r.cells.flatMap((c) => cmd.runsOf(c)));
  show();
  const field = where === "Text" ? host.querySelector<HTMLElement>('[data-editable-id="text"]')! : cellAt("1:1");
  atEnd(field);
  return {
    store, page, table, field, show,
    text: () => runs().map((r) => r.t).join(""),
    mentions: () => runs().filter((r) => r.mention).map((r) => r.t),
    release: async (q: string) => { gates.get(q)!.open(); await later(); },
  };
}

for (const where of ["Text", "Zelle"] as const) describe(`@ in ${where}`, () => {
  it("Enter aus dem Kandidatenfenster von WebKit (keyCode 229) wählt keinen Treffer", async () => {
    const m = make(where);
    typeIn(m.field, " @tom");
    await later();
    expect(press(m.field, "Enter", { keyCode: 229 }).defaultPrevented).toBe(false);
    expect(menu()).toBeTruthy();
    expect(m.mentions()).toEqual([]);
    press(m.field, "Enter");
    expect(m.mentions()).toEqual(["@Tomorrow"]);
  });

  it("wird die Seite während der Suche gesperrt, bleibt der Wortlaut", async () => {
    const m = make(where, ["tom"]);
    typeIn(m.field, " @tom");
    press(m.field, "Enter");
    m.show({ editable: false });
    await m.release("tom");
    expect(m.text()).toBe("See @tom");
    expect(m.mentions()).toEqual([]);
  });
});

it("/ im Text: Enter aus dem Kandidatenfenster von WebKit wählt keinen Befehl", () => {
  const m = make("Text");
  typeIn(m.field, " /divider");
  expect(press(m.field, "Enter", { keyCode: 229 }).defaultPrevented).toBe(false);
  expect(m.text()).toBe("See /divider");
});

it.each([["offenes Menü", false], ["frühes Enter", true]] as const)("@ in Zelle: kommt darüber eine Zeile dazu, bleibt der Wortlaut in seiner Zelle (%s)", async (_, early) => {
  const m = make("Zelle", ["tom"]);
  typeIn(m.field, " @tom");
  if (early) press(m.field, "Enter"); else await m.release("tom");
  act(() => m.store.transact("remote", (tx) => tx.put({ kind: "block", data: { id: "r0", type: "tableRow", parent: "b:" + m.table, sk: "0", props: { cells: ["first", ""] }, createdAt: 1, updatedAt: 1 } as never }), { undoable: false }));
  act(() => { document.dispatchEvent(new Event("selectionchange")); });
  expect(menu()).toBeNull();
  if (early) await m.release("tom"); else press(cellAt("2:1"), "Enter");
  expect(cmd.tableModel(m.store, m.table)!.rows.slice(0, 3).map((r) => r.cells.map((c) => plainText(c)).join("|"))).toEqual(["first|", "|", "|See @tom"]);
  expect(m.mentions()).toEqual([]);
});

it("@ in Zelle: das Menü geht zu, sobald die Hand in einer anderen Zelle steht", async () => {
  const m = make("Zelle");
  typeIn(m.field, " @tom");
  await later();
  expect(menu()).toBeTruthy();
  atEnd(cellAt("0:0"));
  expect(menu()).toBeNull();
  press(cellAt("0:0"), "Enter");
  expect(m.text()).toBe("See @tom");
});

// Die Eingabehilfe braucht Tab (Kandidat) und Escape (verwerfen) selbst: Der Block rückt nicht ein und wird nicht gewählt.
describe.each([["@tom"], ["[[Plan"], ["/divider"]])("Eingabehilfe bei offenem Menü „%s“", (typed) => {
  it.each([["Tab", { isComposing: true }], ["Escape", { isComposing: true }], ["Tab", { keyCode: 229 }], ["Escape", { keyCode: 229 }]] as const)("%s %o bleibt bei ihr", async (key, init) => {
    const m = make("Text");
    typeIn(m.field, " " + typed);
    await later();
    expect(press(m.field, key, init).defaultPrevented).toBe(false);
    expect(m.store.blocks.get("text")!.parent).toBe("b:" + m.page);
    expect(document.activeElement).toBe(m.field);
    expect(host.querySelector("[data-selected]")).toBeNull();
    expect(m.text()).toBe("See " + typed);
  });
});

describe("frühes Enter oder Tab, und die Suche findet nichts", () => {
  /** Die Zelle unter der Schreibmarke; „below“ ist nur der Block direkt unter der Tabelle. */
  const place = (m: ReturnType<typeof make>) => {
    const el = document.activeElement!, id = el.getAttribute("data-editable-id");
    const page = m.store.children("b:" + m.page);
    return el.getAttribute("data-cell") ?? (id && page.indexOf(id) === page.indexOf(m.table) + 1 ? "below" : `woanders: ${id ?? el.tagName}`);
  };

  it.each([["Enter", "below"], ["Tab", "2:0"]])("in Zelle: %s geht danach weiter wie ohne Menü", async (key, to) => {
    const plain = make("Zelle");
    press(plain.field, key);
    expect(place(plain)).toBe(to);
    act(() => root.render(null));
    const m = make("Zelle", ["remind qqq"]);
    typeIn(m.field, " @remind qqq");
    press(m.field, key);
    expect(place(m)).toBe("1:1");
    await m.release("remind qqq");
    expect(place(m)).toBe(to);
    expect(m.text()).toBe("See @remind qqq");
  });

  it.each([["Enter"], ["Tab"]])("in Zelle: %s holt niemanden zurück, der schon weiterschreibt oder woanders steht", async (key) => {
    const wrote = make("Zelle", ["remind qqq"]);
    typeIn(wrote.field, " @remind qqq");
    press(wrote.field, key);
    typeIn(wrote.field, " x");
    await wrote.release("remind qqq");
    expect(document.activeElement).toBe(wrote.field);
    act(() => root.render(null));
    const left = make("Zelle", ["remind qqq"]);
    typeIn(left.field, " @remind qqq");
    press(left.field, key);
    atEnd(cellAt("0:0"));
    await left.release("remind qqq");
    expect(document.activeElement).toBe(cellAt("0:0"));
  });

  // Alles, was die Hand seitdem getan hat, lässt die aufgeschobene Taste verfallen; die Schreibmarke gilt, wie sie im DOM steht.
  const elsewhere: readonly (readonly [string, (m: ReturnType<typeof make>) => void])[] = [
    ["Fensterwechsel", () => { act(() => { window.dispatchEvent(new Event("blur")); }); act(() => { window.dispatchEvent(new Event("focus")); }); }],
    ["Eingabehilfe", (m) => act(() => { m.field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); })],
    ["Klick an dieselbe Stelle", (m) => act(() => { m.field.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); })],
    ["Schreibmarke versetzt, ohne selectionchange", (m) => document.getSelection()!.collapse(m.field.firstChild, 1)],
  ];
  it.each(elsewhere.flatMap(([name, meanwhile]) => (["Enter", "Tab"] as const).flatMap((key) => ["remind qqq", "tom"].map((query) => [name, key, query, meanwhile] as const))))("in Zelle: %s, dann verfällt %s (@%s)", async (_, key, query, meanwhile) => {
    const m = make("Zelle", [query]);
    typeIn(m.field, " @" + query);
    press(m.field, key);
    meanwhile(m);
    await m.release(query);
    expect(place(m)).toBe("1:1");
    expect(m.text()).toBe("See @" + query);
    expect(m.mentions()).toEqual([]);
  });

  it("in Zelle: ist die Tabelle inzwischen weg, bleibt der Wortlaut", async () => {
    const m = make("Zelle", ["tom"]);
    typeIn(m.field, " @tom");
    press(m.field, "Enter");
    act(() => root.render(null));
    await m.release("tom");
    expect(m.text()).toBe("See @tom");
  });

  it("in Zelle: nach der Antwort hört am Fenster nichts mehr mit", async () => {
    const m = make("Zelle", ["remind qqq"]);
    typeIn(m.field, " @remind qqq");
    const on = vi.spyOn(window, "addEventListener"), off = vi.spyOn(window, "removeEventListener");
    press(m.field, "Enter");
    const added = on.mock.calls.filter(([type]) => ["keydown", "pointerdown", "mousedown", "beforeinput", "compositionstart", "blur"].includes(type));
    expect(added).toHaveLength(6);
    await m.release("remind qqq");
    for (const call of added) expect(off.mock.calls).toContainEqual(call);
  });
});

// Spalten haben keine Kennung, und eine Erwähnung ist ein Stück mit Wortlaut: „@To“ darf nie in einem fremden „@Tomorrow“ landen.
describe("@ trifft nur das eigene Getippte", () => {
  const date: cmd.Run = { t: "@Tomorrow", m: {}, mention: { date: { _0: { start: 1000 } } } };
  const link: cmd.Run = { t: "@Tom’s page", m: {}, mention: { page: { _0: "p1" } } };
  const line = (m: ReturnType<typeof make>) => cmd.tableModel(m.store, m.table)!.rows[1]!.cells;
  /** Zeile 1: links wird „@To“ getippt, rechts steht `beside`. */
  const beside = (run: cmd.Run) => {
    const m = make("Zelle", ["To"]), left = cellAt("1:0");
    act(() => { cmd.setTableCellRuns(m.store, m.table, 1, 1, [run]); });
    atEnd(left);
    typeIn(left, "@To");
    return { ...m, left };
  };
  const changes: readonly (readonly [string, (m: ReturnType<typeof make>) => void, number])[] = [
    ["gelöscht", (m) => cmd.deleteTableColumns(m.store, m.table, 0), 0],
    ["verschoben", (m) => cmd.moveTableColumns(m.store, m.table, 0, 1, 2), 0],
    ["davor eingefügt", (m) => cmd.insertTableColumns(m.store, m.table, 0), 2],
    ["davor eingefügt und eine gelöscht", (m) => { cmd.insertTableColumns(m.store, m.table, 2); cmd.deleteTableColumns(m.store, m.table, 0); }, 0],
  ];

  for (const [kind, run] of [["Datum", date], ["Seitenlink", link]] as const) for (const [change, apply, col] of changes) {
    it.each([["Enter"], ["Tab"]])(`in Zelle: Spalte ${change}, %s kam früh: ${kind} daneben bleibt`, async (key) => {
      const m = beside(run);
      press(m.left, key);
      act(() => apply(m));
      await m.release("To");
      expect(cmd.runsOf(line(m)[col])).toEqual([run]);
      expect(m.mentions()).toEqual([run.t]);
    });

    it.each([["Klick"], ["Enter"], ["Tab"]])(`in Zelle: Spalte ${change}, Menü offen, dann %s: ${kind} daneben bleibt`, async (how) => {
      const m = beside(run);
      await m.release("To");
      const hit = menu()!.querySelector("[role=option]")!;
      act(() => apply(m));
      if (how === "Klick") for (const type of ["mousedown", "click"]) act(() => { hit.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true })); });
      else press(document.activeElement!, how);
      expect(cmd.runsOf(line(m)[col])).toEqual([run]);
      expect(m.mentions()).toEqual([run.t]);
    });
  }

  it("in Zelle: auch gleicher Wortlaut in der Nachbarspalte bekommt die Erwähnung nicht", async () => {
    const m = beside({ t: "@To do", m: {} });
    press(m.left, "Enter");
    act(() => { cmd.deleteTableColumns(m.store, m.table, 0); });
    await m.release("To");
    expect(line(m).map((c) => plainText(c))).toEqual(["@To do"]);
  });

  it("in Zelle: steht daneben derselbe Text, kommt die Erwähnung trotzdem an ihre Stelle", async () => {
    const m = beside({ t: "@To", m: {} });
    press(m.left, "Enter");
    await m.release("To");
    expect(line(m).map((c) => plainText(c))).toEqual(["@Today ", "@To"]);
  });

  it("in Zelle: „@To“ ist weg, und dahinter steht eine Erwähnung: sie bleibt", async () => {
    for (const run of [date, link]) {
      const m = make("Zelle", ["To"]), field = cellAt("1:1");
      act(() => { cmd.setTableCellRuns(m.store, m.table, 1, 1, [run]); });
      act(() => { field.focus(); document.getSelection()!.collapse(field, 0); document.dispatchEvent(new Event("selectionchange")); });
      typeIn(field, "@To");
      expect(m.text()).toBe("@To" + run.t);
      press(field, "Enter");
      act(() => { cmd.setTableCellRuns(m.store, m.table, 1, 1, [run]); });
      await m.release("To");
      expect(m.text()).toBe(run.t);
      expect(m.mentions()).toEqual([run.t]);
      act(() => root.render(null));
    }
  });
});
