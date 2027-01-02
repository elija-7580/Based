// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Ein Gast hat keinen Speicher: Auch in der App ist seine Antwort erst da, wenn der Server sie hat.
import type { SystemListProps } from "@based/database-ui";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StatusInfo } from "../worker/protocol.js";
import type { NativeQuestions } from "./nativeViews.js";

let status: Partial<StatusInfo>;
const listeners = new Set<() => void>();
const client = { subscribe: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); }, getState: () => ({ status }), settled: async () => undefined, command: async () => "" };
vi.mock("../editorSlot.js", () => ({ editorClient: () => client }));
const { NativeList } = await import("./NativeList.js");

const shell = window as unknown as { basedShell?: unknown; webkit?: unknown };
let root: Root, sent: { form?: NativeQuestions; renames?: true } | null | undefined;
beforeEach(() => {
  sent = undefined;
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: (m: { part?: string; model?: typeof sent }) => { if (m.part === "list") sent = m.model; return Promise.resolve(); } } } };
  root = createRoot(document.createElement("div"));
});
afterEach(() => { flushSync(() => root.unmount()); listeners.clear(); });
const now = (s: Partial<StatusInfo>) => flushSync(() => { status = s; for (const f of listeners) f(); });

const none = () => undefined;
const base: SystemListProps = { noun: ["page", "pages"], layout: "form", views: [], tools: [], groups: [], more: false, count: 1, locked: false, sortable: false, searching: false, note: undefined, entry: 0, onView: none, onSearch: none, onOpen: none, onCheck: none, onToggle: none, onAdd: () => false, onMove: none, onMore: none, onCell: none };
const draw = (submitted: number) => flushSync(() => root.render(<NativeList frame={{ page: "p", title: "Survey" }}
  list={{ ...base, form: { title: "Survey", questions: [], responses: 1, submitted, refused: 0, onSet: none, onSubmit: () => true, onAgain: none } }} />));
const done = () => sent?.form?.done?.title;

it("Gast ohne Leitung: Das Formular dankt erst, wenn die Antwort beim Server ist, auch beim zweiten Mal", async () => {
  now({ state: "memory", persistent: false, sync: "synced" });
  draw(0);
  for (const _ of [1, 2]) {
    draw(1);
    now({ state: "memory", persistent: false, sync: "offline", unsent: true });
    await vi.waitFor(() => expect(done()).toBe("Not sent yet"));
    now({ state: "memory", persistent: false, sync: "synced" });
    await vi.waitFor(() => expect(done()).toBe("Response submitted"));
    draw(0);
    await vi.waitFor(() => expect(done()).toBeUndefined());
  }
});

it("mit Speicher ist sie sofort sicher, auch offline", async () => {
  now({ state: "offline", persistent: true });
  draw(1);
  await vi.waitFor(() => expect(done()).toBe("Response submitted"));
});

// #682: Der Titel einer Datenbank ist der einzige Ort, an dem man ihren Namen sucht.
it("ein Tipp auf den Titel benennt um, aber nicht in einem Widget und nicht ohne Schreibrecht", () => {
  const rename = vi.fn();
  const show = (frame: object, list: object = {}) => flushSync(() => root.render(<NativeList frame={{ page: "p", title: "Plants", ...frame }} list={{ ...base, layout: "list", ...list }} />));
  const on = () => (window as unknown as { basedScreens: { act(part: string, name: string, ...rest: unknown[]): unknown } }).basedScreens.act("list", "rename");
  now({ state: "offline", persistent: true });
  show({ onRename: rename });
  expect(sent?.renames).toBe(true);
  on();
  expect(rename).toHaveBeenCalledOnce();
  // Zeilen einer App („Runs“) sind gesperrt, ihr Name nicht: Ob er sich ändern lässt, entscheidet die Seite (`onRename`).
  show({ onRename: rename }, { locked: true });
  expect(sent?.renames).toBe(true);
  on();
  expect(rename).toHaveBeenCalledTimes(2);
  show({ onRename: rename }, { within: { id: "w", title: "Widget", back: "Plants", onBack: none } });
  expect(sent?.renames).toBeUndefined();
  show({});
  expect(sent?.renames).toBeUndefined();
});
