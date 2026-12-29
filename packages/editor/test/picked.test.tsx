// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Markierter Text für den Chat (blocks/picked.ts): was gemeldet wird, wann es gilt und wann nicht mehr.
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPage, MemoryPersistence, WorkspaceStore } from "@based/core";
import { BlockEditor } from "../src/blocks/BlockEditor.js";
import type { PickedText } from "../src/blocks/picked.js";
import type { PageEditorProps } from "../src/ui/props.js";

let host: HTMLElement, root: Root, chat: HTMLTextAreaElement;
let picked: PickedText | undefined, asked: number;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const none = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) });
  Range.prototype.getBoundingClientRect = none as never;
  Range.prototype.getClientRects = (() => []) as never;
  HTMLElement.prototype.scrollIntoView = () => undefined;
  host = document.body.appendChild(document.createElement("main"));
  chat = document.body.appendChild(document.createElement("textarea"));
  root = createRoot(host);
  picked = undefined;
  asked = 0;
});
afterEach(() => { flushSync(() => root.unmount()); host.remove(); chat.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const act = (f: () => void) => { flushSync(f); flushSync(() => undefined); };
const later = (ms = 40) => new Promise((r) => setTimeout(r, ms)).then(() => act(() => undefined));

async function show(texts: string[], extra: Partial<PageEditorProps> = {}) {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test" });
  const page = createPage(store, { title: "Notes" });
  for (const id of store.children("b:" + page)) store.transact("clear", (tx) => tx.remove(`block:${id}`), { undoable: false });
  texts.forEach((text, i) => store.transact("seed", (tx) => tx.put({ kind: "block", data: { id: "t" + i, type: "text", parent: "b:" + page, sk: "a" + i, text, createdAt: 1, updatedAt: 1 } }), { undoable: false }));
  act(() => root.render(<BlockEditor store={store} pageID={page} onPickText={(p) => { picked = p; }} onAskChat={() => { asked++; }} {...extra} />));
  await later();
  return store;
}
const field = (id: string) => host.querySelector<HTMLElement>(`[data-editable-id="${id}"]`)!;
const mark = (id: string, from: number, to: number) => act(() => {
  const el = field(id), r = document.createRange();
  el.focus();
  r.setStart(el.firstChild!, from); r.setEnd(el.firstChild!, to);
  document.getSelection()!.removeAllRanges(); document.getSelection()!.addRange(r);
  document.dispatchEvent(new Event("selectionchange"));
});
const toChat = () => act(() => { document.getSelection()!.removeAllRanges(); chat.focus(); document.dispatchEvent(new Event("selectionchange")); });
/** Gibt zurück, ob der Editor die Taste genommen hat. */
const key = (el: Element, init: KeyboardEventInit) => { const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }); act(() => { el.dispatchEvent(e); }); return e.defaultPrevented; };

it("meldet den markierten Text und hält ihn, wenn der Fokus in den Chat geht", async () => {
  await show(["Launch moves to Friday", "Other"]);
  mark("t0", 0, 6);
  expect(picked).toEqual({ blocks: ["t0"], text: "Launch" });
  toChat();
  expect(picked?.text).toBe("Launch");
  mark("t1", 2, 2);
  expect(picked).toBeUndefined();
});

it("lässt los, sobald der Wortlaut nicht mehr dasteht, und findet ihn nach einer Änderung davor wieder", async () => {
  const store = await show(["Launch moves to Friday"]);
  mark("t0", 16, 22);
  toChat();
  act(() => store.transact("Edit", (tx) => tx.update("t0", (b) => { b.text = "The launch moves to Friday"; })));
  await later();
  expect(picked?.text).toBe("Friday");
  act(() => store.transact("Edit", (tx) => tx.update("t0", (b) => { b.text = "The launch is off"; })));
  await later();
  expect(picked).toBeUndefined();
});

it("⌘J fragt zum Markierten; ohne Markierung und im Chat bleibt die Taste, was sie war", async () => {
  await show(["Launch moves to Friday"]);
  mark("t0", 3, 3);
  expect(key(field("t0"), { key: "j", metaKey: true })).toBe(false);
  mark("t0", 0, 6);
  expect(key(field("t0"), { key: "j", metaKey: true, shiftKey: true })).toBe(false);
  expect(key(field("t0"), { key: "j", metaKey: true })).toBe(true);
  expect(asked).toBe(1);
  toChat();
  expect(key(chat, { key: "j", metaKey: true })).toBe(false);
  expect(asked).toBe(1);
});

it("ausgewählte Blöcke gehen als Markdown mit; Escape nimmt sie zurück", async () => {
  await show(["One", "Two", "Three"]);
  mark("t0", 1, 1);
  key(field("t0"), { key: "Escape" });
  key(document.activeElement ?? host, { key: "ArrowDown", shiftKey: true });
  await later(200);
  expect(picked).toEqual({ blocks: ["t0", "t1"], text: "One\n\nTwo" });
  key(document.activeElement ?? host, { key: "Escape" });
  await later(200);
  expect(picked).toBeUndefined();
});

it("nimmt beim Schließen der Seite zurück, was gemerkt war", async () => {
  await show(["Launch"]);
  mark("t0", 0, 6);
  act(() => root.render(null));
  expect(picked).toBeUndefined();
});

it("ohne den Chat gibt es weder Knopf noch Meldung", async () => {
  const onPickText = vi.fn();
  await show(["Launch"], { onPickText: undefined, onAskChat: undefined });
  mark("t0", 0, 6);
  expect(document.querySelector('[data-testid="format-ask-chat"]')).toBeNull();
  expect(key(field("t0"), { key: "j", metaKey: true })).toBe(false);
  expect(onPickText).not.toHaveBeenCalled();
});
