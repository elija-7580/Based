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
