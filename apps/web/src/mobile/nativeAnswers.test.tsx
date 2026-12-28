// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SystemListProps } from "@based/database-ui";
import { NativeList } from "./NativeList.js";

type Screens = { act(part: string, name: string, ...values: unknown[]): unknown; from(part: string, seat: string, name: string, ...values: unknown[]): unknown };
const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: Screens };
const none = () => undefined;
const list: SystemListProps = { noun: ["page", "pages"], layout: "board", views: [{ id: "v", label: "Board", on: true }] as never, tools: [], groups: [], more: false, count: 1, locked: false, sortable: false, searching: false, note: undefined, entry: 0, onView: none, onSearch: none, onOpen: none, onCheck: none, onToggle: none, onAdd: () => false, onMove: none, onMore: none, onCell: none };
let root: Root;
const show = async (p: Partial<SystemListProps>) => { flushSync(() => root.render(<NativeList frame={{ page: "db", title: "Tasks" } as never} list={{ ...list, ...p }} />)); await new Promise((r) => setTimeout(r, 0)); };

beforeEach(() => {
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: () => Promise.resolve() } } };
  root = createRoot(document.createElement("div"));
});
afterEach(() => { root.unmount(); });

it("Neues antwortet, ob es angelegt ist: Sonst behält die Hülle, was geschrieben wurde", async () => {
  const onAdd = vi.fn(() => true);
  await show({ onAdd });
  expect(shell.basedScreens.act("list", "add", " Milk ", "todo", true)).toBe(true);
  expect(onAdd).toHaveBeenCalledExactlyOnceWith("Milk", "todo", true);
  expect(shell.basedScreens.from("list", "db\nother", "add", "Milk", "todo")).toBeNull();
  await show({ onAdd, locked: true });
  expect(shell.basedScreens.act("list", "add", "Eggs", "todo")).toBe(false);
  expect(onAdd).toHaveBeenCalledTimes(1);
  // Die Liste ist offen, aber es entstand nichts (Astra Pro P6-010).
  await show({ onAdd: () => false });
  expect(shell.basedScreens.act("list", "add", "Eggs", "todo")).toBe(false);
});

it("Eine Karte in der Luft landet nicht, wenn die Datenbank inzwischen gesperrt ist", async () => {
  const onMove = vi.fn();
  await show({ onMove });
  shell.basedScreens.act("list", "move", "a", "b", "after", "done", "todo");
  expect(onMove).toHaveBeenCalledExactlyOnceWith("a", { after: "b" }, "done", "todo");
  await show({ onMove, locked: true });
  shell.basedScreens.act("list", "move", "a", "", "after", "todo", "done");
  expect(onMove).toHaveBeenCalledTimes(1);
});

it("Ein altes „Undo“ nimmt nicht die nächste Änderung zurück, auch wenn sie gleich heißt (B5-004)", async () => {
  const sent: { model: { note?: { id: number } } | null }[] = [], first = vi.fn(), second = vi.fn();
  shell.webkit = { messageHandlers: { basedBars: { postMessage: (m: never) => { sent.push(m); return Promise.resolve(); } } } };
  await show({ note: { text: "Completed", label: "Undo", run: first } });
  const old = sent.at(-1)!.model!.note!.id;
  await show({ note: { text: "Completed", label: "Undo", run: second } });
  shell.basedScreens.act("list", "note", old);
  expect([first, second].map((f) => f.mock.calls.length)).toEqual([0, 0]);
  shell.basedScreens.act("list", "note", sent.at(-1)!.model!.note!.id);
  expect(second).toHaveBeenCalledTimes(1);
  // Das iPhone nennt keine Zahl.
  shell.basedScreens.act("list", "note");
  expect(second).toHaveBeenCalledTimes(2);
});

it("Haken und Wischen erledigen eine Aufgabe einmal, und der Haken kommt vor allem anderen (B5-008)", async () => {
  const told: string[] = [], done = vi.fn(() => { told.push("done"); });
  const row = { id: "r", title: "Task", done: false, commands: [{ id: "check", label: "Complete", run: done }, { id: "delete", label: "Delete", run: () => { told.push("delete"); } }] };
  await show({ groups: [{ id: "g", title: undefined, count: 1, open: true, rows: [row] }], onCheck: () => { told.push("tick"); } });
  shell.basedScreens.act("list", "action", "r", "check");
  shell.basedScreens.act("list", "check", "r", true);
  shell.basedScreens.act("list", "action", "r", "check");
  await new Promise((r) => setTimeout(r, 400));
  expect(told).toEqual(["done"]);
  shell.basedScreens.act("list", "check", "r", true);
  shell.basedScreens.act("list", "action", "r", "check");
  shell.basedScreens.act("list", "action", "r", "delete");
  expect(told).toEqual(["done", "tick", "delete"]);
});
