// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Zweite Durchsicht am 27. 12. 2026: Felder im Peek und im Formular zeigen nach dem Verlassen wieder den Stand von jetzt,
// ein gesperrtes Formular schickt nichts ab, und Esc hebt erst die Auswahl in der Ansicht dahinter auf.
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createDatabase, MemoryPersistence, plainText, WorkspaceStore, type DatabaseView as View } from "@based/core";
import { DatabaseView, setFormDescription, setFormTitle, serializePeek, setQuestionDescription, type PeekRenderProps } from "@based/database-ui";
import { FormView } from "./FormView.js";
import { RowPeek } from "./RowPeek.js";

vi.mock("../components/BlockView.js", () => ({ BlockView: () => null }));

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => setTimeout(() => f(performance.now()), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1400);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1400);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return /scroll/.test(this.className) ? 600 : 32; });
  HTMLElement.prototype.scrollIntoView = () => undefined;
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.show ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { flushSync(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const act = async (f: () => void) => { flushSync(f); await new Promise((done) => setTimeout(done, 5)); flushSync(() => undefined); };
function make(type: string, view: Partial<View> = {}) {
  let t = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
  const { databaseID: dbID } = createDatabase(store, { parent: "w", title: "Notes", sampleRows: 2, undoable: false });
  const viewID = [...store.views.values()].find((v) => v.databaseID === dbID)!.id;
  store.transact("view", (tx) => tx.put({ kind: "view", data: { ...structuredClone(store.views.get(viewID)!), type, ...view } as View }), { undoable: false });
  const rows = store.children("d:" + dbID);
  store.setText(rows[0]!, "Alt");
  return { store, dbID, viewID, rows };
}
type Made = ReturnType<typeof make>;
const count = (m: Made) => m.store.children("d:" + m.dbID).length;
const type = (el: HTMLInputElement | HTMLTextAreaElement, text: string) => act(() => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const key = (el: Element, k: string, init: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); });
const field = <T extends HTMLElement = HTMLInputElement>(label: string) => {
  const l = [...host.querySelectorAll("label")].find((x) => x.textContent!.startsWith(label))!;
  return (document.getElementById(l.htmlFor) ?? l.querySelector("input, textarea")) as T;
};
const button = (name: string) => [...host.querySelectorAll<HTMLElement>("button, [role=radio], [role=tab]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!;

const form = (m: Made) => act(() => root.render(<DatabaseView store={m.store} databaseID={m.dbID} viewID={m.viewID} renderForm={(p) => <FormView {...p} />} />));

test("Formular: Titel, Beschreibung und Hilfetext zeigen nach dem Verlassen, was inzwischen woanders geändert wurde", async () => {
  const m = make("form");
  await form(m);
  const titleID = m.store.databases.get(m.dbID)!.properties.find((p) => p.type === "title")!.id;
  const cases: [string, (v: string) => void][] = [
    ["Form title", (v) => setFormTitle(m.store, m.viewID, v)],
    ["Form description", (v) => setFormDescription(m.store, m.viewID, v)],
    ["Help text", (v) => setQuestionDescription(m.store, m.viewID, titleID, v)],
  ];
  for (const [label, set] of cases) {
    const el = () => field(label);
    await act(() => el().focus());
    await type(el(), "Mein Text");
    expect(el().value).toBe("Mein Text");
    await act(() => el().blur());
    await act(() => set("Von woanders"));
    await vi.waitFor(() => expect([label, el().value]).toEqual([label, "Von woanders"]));
  }
});

test("Formular: ⌘↩ schickt einmal je Tastendruck ab, gesperrt gar nicht", async () => {
  const m = make("form");
  await form(m);
  await act(() => button("Fill out").click());
  const input = () => host.querySelector<HTMLInputElement>(".db-form-fill input")!;
  await type(input(), "Antwort");
  const before = count(m);
  await key(input(), "Enter", { metaKey: true, isComposing: true });
  await key(input(), "Enter", { metaKey: true, repeat: true });
  expect(count(m)).toBe(before);
  await key(input(), "Enter", { metaKey: true });
  expect(count(m)).toBe(before + 1);
  await type(input(), "Noch eine");
  await act(() => m.store.transact("lock", (tx) => tx.put({ kind: "database", data: { ...structuredClone(m.store.databases.get(m.dbID)!), locked: true } }), { undoable: false }));
  await type(input(), "Gesperrt");
  await key(input(), "Enter", { metaKey: true });
  await act(() => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(count(m)).toBe(before + 1);
});

const peek = async (m: Made) => {
  const render = (p: PeekRenderProps) => <RowPeek {...p} databaseTitle="Notes" readOnly={false} onOpenPage={() => undefined} />;
  let held: string | null = serializePeek({ rowID: m.rows[0]!, viewID: m.viewID });
  const storage = { get: () => held, set: (v: string | null) => { held = v; } };
  await act(() => root.render(<DatabaseView store={m.store} databaseID={m.dbID} viewID={m.viewID} onOpenPage={() => undefined} peek={{ render, storage }} />));
  await act(() => undefined);
  expect(title()).toBeTruthy();
};
const title = () => document.querySelector<HTMLInputElement>("[aria-label='Row title']");

test("Peek: der Titel übernimmt einen neuen Namen auch mit Fokus, und Weitertippen hängt an ihn an", async () => {
  const m = make("table");
  await peek(m);
  await act(() => title()!.focus());
  await act(() => m.store.setText(m.rows[0]!, "Neu"));
  expect(title()!.value).toBe("Neu");
  await type(title()!, title()!.value + "!");
  await act(() => title()!.blur());
  await act(() => m.store.setText(m.rows[0]!, "Anders"));
  expect(title()!.value).toBe("Anders");
  expect(plainText(m.store.blocks.get(m.rows[0]!)!.text)).toBe("Anders");
});

test("Peek: Esc hebt erst die markierten Zellen dahinter auf, das nächste schließt", async () => {
  const m = make("table");
  await peek(m);
  const grid = host.querySelector<HTMLElement>("[role=grid]")!;
  await act(() => grid.focus());
  await key(grid, "ArrowRight");
  await key(grid, "ArrowDown", { shiftKey: true });
  expect(host.querySelector("[data-range]")).toBeTruthy();
  await key(grid, "Escape");
  expect(host.querySelector("[data-range]")).toBeNull();
  expect(title()).toBeTruthy();
  await key(grid, "Escape");
  await key(grid, "Escape");
  await vi.waitFor(() => expect(title()).toBeNull());
});
