// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Prüfung 26.12.2026: Der Editor löscht oder ersetzt nur, was gemeint war – auch wenn sich die Seite ändert, während
// ein Menü offen ist oder eine Antwort noch aussteht.
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { appendTranscript, blockCommands as cmd, createDatabase, createMeeting, createPage, meetingInfo, MemoryPersistence, plainText, setMeetingTitle, WorkspaceStore } from "@based/core";
import { BlockEditor } from "../src/blocks/BlockEditor.js";
import type { PageEditorProps } from "../src/ui/props.js";
import { followSteps } from "../src/blocks/stepKeys.js";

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

it("Tabelle: gelöscht wird die gewählte Zeile, auch wenn davor eine dazukommt; ist eine Spalte weg, geht das Menü zu", () => {
  const m = make(["x"]);
  let table = "";
  act(() => { table = (cmd.insertTable(m.store, "t0", true) as { blockId: string }).blockId; });
  const cells = () => cmd.tableModel(m.store, table)!.rows.map((r) => r.cells.map((c) => plainText(c)).join("|"));
  act(() => { cmd.setTableCell(m.store, table, 0, 0, "head"); cmd.setTableCell(m.store, table, 1, 0, "mine"); });
  show(m);
  const menuAt = (at: string) => {
    const cell = host.querySelector<HTMLElement>(`[data-cell='${at}']`)!;
    act(() => cell.focus());
    press(cell, "/", { metaKey: true, code: "Slash" });
  };
  const row = (label: string) => [...host.querySelectorAll<HTMLElement>("[data-testid=table-menu] [role=menuitem]")].find((x) => x.textContent === label);
  menuAt("1:0");
  act(() => m.store.transact("remote", (tx) => tx.put({ kind: "block", data: { id: "r0", type: "tableRow", parent: "b:" + table, sk: "0", props: { cells: ["first", ""] }, createdAt: 1, updatedAt: 1 } as never }), { undoable: false }));
  expect(cells()).toEqual(["first|", "head|", "mine|"]);
  act(() => row("Delete row")!.click());
  expect(cells()).toEqual(["first|", "head|"]);
  menuAt("0:0");
  expect(row("Delete column")).toBeTruthy();
  act(() => { cmd.deleteTableColumn(m.store, table, 0); });
  expect(row("Delete column")).toBeUndefined();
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

// Astra, 27.12.2026 (E12): Getipptes gehört der Stelle, an der es entstand, und nichts läuft zweimal.

const drop = (target: Element, files: File[]) => act(() => {
  const e = new Event("drop", { bubbles: true, cancelable: true });
  Object.assign(e, { dataTransfer: { files, types: ["Files"], getData: () => "" } });
  target.dispatchEvent(e);
});
const types = (m: Made) => alive(m).map((id) => m.store.blocks.get(id)!.type as string);

it("Ask AI an einer zweiten Stelle: weder Entwurf noch Antwort der ersten kommen dort an", async () => {
  const m = make(["first one", "second one"]);
  const answers: ((s: string) => void)[] = [];
  show(m, { ai: { write: () => new Promise<string>((r) => { answers.push(r); }) } });
  const ask = async (id: string) => {
    place(field(id), 0, 5);
    await later();
    act(() => host.querySelector("[data-testid=block-editor]")!.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })));
    await vi.waitFor(() => expect(document.querySelector(".bx2-formatbar")).toBeTruthy());
    act(() => button(/Ask AI/).click());
  };
  await ask("t0");
  act(() => button(/Improve writing/).click());
  await ask("t1");
  answers[0]!("ANSWER ONE");
  await later();
  expect(document.body.textContent).not.toContain("ANSWER ONE");
  expect(button(/Improve writing/)).toBeTruthy();
  expect(alive(m).map((id) => text(m, id))).toEqual(["first one", "second one"]);
});

it("Ask AI: die Antwort nimmt dem Absatz, in dem man weiterschreibt, nicht den Fokus", async () => {
  const m = make(["first one", "second one"]);
  let answer: (s: string) => void = () => undefined;
  show(m, { ai: { write: () => new Promise<string>((r) => { answer = r; }) } });
  place(field("t0"), 0, 5);
  await later();
  await vi.waitFor(() => expect(button(/Ask AI/)).toBeTruthy());
  act(() => button(/Ask AI/).click());
  act(() => button(/Improve writing/).click());
  place(field("t1"), 6);
  answer("HI");
  await later();
  expect(button(/Replace selection/)).toBeTruthy();
  expect(document.activeElement).toBe(field("t1"));
});

it("Gleichung: Hineinklicken ohne Tippen schreibt nichts; ändert sie jemand anderes, bleiben beide", async () => {
  const m = single("equation", { expression: "a" });
  show(m);
  const outside = (expression: string) => act(() => cmd.setBlockProps(m.store, ["x"], { expression } as never, "Edit"));
  const open = () => { act(() => host.querySelector<HTMLElement>(".bx2-equation")!.click()); const el = host.querySelector<HTMLTextAreaElement>("textarea[aria-label=TeX]")!; act(() => el.focus()); return el; };
  const typeTex = (el: HTMLTextAreaElement, v: string) => act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); });
  let el = open();
  outside("b");
  act(() => el.blur());
  expect(m.store.blocks.get("x")?.props?.expression).toBe("b");
  el = open();
  typeTex(el, "b+1");
  outside("c");
  act(() => el.blur());
  expect(alive(m).map((id) => m.store.blocks.get(id)?.props?.expression)).toEqual(["c", "b+1"]);
  el = open();
  typeTex(el, "c+1");
  act(() => el.blur());
  expect(alive(m).map((id) => m.store.blocks.get(id)?.props?.expression)).toEqual(["c+1", "b+1"]);
});

it("Zwei Formeln im Text: die zweite öffnet mit ihrem eigenen Wert, die erste ist übernommen", async () => {
  const m = make(["x"]);
  cmd.replaceText(m.store, { blockId: "t0", from: 0, to: 1 }, [{ t: "a", m: {}, eq: "a" }, { t: " und ", m: {} }, { t: "b", m: {}, eq: "b" }]);
  show(m);
  const press_ = (i: number) => act(() => { host.querySelectorAll(".bx2-eq")[i]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 })); });
  const input = () => document.querySelector<HTMLInputElement>("[data-testid=inline-equation] input")!;
  press_(0);
  act(() => input().focus());
  fill(input(), "a+123");
  press_(1);
  // Das Feld öffnet ein Zeitgeber, gezeichnet wird danach: auf einem langsamen Rechner reicht feste Zeit nicht.
  await vi.waitFor(() => expect(input()?.value).toBe("b"));
  press(input(), "Enter");
  await later();
  expect(cmd.runsOf(m.store.blocks.get("t0")?.text).map((r) => (r as { eq?: string }).eq ?? r.t)).toEqual(["a+123", " und ", "b"]);
});

it("Link: schreibt jemand davor, bekommt ihn trotzdem der markierte Text; ist der ein anderer, niemand", () => {
  for (const [next, linked] of [["Now see here", true], ["see that", false]] as const) {
    const m = make(["see here"]);
    show(m);
    place(field("t0"), 4, 8);
    press(field("t0"), "k", { metaKey: true, code: "KeyK" });
    const input = document.querySelector<HTMLInputElement>("[data-testid=link-popover] input")!;
    act(() => input.focus());
    fill(input, "https://example.org/a");
    remote(m, "t0", next);
    press(input, "Enter");
    const runs = cmd.runsOf(m.store.blocks.get("t0")?.text).filter((r) => (r.m as { link?: string }).link);
    expect(runs.map((r) => r.t)).toEqual(linked ? ["here"] : []);
    expect(text(m, "t0")).toBe(next);
    act(() => root.render(null));
  }
});

it("Eingabemethode: kommt davor etwas an, ersetzt der gewählte Kandidat weiter das markierte Wort", () => {
  const m = make(["Hund läuft"]);
  show(m);
  place(field("t0"), 0, 4);
  const comp = (type: string, data = "") => act(() => { field("t0").dispatchEvent(new CompositionEvent(type, { data, bubbles: true })); });
  comp("compositionstart");
  remote(m, "t0", "ein Hund läuft");
  comp("compositionend", "猫");
  expect(text(m, "t0")).toBe("ein 猫 läuft");
});

it("Datum: wird es gegen ein kürzeres getauscht, bleibt der Text dahinter stehen", () => {
  const day = (t: string) => ({ t, m: {}, mention: { date: { _0: { start: 800000000 } } } });
  const m = make(["x"]);
  cmd.replaceText(m.store, { blockId: "t0", from: 0, to: 1 }, [day("@Tomorrow"), { t: "123456", m: {} }] as never);
  show(m);
  act(() => { host.querySelector(".bx2-mention[data-date]")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 })); });
  expect(document.querySelector("[data-testid=date-popover]")).toBeTruthy();
  act(() => { cmd.replaceText(m.store, { blockId: "t0", from: 0, to: 9 }, [day("@Today")] as never); });
  const remind = [...document.querySelectorAll<HTMLElement>(".bx2-date-check")].find((x) => x.textContent === "Remind me")!.querySelector("input")!;
  act(() => remind.click());
  expect(cmd.runsOf(m.store.blocks.get("t0")?.text).map((r) => r.t)).toEqual(["@Today", "123456"]);
  expect(JSON.stringify(m.store.blocks.get("t0")?.text)).toContain("remind");
});

it("Tabelle: verschwindet eine Spalte, während man in einer Zelle steht, schreibt niemand in die nachgerückte; Enter im Kandidatenmenü bleibt in der Zelle", () => {
  const m = make(["x"]);
  let table = "";
  act(() => { table = (cmd.insertTable(m.store, "t0", true) as { blockId: string }).blockId; cmd.setTableCell(m.store, table, 0, 0, "A"); cmd.setTableCell(m.store, table, 0, 1, "B"); });
  show(m);
  const cell = (at: string) => host.querySelector<HTMLElement>(`[data-cell='${at}']`)!;
  act(() => cell("0:0").focus());
  press(cell("0:0"), "Enter", { isComposing: true });
  expect(document.activeElement).toBe(cell("0:0"));
  act(() => { cmd.deleteTableColumn(m.store, table, 0); });
  expect((document.activeElement as HTMLElement).dataset.cell).toBeUndefined();
  expect(plainText(cmd.tableModel(m.store, table)!.rows[0]!.cells[0])).toBe("B");
});

it("Datenbank-Ansicht: wer während des Ladens woanders schreibt, behält seine Schreibmarke", async () => {
  const m = make(["", "Plan"]);
  const db = createDatabase(m.store, { parent: "w", title: "Tasks", sampleRows: 0, undoable: false }).databaseID;
  const known = m.store.databases.get(db)!;
  m.store.transact("away", (tx) => tx.remove(`database:${db}`), { undoable: false });
  let arrive: (ok: boolean) => void = () => undefined;
  show(m, { databases: { list: () => Promise.resolve([{ id: db, title: "Tasks" }]), include: () => new Promise<boolean>((r) => { arrive = r; }) } });
  place(field("t0"), 0);
  typeIn(field("t0"), "/linked");
  press(field("t0"), "Enter");
  await vi.waitFor(() => expect(document.querySelector(".bx-move-item")).toBeTruthy());
  act(() => document.querySelector<HTMLElement>(".bx-move-item")!.click());
  place(field("t1"), 4);
  typeIn(field("t1"), "X");
  act(() => m.store.transact("arrived", (tx) => tx.put({ kind: "database", data: known }), { undoable: false }));
  arrive(true);
  await later();
  expect(types(m)).toContain("databaseInline");
  expect(document.activeElement).toBe(field("t1"));
  expect(host.querySelector("[data-selected]")).toBeNull();
});

it("Gesperrte Seite: ⌘Z und ⇧⌘Z mit gewählten Blöcken ändern nichts", () => {
  const m = make(["one", "two"]);
  act(() => m.store.transact("Edit", (tx) => tx.update("t0", (b) => { b.text = "changed"; })));
  show(m, { editable: false });
  const editor = host.querySelector<HTMLElement>(".bx2-editor")!;
  act(() => editor.dispatchEvent(new Event("based:select-all-blocks")));
  expect(host.querySelector("[data-selected]")).toBeTruthy();
  press(editor, "z", { metaKey: true });
  expect(text(m, "t0")).toBe("changed");
  act(() => m.store.undo());
  press(editor, "z", { metaKey: true, shiftKey: true });
  expect(text(m, "t0")).toBe("one");
});

it("Knopf: solange die Rückfrage offen ist, startet er nicht von vorn", async () => {
  const m = single("button", { buttonLabel: "Go", buttonActions: [{ kind: "insertBlocks" }, { kind: "confirm", message: "Sure?" }] });
  m.store.transact("kid", (tx) => tx.put({ kind: "block", data: { id: "k", type: "text", parent: "b:x", sk: "a", text: "Template", createdAt: 1, updatedAt: 1 } }), { undoable: false });
  show(m);
  act(() => button("Go").click());
  await vi.waitFor(() => expect(button("Continue")).toBeTruthy());
  const count = alive(m).length;
  await new Promise((r) => setTimeout(r, 450));
  act(() => button("Go").click());
  await later();
  expect(alive(m).length).toBe(count);
  expect(button("Continue")).toBeTruthy();
  act(() => button("Continue").click());
  await later();
  expect(button("Continue")).toBeUndefined();
});

it("Knopf einrichten: rückt der Schritt nach, während die Auswahl offen ist, bekommt kein anderer das Ziel", async () => {
  const m = single("button", { buttonLabel: "Go", buttonActions: [{ kind: "addPage", targetID: "A" }, { kind: "addPage", targetID: "B" }] });
  show(m, { databases: { list: () => Promise.resolve([{ id: "C", title: "Target C" }]) } as never });
  act(() => button("Edit button").click());
  act(() => host.querySelector<HTMLElement>(".bx2-btn-step button")!.click());
  await vi.waitFor(() => expect(document.querySelector(".bx-move-item")).toBeTruthy());
  act(() => cmd.setBlockProps(m.store, ["x"], { buttonActions: [{ kind: "addPage", targetID: "B" }] } as never, "Edit"));
  act(() => document.querySelector<HTMLElement>(".bx-move-item")!.click());
  expect(m.store.blocks.get("x")!.props!.buttonActions).toEqual([{ kind: "addPage", targetID: "B" }]);
  expect(document.querySelector("[data-testid=editor-notice]")?.textContent).toContain("Choose again");
});

it("Knopf-Vorlage: im Vorlagentext wirken die Tasten des Editors", () => {
  const m = single("button", { buttonLabel: "Go", buttonActions: [{ kind: "insertBlocks" }] });
  m.store.transact("kid", (tx) => tx.put({ kind: "block", data: { id: "k", type: "text", parent: "b:x", sk: "a", text: "", createdAt: 1, updatedAt: 1 } }), { undoable: false });
  show(m);
  act(() => button("Edit button").click());
  place(field("k"), 0);
  typeIn(field("k"), "/todo");
  press(field("k"), "Enter");
  expect(m.store.blocks.get("k")?.type).toBe("todo");
});

it("HTML-Dateien: die zuletzt gewählte gilt, eine unlesbare sagt es", async () => {
  const m = single("code", { language: "html" });
  act(() => m.store.transact("t", (tx) => tx.update("x", (b) => { b.text = "<p>0</p>"; }), { undoable: false }));
  show(m);
  const done: Record<string, (s: string) => void> = {};
  const slow = (name: string) => Object.assign(new File([], name, { type: "text/html" }), { text: () => new Promise<string>((r) => { done[name] = r; }) });
  const block = host.querySelector("[data-block-id=x]")!;
  drop(block, [slow("a.html")]);
  drop(block, [slow("b.html")]);
  done["b.html"]!("<p>B</p>");
  await later();
  done["a.html"]!("<p>A</p>");
  await later();
  expect(text(m, "x")).toBe("<p>B</p>");
  drop(host.querySelector("[data-block-id=x]")!, [Object.assign(new File([], "c.html", { type: "text/html" }), { text: () => Promise.reject(new Error("gone")) })]);
  await later();
  expect(text(m, "x")).toBe("<p>B</p>");
  expect(document.querySelector("[data-testid=editor-notice]")?.textContent).toContain("c.html");
});

it("Mehrere Dateien ablegen: alle kommen an, auch auf einer ganz leeren Seite und auf einem Bild", async () => {
  const html = () => Object.assign(new File([], "a.html", { type: "text/html" }), { text: () => Promise.resolve("<p>A</p>") });
  const uploadFile = async (f: File) => "based-asset:" + f.name;
  const m = make([]);
  show(m, { uploadFile });
  drop(host.querySelector("[data-testid=block-editor-tail]")!, [html(), new File(["x"], "b.pdf", { type: "application/pdf" })]);
  await later();
  expect(types(m)).toEqual(["code", "pdf"]);
  act(() => root.render(null));
  const pic = single("image", {});
  show(pic, { uploadFile });
  drop(host.querySelector(".bx2-image")!, [new File(["x"], "1.png", { type: "image/png" }), new File(["x"], "2.png", { type: "image/png" })]);
  await later();
  expect(alive(pic).map((id) => pic.store.blocks.get(id)?.props?.asset?.id)).toEqual(["1.png", "2.png"]);
});

it("Code: „[[Plan]]“ bleibt Quelltext, niemand sucht oder legt eine Seite an", async () => {
  const m = make(["let a = "]);
  act(() => m.store.transact("code", (tx) => tx.update("t0", (b) => { b.type = "code"; }), { undoable: false }));
  const search = vi.fn(async () => []), create = vi.fn(async () => "new");
  show(m, { pages: { search, create, get: () => undefined, subscribe: () => () => undefined } as never });
  place(field("t0"), 8);
  typeIn(field("t0"), "[[Plan]]");
  await later();
  expect(text(m, "t0")).toBe("let a = [[Plan]]");
  expect(search).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});

it("Slash-Menü: Eingefügtes sucht wie Getipptes", () => {
  const m = make([""]);
  show(m);
  place(field("t0"), 0);
  typeIn(field("t0"), "/");
  act(() => {
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.assign(e, { clipboardData: { getData: (t: string) => (t === "text/plain" ? "todo" : ""), files: [], types: [] } });
    field("t0").dispatchEvent(e);
  });
  press(field("t0"), "Enter");
  expect(m.store.blocks.get("t0")).toMatchObject({ type: "todo" });
  expect(text(m, "t0")).toBe("");
});

it("⇧↑ und ⇧↓ nehmen eine Blockauswahl Schritt für Schritt zurück", () => {
  const m = make(["A", "B", "C", "D", "E"]);
  show(m);
  place(field("t2"), 0);
  press(field("t2"), "Escape");
  const editor = host.querySelector(".bx2-editor")!;
  const picked = () => [...host.querySelectorAll<HTMLElement>("[data-selected]")].map((e) => text(m, e.dataset.blockId!)).join("");
  const steps = (keys: string[]) => keys.map((key) => { press(editor, key, { shiftKey: true }); return picked(); });
  const up = "ArrowUp", down = "ArrowDown";
  expect(steps([up, up, down, down, down, down, up])).toEqual(["BC", "ABC", "BC", "C", "CD", "CDE", "CD"]);
});

it("Griff: bricht das System das Ziehen ab, bleibt die Reihenfolge", async () => {
  const m = make(["one", "two", "three"]);
  // jsdom kennt keine Maße: jede Zeile 30 hoch, untereinander
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const i = ["t0", "t1", "t2"].indexOf(this.closest<HTMLElement>("[data-block-id]")?.dataset.blockId ?? "");
    const top = Math.max(0, i) * 30, height = i < 0 ? 600 : 30;
    return { left: 0, right: 400, top, bottom: top + height, width: 400, height, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  });
  show(m);
  const run = (end: string) => {
    act(() => { host.querySelector("[data-handle=t0]")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: 5, clientY: 10 })); });
    act(() => { document.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 60, clientY: 88 })); });
    act(() => { document.dispatchEvent(new PointerEvent(end, { pointerId: 1, clientX: 60, clientY: 88 })); });
  };
  run("pointercancel");
  expect(alive(m).map((id) => text(m, id))).toEqual(["one", "two", "three"]);
  expect(document.querySelector(".bx2-drag-cover")).toBeNull();
  run("pointerup");
  expect(alive(m).map((id) => text(m, id))).not.toEqual(["one", "two", "three"]);
});

it("Meeting-Titel: ändert ihn jemand anderes, während man tippt, entscheidet man selbst", () => {
  const m = make(["x"]);
  let id = "";
  act(() => { id = createMeeting(m.store, { parent: "b:" + m.page, title: "Plan" }); });
  show(m);
  const input = () => host.querySelector<HTMLInputElement>("[aria-label='Meeting title']")!;
  const choice = () => host.querySelector("[data-testid=meeting-title-conflict]");
  const meanwhile = () => { act(() => input().focus()); fill(input(), "Plan Wien"); act(() => setMeetingTitle(m.store, id, "Plan Graz")); act(() => input().blur()); };
  meanwhile();
  expect(text(m, id)).toBe("Plan Graz");
  expect(input().value).toBe("Plan Wien");
  expect(choice()?.textContent).toContain("Plan Graz");
  act(() => button("Use that title").click());
  expect([input().value, text(m, id), choice()]).toEqual(["Plan Graz", "Plan Graz", null]);
  act(() => setMeetingTitle(m.store, id, "Plan"));
  meanwhile();
  act(() => button("Keep mine").click());
  expect([text(m, id), choice()]).toEqual(["Plan Wien", null]);
});

it("Meeting-Kontext: Enter verknüpft nur, was die jetzige Suche gefunden hat", async () => {
  const m = make(["x"]);
  let id = "";
  act(() => { id = createMeeting(m.store, { parent: "b:" + m.page, title: "Plan" }); });
  const answers: Record<string, { ok: (r: { id: string; title: string }[]) => void; fail: () => void }> = {};
  const search = (q: string) => new Promise<{ id: string; title: string }[]>((ok, no) => { answers[q] = { ok, fail: () => no(new Error("offline")) }; });
  show(m, { pages: { search, get: () => undefined, subscribe: () => () => undefined } as never });
  act(() => button("Add context").click());
  await later();
  act(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((x) => x.textContent?.includes("Link a page"))!.click());
  await vi.waitFor(() => expect(host.querySelector(".bx-meet-picker input")).toBeTruthy());
  const input = host.querySelector<HTMLInputElement>(".bx-meet-picker input")!;
  const context = () => meetingInfo(m.store, id)?.context ?? [];
  fill(input, "Agenda");
  await later();
  answers["Agenda"]!.ok([{ id: "a", title: "Agenda" }]);
  await later();
  expect(button("Agenda")).toBeTruthy();
  fill(input, "Budget");
  press(input, "Enter");
  expect(context()).toEqual([]);
  await later();
  answers["Budget"]!.fail();
  await later();
  press(input, "Enter");
  expect(context()).toEqual([]);
  expect(button("Agenda")).toBeUndefined();
});

it("Meeting-Sprecher: ein halb getippter Name übersteht den Blick zu einem anderen", () => {
  const m = make(["x"]);
  let id = "";
  act(() => {
    id = createMeeting(m.store, { parent: "b:" + m.page, title: "Plan", info: { status: "done", speakers: [{ id: "s1", name: "Speaker 1" }, { id: "s2", name: "Speaker 2" }] } as never });
    appendTranscript(m.store, id, [{ s: 0, e: 1, sp: "s1", t: "Hi" }, { s: 1, e: 2, sp: "s2", t: "Hello" }] as never);
  });
  show(m);
  const chip = (name: string) => act(() => [...host.querySelectorAll<HTMLElement>("[data-testid=meeting-speaker]")].find((x) => x.textContent?.includes(name))!.click());
  const name = () => host.querySelector<HTMLInputElement>(".bx2-meet-speaker-edit input")!;
  chip("Speaker 1");
  fill(name(), "Anna");
  chip("Speaker 2");
  expect(name().value).toBe("Speaker 2");
  chip("Speaker 1");
  expect(name().value).toBe("Anna");
  act(() => button("Done").click());
  expect(meetingInfo(m.store, id)?.speakers?.map((s) => s.name)).toEqual(["Anna", "Speaker 2"]);
});

it("Spaltenbreite: ein abgebrochenes Ziehen ändert nichts, auch nicht beim nächsten Klick", () => {
  const m = make(["x"]);
  act(() => { cmd.insertColumns(m.store, "t0", 2, false); });
  show(m);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, right: 200, top: 0, bottom: 20, width: 200, height: 20, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
  const column = () => host.querySelector<HTMLElement>(".bx2-column")!, before = column().style.flexGrow;
  const fire = (type: string, x: number, on: EventTarget = document) => act(() => { on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x })); });
  const revision = m.store.revision;
  fire("pointerdown", 200, host.querySelector(".bx2-col-resize")!);
  fire("pointermove", 260);
  expect(column().style.flexGrow).not.toBe(before);
  fire("pointercancel", 260);
  expect(column().style.flexGrow).toBe(before);
  fire("pointermove", 100);
  fire("pointerup", 100);
  expect(column().style.flexGrow).toBe(before);
  expect(m.store.revision).toBe(revision);
});

// Astra, 27.12.2026 (S8, R8): zwei Geräte an einem Knopf und an einem Bild.

/** Ein anderes Gerät ändert Eigenschaften des Blocks. */
const remoteProps = (m: Made, id: string, props: object) => act(() => {
  const other = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "other" });
  other.applyRemote(m.store.allRecords());
  cmd.setBlockProps(other, [id], props as never, "Edit");
  m.store.applyRemote(other.allRecords());
});

it.each([false, true])("S8-001: nimmt jemand den Schritt davor weg, bleibt der Entwurf bei seinem Schritt (dritter Link: %s)", async (third) => {
  const link = (url: string) => ({ kind: "openURL", url }), after = third ? [link("https://c.example")] : [];
  const m = single("button", { buttonLabel: "Go", buttonActions: [link("https://a.example"), link("https://b.example"), ...after] });
  show(m);
  await later();
  act(() => button("Edit button").click());
  const links = () => [...host.querySelectorAll<HTMLInputElement>("input[aria-label=Link]")];
  act(() => links()[1]!.focus());
  fill(links()[1]!, "https://b.example/new");
  remoteProps(m, "x", { buttonActions: [link("https://b.example"), ...after] });
  expect(links()[0]!.value).toBe("https://b.example/new");
  expect(document.activeElement).toBe(links()[0]);
  act(() => links()[0]!.blur());
  expect(m.store.blocks.get("x")!.props!.buttonActions).toEqual([link("https://b.example/new"), ...after]);
});

it("S8-001: geänderte Schritte behalten ihren Platz, unklare bekommen einen neuen Schlüssel", () => {
  expect(followSteps(["a", "b"], [0, 1], ["a2", "b"], 2).keys).toEqual([0, 1]);
  expect(followSteps(["a", "b", "c"], [0, 1, 2], ["c"], 3).keys).toEqual([2]);
  expect(followSteps(["a", "b"], [0, 1], ["b2"], 2)).toEqual({ keys: [2], next: 3 });
  expect(followSteps(["a", "b"], [0, 1], ["x", "a", "b2"], 2).keys).toEqual([2, 0, 1]);
});

it("S8-007: solange hier niemand tippt, zeigt das Namensfeld den Namen vom anderen Gerät", async () => {
  const m = single("button", { buttonLabel: "A" });
  show(m);
  await later();
  act(() => button("Edit button").click());
  const name = () => host.querySelector<HTMLInputElement>("input[aria-label='Button name']")!;
  remoteProps(m, "x", { buttonLabel: "B" });
  expect(name().value).toBe("B");
  fill(name(), name().value + "!");
  expect(m.store.blocks.get("x")!.props!.buttonLabel).toBe("B!");
});

it("S8-002: tauscht jemand das Bild, während man es beschriftet, bleibt das Getippte und wird gespeichert", async () => {
  const m = single("image", { asset: { id: "a", name: "a.png" } });
  show(m, { resolveFileUrl: async (url: string) => { if (url !== "based-asset:a") throw new Error("missing"); return "blob:a"; } });
  await later();
  const caption = () => host.querySelector<HTMLInputElement>("input[aria-label=Caption]")!;
  act(() => caption().focus());
  fill(caption(), "Recording north");
  remoteProps(m, "x", { asset: { id: "b", name: "b.png" } });
  await later();
  expect(caption().value).toBe("Recording north");
  act(() => caption().blur());
  expect(plainText(m.store.blocks.get("x")!.props!.caption)).toBe("Recording north");
});

it("R8-007: ein langsamer erster Upload überschreibt das später gewählte Bild nicht", async () => {
  const done: Record<string, () => void> = {};
  const m = make([]);
  show(m, { uploadFile: (f: File) => new Promise<string>((r) => { done[f.name] = () => r("based-asset:" + f.name); }) });
  drop(host.querySelector("[data-testid=block-editor-tail]")!, [new File(["x"], "slow.png", { type: "image/png" })]);
  await later();
  drop(host.querySelector(".bx2-image")!, [new File(["x"], "chosen.png", { type: "image/png" })]);
  done["chosen.png"]!();
  await later();
  done["slow.png"]!();
  await later();
  expect(alive(m).map((id) => m.store.blocks.get(id)?.props?.asset?.id)).toEqual(["chosen.png"]);
});
