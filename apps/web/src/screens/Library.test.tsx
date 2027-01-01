// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// „Moved … to Trash“ steht in der Library erst da, wenn wirklich etwas im Papierkorb liegt, und mit der richtigen Anzahl.
import type { LibraryItem } from "@based/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NativeLibraryProps } from "../mobile/NativeLibrary.js";
import { lastStep, takeStep } from "../shell/pageUndo.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { Library } from "./Library.js";

const phone = vi.hoisted(() => ({ on: false, props: undefined as unknown }));
vi.mock("../mobile/nativeScreens.js", async (load) => ({ ...(await load<object>()), nativeScreens: () => phone.on }));
vi.mock("../mobile/NativeLibrary.js", () => ({ NativeLibrary: (p: unknown) => { phone.props = p; return null; } }));
// Kopf und Tastenhinweise hängen sonst an der ganzen App; hier zählt nur der Text neben der Anzahl.
vi.mock("../shell/AreaActions.js", () => ({ AreaActions: (p: { count: unknown }) => p.count }));
vi.mock("../shell/AreaFootKeys.js", () => ({ AreaKeys: () => null }));

const item = (id: string): LibraryItem => ({ id, title: id, kind: "page", location: "Private", section: "private", favorite: false, edited: 0, created: 0 }) as unknown as LibraryItem;
const state = { outline: { sections: [] }, titles: {}, status: { state: "local" } } as unknown as ShellState;
let host: HTMLElement, root: Root, items: LibraryItem[], answer: () => Promise<unknown>;
const showNotice = vi.fn();
let loads: () => Promise<LibraryItem[]>;
const sent: { op: string; ids?: string[] }[] = [];
const client = { library: () => loads(), showNotice, command: async (c: { op: string }) => { sent.push(c); return answer(); } } as unknown as StoreClient;
const count = () => host.querySelector('[data-testid="library-count"]')!.textContent;
const selected = () => host.querySelector('[data-testid="library-selected"]')?.textContent;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function show(shown = state) {
  await act(async () => root.render(<Library client={client} state={shown} onOpenPage={() => undefined} />));
  await settle();
}
async function trashAll() {
  await act(async () => host.querySelector<HTMLInputElement>(".lib-columns input[type=checkbox]")!.click());
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes("Move to Trash"))!.click());
  await settle();
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  items = [item("a"), item("b")];
  loads = async () => items;
  sent.length = 0;
  phone.on = false;
  showNotice.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); while (takeStep()); vi.unstubAllGlobals(); });

it("nennt keine Gesamtzahl; erst eine Suche macht die Anzahl zur Antwort", async () => {
  await show();
  expect(count()).toBe("");
  const type = async (text: string) => {
    const field = host.querySelector<HTMLInputElement>("input[type=search]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
  };
  await type("b");
  expect(count()).toContain("1 of 2 items");
  await type(""); // die Suche merkt sich die Fläche
  expect(count()).toBe("");
});

it("lehnt der Worker ab (geschützt), steht nichts von „Moved“ da und die Auswahl bleibt", async () => {
  answer = async () => [];
  await show();
  await trashAll();
  expect(count()).not.toContain("Moved");
  expect(selected()).toBe("2 selected");
  expect(lastStep()).toBeUndefined();
});

it("ein Fehler wird gesagt, nicht als erledigt gemeldet", async () => {
  answer = async () => { throw new Error("gone"); };
  await show();
  await trashAll();
  expect(showNotice).toHaveBeenCalledWith("Couldn’t move to Trash. Try again.");
  expect(count()).not.toContain("Moved");
  expect(selected()).toBe("2 selected");
});

it("ging nur ein Teil, zählt die Meldung nur den, und der Rest bleibt ausgewählt", async () => {
  answer = async () => ["a"];
  await show();
  await trashAll();
  expect(count()).toContain("Moved 1 item to Trash.");
  expect(selected()).toContain("1 selected");
  expect(lastStep()).toMatchObject({ undo: { op: "restore", ids: ["a"] } });
});

it("iPhone-App: dieselbe Regel beim Wischen", async () => {
  phone.on = true;
  answer = async () => [];
  await show();
  const swipe = () => act(async () => { (phone.props as NativeLibraryProps).onTrash("a"); });
  await swipe();
  await settle();
  expect(count()).not.toContain("Moved");
  expect(lastStep()).toBeUndefined();
  answer = async () => ["a"];
  await swipe();
  await settle();
  expect(count()).toContain("Moved 1 item to Trash.");
});

// Astras Durchsicht der Library (E14, 27.12.2026).
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(name));
const click = (name: string) => act(async () => { button(name)!.click(); });
const check = (at: number, init: MouseEventInit = {}) => act(async () => { host.querySelectorAll(".lib-row input[type=checkbox], .lib-columns input[type=checkbox]")[at]!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); });
const readonly = { ...state, status: { state: "readonly" } } as unknown as ShellState;

it("E14-004: scheitert das Nachladen, bleiben die Zeilen und die Auswahl, und „Try again“ holt es nach", async () => {
  await show();
  await check(1);
  expect(selected()).toBe("1 selected");
  loads = async () => { throw new Error("busy"); };
  await show({ ...state, titles: {} } as unknown as ShellState);
  await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
  expect(host.querySelector("[role=alert]")?.textContent).toContain("the latest changes");
  expect(host.querySelectorAll("[role=listitem]").length).toBe(2);
  loads = async () => items;
  await click("Try again");
  await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
  expect(host.querySelector("[role=alert]")).toBeNull();
  expect(selected()).toBe("1 selected");
});

it("E14-008: ein doppelter Klick auf „Duplicate“ legt nur eine Kopie an", async () => {
  let done!: () => void;
  answer = () => new Promise<void>((r) => { done = r; });
  await show();
  await check(1);
  await act(async () => { const b = button("Duplicate")!; b.click(); b.click(); });
  expect(sent.filter((c) => c.op === "duplicate")).toHaveLength(1);
  await act(async () => done());
  await settle();
  expect(count()).toContain("Duplicated 1 item.");
});

it("E14-026: nach „Clear selection“ beginnt ein Klick mit Umschalt neu", async () => {
  items = ["a", "b", "c", "d"].map(item);
  await show();
  await check(1);
  await click("Clear selection");
  await check(4, { shiftKey: true });
  expect(selected()).toBe("1 selected");
  // Umschalt am Kästchen selbst wählt danach den Bereich.
  await check(2, { shiftKey: true });
  expect(selected()).toBe("3 selected");
});

it("E14-027: was man während des Verschiebens neu wählt, bleibt gewählt", async () => {
  let done!: (ids: string[]) => void;
  answer = () => new Promise<string[]>((r) => { done = r; });
  await show();
  await check(1);
  await click("Move to Trash");
  await check(2);
  const first = sent.find((c) => c.ids)!.ids!;
  await act(async () => done(first));
  await settle();
  expect(selected()).toBe("1 selected");
});

it("E14-028: wird der Workspace nur lesbar, verschwinden die Sammelaktionen, die Auswahl bleibt", async () => {
  await show();
  await check(1);
  await show(readonly);
  expect(selected()).toBe("1 selected");
  for (const name of ["Move to…", "Duplicate", "Favorites", "Move to Trash"]) expect(host.querySelector(".lib-bulk")?.textContent).not.toContain(name);
});
