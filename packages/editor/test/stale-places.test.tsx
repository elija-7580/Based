// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Prüfung 26.12.2026: Der Editor löscht oder ersetzt nur, was gemeint war – auch wenn sich die Seite ändert, während
// ein Menü offen ist oder eine Antwort noch aussteht.
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { blockCommands as cmd, createDatabase, createPage, MemoryPersistence, plainText, WorkspaceStore } from "@based/core";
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

/** Seite mit einem Textblock je Eintrag. */
function make(texts: string[]) {
  let t = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
  const page = createPage(store, { title: "Notes" });
  for (const id of store.children("b:" + page)) store.transact("clear", (tx) => tx.remove(`block:${id}`), { undoable: false });
  const ids = texts.map((text, i) => {
    const id = "t" + i;
    store.transact("seed", (tx) => tx.put({ kind: "block", data: { id, type: "text", parent: "b:" + page, sk: "a" + i, text, createdAt: 1, updatedAt: 1 } }), { undoable: false });
    return id;
  });
  return { store, page, ids };
}
type Made = ReturnType<typeof make>;
const show = (m: Made, extra: Partial<PageEditorProps> = {}) => act(() => root.render(<BlockEditor store={m.store} pageID={m.page} {...extra} />));
const text = (m: Made, id: string) => plainText(m.store.blocks.get(id)?.text);
const alive = (m: Made) => m.store.children("b:" + m.page).filter((id) => m.store.blocks.get(id)?.trashedAt === undefined);
/** Eine Änderung von einem anderen Gerät, über den Abgleich wie im Betrieb. */
const remote = (m: Made, id: string, next: string) => act(() => {
  const other = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "other" });
  other.applyRemote(m.store.allRecords());
  other.transact("Edit", (tx) => tx.update(id, (b) => { b.text = next; }));
  m.store.applyRemote(other.allRecords());
});
const field = (id: string) => host.querySelector<HTMLElement>(`[data-editable-id="${id}"]`)!;
const place = (el: HTMLElement, from: number, to = from) => act(() => {
  el.focus();
  const node = el.firstChild ?? el, r = document.createRange();
  r.setStart(node, from); r.setEnd(node, to);
  document.getSelection()!.removeAllRanges(); document.getSelection()!.addRange(r);
  document.dispatchEvent(new Event("selectionchange"));
});
const press = (el: Element, key: string, init: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); });
const typeIn = (el: HTMLElement, s: string) => { for (const data of s) act(() => { el.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data, bubbles: true, cancelable: true })); }); };
const fill = (el: HTMLInputElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const button = (label: string | RegExp) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => typeof label === "string" ? b.textContent?.trim() === label || b.getAttribute("aria-label") === label : label.test(b.textContent ?? ""))!;

it("Blockmenü: ⌫ nach dem Leeren der Suche löscht keinen Block, gleich nach dem Öffnen schon", () => {
  const m = make(["one", "two"]);
  show(m);
  const open = () => { place(field("t0"), 1); press(field("t0"), "/", { metaKey: true, code: "Slash" }); return document.querySelector<HTMLInputElement>(".bx2-menu-search")!; };
  let search = open();
  fill(search, "d");
  fill(search, "");
  press(search, "Backspace");
  press(search, "Backspace");
  expect(alive(m)).toEqual(["t0", "t1"]);
  press(search, "Escape");
  search = open();
  press(search, "Backspace", { repeat: true });
  expect(alive(m)).toEqual(["t0", "t1"]);
  press(search, "Backspace");
  expect(alive(m)).toEqual(["t1"]);
  act(() => m.store.undo());
  expect(alive(m)).toEqual(["t0", "t1"]);
});

it("Ausschneiden und Einfügen in einem Suchfeld im Block lassen gewählte Blöcke stehen", () => {
  const m = make(["let a", "two"]);
  act(() => m.store.transact("code", (tx) => tx.update("t0", (b) => { b.type = "code"; }), { undoable: false }));
  show(m);
  place(field("t0"), 1);
  press(field("t0"), "Escape");
  expect(host.querySelectorAll("[data-selected]").length + host.querySelectorAll(".bx2-selected").length).toBeGreaterThan(0);
  act(() => host.querySelector<HTMLElement>(".bx2-code-lang-btn")!.click());
  const search = host.querySelector<HTMLInputElement>("[aria-label='Search languages']")!;
  const clip = (kind: string, target: Element) => {
    const e = new Event(kind, { bubbles: true, cancelable: true });
    Object.assign(e, { clipboardData: { setData() {}, getData: (t: string) => (t === "text/plain" ? "pasted" : ""), files: [], types: [] } });
    act(() => { target.dispatchEvent(e); });
    return e.defaultPrevented;
  };
  expect(clip("cut", search)).toBe(false);
  expect(clip("paste", search)).toBe(false);
  expect(alive(m)).toEqual(["t0", "t1"]);
  // am Editor selbst schneidet es weiter die gewählten Blöcke aus
  expect(clip("cut", host.querySelector(".bx2-editor")!)).toBe(true);
  expect(alive(m)).toEqual(["t1"]);
});

it("Datenbank-Ansicht einbinden: eine inzwischen gefüllte Zeile bleibt stehen", async () => {
  for (const change of [undefined, "text", "child"] as const) {
    const m = make([""]);
    const db = createDatabase(m.store, { parent: "w", title: "Tasks", sampleRows: 0, undoable: false }).databaseID;
    const known = m.store.databases.get(db)!;
    m.store.transact("away", (tx) => tx.remove(`database:${db}`), { undoable: false });
    let arrive: (ok: boolean) => void = () => undefined;
    const databases = { list: () => Promise.resolve([{ id: db, title: "Tasks" }]), include: () => new Promise<boolean>((r) => { arrive = r; }) };
    show(m, { databases });
    place(field("t0"), 0);
    typeIn(field("t0"), "/linked");
    press(field("t0"), "Enter");
    await vi.waitFor(() => expect(document.querySelector(".bx-move-item")).toBeTruthy());
    act(() => document.querySelector<HTMLElement>(".bx-move-item")!.click());
    if (change === "text") remote(m, "t0", "typed meanwhile");
    if (change === "child") act(() => m.store.transact("child", (tx) => tx.put({ kind: "block", data: { id: "kid", type: "text", parent: "b:t0", sk: "a0", text: "kid", createdAt: 1, updatedAt: 1 } }), { undoable: false }));
    act(() => m.store.transact("arrived", (tx) => tx.put({ kind: "database", data: known }), { undoable: false }));
    arrive(true);
    await later();
    expect(alive(m).some((id) => m.store.blocks.get(id)?.type === "databaseInline")).toBe(true);
    expect(alive(m).includes("t0")).toBe(change !== undefined);
    if (change === "text") expect(text(m, "t0")).toBe("typed meanwhile");
    act(() => root.render(null));
  }
});

it("Tabelle: gelöscht wird die gewählte Zeile, auch wenn davor eine dazukommt; ohne Spalte kein Knopf", () => {
  const m = make(["x"]);
  let table = "";
  act(() => { table = (cmd.insertTable(m.store, "t0", true) as { blockId: string }).blockId; });
  const cells = () => cmd.tableModel(m.store, table)!.rows.map((r) => r.cells.map((c) => plainText(c)).join("|"));
  act(() => { cmd.setTableCell(m.store, table, 0, 0, "head"); cmd.setTableCell(m.store, table, 1, 0, "mine"); });
  show(m);
  act(() => host.querySelector<HTMLElement>("[data-cell='1:0']")!.focus());
  act(() => m.store.transact("remote", (tx) => tx.put({ kind: "block", data: { id: "r0", type: "tableRow", parent: "b:" + table, sk: "0", props: { cells: ["first", ""] }, createdAt: 1, updatedAt: 1 } as never }), { undoable: false }));
  expect(cells()).toEqual(["first|", "head|", "mine|"]);
  act(() => button("Delete row").click());
  expect(cells()).toEqual(["first|", "head|"]);
  act(() => host.querySelector<HTMLElement>("[data-cell='0:0']")!.focus());
  expect(button("Delete column")).toBeTruthy();
  act(() => { cmd.addTableColumn(m.store, table); });
  expect(button("Delete column")).toBeTruthy();
  act(() => { cmd.deleteTableColumn(m.store, table, 0); });
  expect(button("Delete column")).toBeUndefined();
});

it("Ask AI: ersetzt die Auswahl dort, wo sie jetzt steht; ist sie eine andere, kommt die Antwort darunter", async () => {
  for (const [next, want] of [["Intro: say hello now", ["Intro: say HI now"]], ["say goodbye now", ["say goodbye now", "HI"]]] as const) {
    const m = make(["say hello now"]);
    let answer: (s: string) => void = () => undefined;
    show(m, { ai: { write: () => new Promise<string>((r) => { answer = r; }) } });
    place(field("t0"), 4, 9);
    await later();
    act(() => host.querySelector("[data-testid=block-editor]")!.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })));
    await vi.waitFor(() => expect(button(/Ask AI/)).toBeTruthy());
    act(() => button(/Ask AI/).click());
    act(() => button(/Improve writing/).click());
    remote(m, "t0", next);
    answer("HI");
    await later();
    act(() => button(/Replace selection/).click());
    expect(alive(m).map((id) => text(m, id))).toEqual(want);
    act(() => root.render(null));
  }
});

it("Slash-Menü: davor Eingefügtes bleibt, ersetzter Text auch", () => {
  const m = make(["abc "]);
  show(m);
  place(field("t0"), 4);
  typeIn(field("t0"), "/quote");
  expect(document.querySelector("[data-testid=slash-menu]")).toBeTruthy();
  remote(m, "t0", "12345678 abc /quote");
  press(field("t0"), "Enter");
  expect(text(m, "t0")).toBe("12345678 abc ");
  const typed = make(["abc "]);
  act(() => root.render(null));
  show(typed);
  place(field("t0"), 4);
  typeIn(field("t0"), "/quote");
  remote(typed, "t0", "entirely other words");
  press(field("t0"), "Enter");
  expect(text(typed, "t0")).toContain("entirely");
  expect(alive(typed).map((id) => text(typed, id)).join("")).toBe("entirely other words");
});

it("[[Titel]]: kommt die Antwort spät, sitzt die Erwähnung an ihrer Stelle; ohne Suche bleibt der Wortlaut", async () => {
  for (const [found, want] of [[true, "Neu X Plan "], [false, "Neu X [[Plan]]"]] as const) {
    const m = make(["X "]);
    let settle: () => void = () => undefined;
    const create = vi.fn(async () => "new");
    const search = () => new Promise<{ id: string; title: string }[]>((ok, fail) => { settle = () => (found ? ok([{ id: "p1", title: "Plan" }]) : fail(new Error("offline"))); });
    show(m, { pages: { search, create, get: () => undefined, subscribe: () => () => undefined } as never });
    place(field("t0"), 2);
    typeIn(field("t0"), "[[Plan]]");
    await later();
    remote(m, "t0", "Neu " + text(m, "t0"));
    settle();
    await later();
    expect(text(m, "t0")).toBe(want);
    expect(create).not.toHaveBeenCalled();
    act(() => root.render(null));
  }
});

it("Link: „Open link“ nimmt die eben geänderte Adresse und behält sie; Tab zu den Knöpfen schließt nicht", () => {
  const m = make(["see here"]);
  cmd.formatText(m.store, [{ blockId: "t0", from: 4, to: 8 }], "link", "https://example.org/a");
  show(m);
  act(() => {
    field("t0").focus();
    document.getSelection()!.selectAllChildren(field("t0").querySelector("a")!);
    document.dispatchEvent(new Event("selectionchange"));
  });
  press(field("t0"), "k", { metaKey: true, code: "KeyK" });
  const input = document.querySelector<HTMLInputElement>("[data-testid=link-popover] input")!;
  act(() => input.focus());
  fill(input, "https://example.org/b");
  act(() => button("Open link").focus());
  expect(document.querySelector("[data-testid=link-popover]")).toBeTruthy();
  const opened: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { opened.push(this.href); });
  act(() => button("Open link").click());
  expect(opened).toEqual(["https://example.org/b"]);
  expect(JSON.stringify(m.store.blocks.get("t0")?.text)).toContain("https://example.org/b");
});

/** Eine Seite mit genau einem Block dieser Art. */
const single = (type: string, props: object) => {
  const m = make([]);
  m.store.transact("seed", (tx) => tx.put({ kind: "block", data: { id: "x", type, parent: "b:" + m.page, sk: "a", props, createdAt: 1, updatedAt: 1 } as never }), { undoable: false });
  return m;
};

it("Bild: der jüngste Upload zählt, und bis die neue Datei da ist, lädt niemand die alte unter ihrem Namen", async () => {
  const m = single("image", { asset: { id: "a", name: "a.png" } });
  const done: Record<string, () => void> = {};
  show(m, {
    uploadFile: (f: File) => new Promise<string>((r) => { done[f.name] = () => r("based-asset:" + f.name); }),
    resolveFileUrl: async (url: string) => { if (url !== "based-asset:a") throw new Error("missing"); return "blob:a"; },
  } as never);
  await later();
  expect(host.querySelector(".bx2-image img")?.getAttribute("src")).toBe("blob:a");
  const drop = (name: string) => act(() => {
    const e = new Event("drop", { bubbles: true, cancelable: true });
    Object.assign(e, { dataTransfer: { files: [new File(["x"], name, { type: "image/png" })], types: ["Files"] } });
    host.querySelector(".bx2-image")!.dispatchEvent(e);
  });
  drop("old.png");
  drop("new.png");
  done["new.png"]!();
  await later();
  done["old.png"]!();
  await later();
  expect(m.store.blocks.get("x")?.props?.asset?.id).toBe("new.png");
  expect(button("Download")).toBeUndefined();
});

it("Knopf einrichten: Getipptes übersteht eine Änderung von außen, und „Open added“ folgt seinem Schritt", async () => {
  const m = single("button", { buttonLabel: "Go", buttonActions: [{ kind: "confirm", message: "Sure?" }, { kind: "addPage", title: "A" }, { kind: "openAdded", step: 1 }] });
  show(m);
  await later();
  act(() => button("Edit button").click());
  const message = () => host.querySelector<HTMLInputElement>("input[aria-label=Message]")!;
  act(() => message().focus());
  fill(message(), "Really send it?");
  act(() => cmd.setBlockProps(m.store, ["x"], { buttonActions: [{ kind: "confirm", message: "From my phone" }, { kind: "addPage", title: "A" }, { kind: "openAdded", step: 1 }] } as never, "Edit"));
  expect(message().value).toBe("Really send it?");
  act(() => message().blur());
  const steps = () => m.store.blocks.get("x")!.props!.buttonActions!;
  expect(steps()[0]).toMatchObject({ message: "Really send it?" });
  act(() => button("Remove step 1").click());
  expect(steps()).toMatchObject([{ kind: "addPage" }, { kind: "openAdded", step: 0 }]);
  act(() => button("Remove step 1").click());
  expect(steps()).toEqual([{ kind: "openAdded" }]);
});
