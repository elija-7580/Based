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
const client = { library: async () => items, showNotice, command: async () => answer() } as unknown as StoreClient;
const count = () => host.querySelector('[data-testid="library-count"]')!.textContent;
const selected = () => host.querySelector('[data-testid="library-selected"]')?.textContent;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function show() {
  await act(async () => root.render(<Library client={client} state={state} onOpenPage={() => undefined} />));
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
  phone.on = false;
  showNotice.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); while (takeStep()); vi.unstubAllGlobals(); });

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
