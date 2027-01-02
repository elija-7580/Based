// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Das @-Menü setzt die Erwähnung dort ein, wo „@…“ steht, im Text und in Tabellenzellen: auch wenn die Antwort der
// Suche spät kommt, sich die Zeilen darüber ändern oder die Seite inzwischen gesperrt ist.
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
  it.each([["nach", false], ["vor", true]] as const)("ein zweites Menü rückt mit der ersten Erwähnung mit (Enter %s seiner Antwort)", async (_, early) => {
    const m = make(where, ["tom", "friday"]);
    typeIn(m.field, " @tom");
    press(m.field, "Enter");
    typeIn(m.field, " and @fri");
    await m.release("tom");
    expect(m.text()).toBe("See @Tomorrow and @fri");
    typeIn(m.field, "day");
    if (!early) await m.release("friday");
    expect(menu()).toBeTruthy();
    press(m.field, "Enter");
    if (early) await m.release("friday");
    expect(m.mentions()).toEqual(["@Tomorrow", expect.stringMatching(/^@Fri/)]);
    expect(m.text()).toMatch(/^See @Tomorrow and @Friday · Fri, \w+ \d+, \d+ $/);
  });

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

it("@ in Zelle: kommt darüber eine Zeile dazu, bleibt das Menü offen und die Wahl in ihrer Zelle", async () => {
  for (const early of [false, true]) {
    const m = make("Zelle", ["tom"]);
    typeIn(m.field, " @tom");
    if (!early) await m.release("tom");
    act(() => m.store.transact("remote", (tx) => tx.put({ kind: "block", data: { id: "r0", type: "tableRow", parent: "b:" + m.table, sk: "0", props: { cells: ["first", ""] }, createdAt: 1, updatedAt: 1 } as never }), { undoable: false }));
    act(() => { document.dispatchEvent(new Event("selectionchange")); });
    expect(document.activeElement).toBe(cellAt("2:1"));
    expect(menu() !== null).toBe(!early);
    press(cellAt("2:1"), "Enter");
    if (early) await m.release("tom");
    const rows = cmd.tableModel(m.store, m.table)!.rows.map((r) => r.cells.map((c) => plainText(c)).join("|"));
    expect(rows).toEqual(["first|", "|", "|See @Tomorrow "]);
    expect(m.mentions()).toEqual(["@Tomorrow"]);
    act(() => root.render(null));
  }
});

it("@ in Zelle: ⇧Tab geht zur vorigen Zelle, statt den Treffer zu übernehmen", async () => {
  for (const answered of [true, false]) {
    const m = make("Zelle", ["tom"]);
    typeIn(m.field, " @tom");
    if (answered) await m.release("tom");
    press(m.field, "Tab", { shiftKey: true });
    expect(document.activeElement).toBe(cellAt("1:0"));
    expect(menu()).toBeNull();
    if (!answered) await m.release("tom");
    expect(m.text()).toBe("See @tom");
    expect(m.mentions()).toEqual([]);
    act(() => root.render(null));
  }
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
  const place = () => document.activeElement!.getAttribute("data-cell") ?? "below";

  it.each([["Enter", "below"], ["Tab", "2:0"]])("in Zelle: %s geht danach weiter wie ohne Menü", async (key, to) => {
    const plain = make("Zelle");
    press(plain.field, key);
    expect(place()).toBe(to);
    act(() => root.render(null));
    const m = make("Zelle", ["remind qqq"]);
    typeIn(m.field, " @remind qqq");
    press(m.field, key);
    expect(place()).toBe("1:1");
    await m.release("remind qqq");
    expect(place()).toBe(to);
    expect(m.text()).toBe("See @remind qqq");
  });

  it("in Zelle: ⇧Enter bricht danach die Zeile um", async () => {
    const m = make("Zelle", ["remind qqq"]);
    typeIn(m.field, " @remind qqq");
    press(m.field, "Enter", { shiftKey: true });
    await m.release("remind qqq");
    expect(m.text()).toBe("See @remind qqq\n");
  });

  it("im Text: Enter beginnt danach die nächste Zeile, ⇧Enter bricht um, Tab bleibt im Feld", async () => {
    for (const [key, shiftKey, text, blocks] of [["Enter", false, "See @remind qqq", 4], ["Enter", true, "See @remind qqq\n", 3], ["Tab", false, "See @remind qqq", 3]] as const) {
      const m = make("Text", ["remind qqq"]);
      typeIn(m.field, " @remind qqq");
      press(m.field, key, { shiftKey });
      await m.release("remind qqq");
      expect(m.text()).toBe(text);
      expect(m.store.children("b:" + m.page)).toHaveLength(blocks);
      expect(m.store.blocks.get("text")!.parent).toBe("b:" + m.page);
      act(() => root.render(null));
    }
  });

  it("im Text: wer weiterschreibt, woanders steht oder nicht mehr schreiben darf, bekommt keine neue Zeile", async () => {
    for (const meanwhile of [(m: ReturnType<typeof make>) => typeIn(m.field, " x"), () => atEnd(cellAt("0:0")), (m: ReturnType<typeof make>) => m.show({ editable: false })]) {
      const m = make("Text", ["remind qqq"]);
      typeIn(m.field, " @remind qqq");
      press(m.field, "Enter");
      meanwhile(m);
      await m.release("remind qqq");
      expect(m.store.children("b:" + m.page)).toHaveLength(3);
      act(() => root.render(null));
    }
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
});
