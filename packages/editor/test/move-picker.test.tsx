// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DatabasePicker, MovePicker, PageTargetPicker } from "../src/ui/MovePicker.js";
import type { PageDirectory, PageRef } from "../src/ui/env.js";

const rows: PageRef[] = [
  { id: "trash", title: "Removed", trashed: true }, { id: "db", title: "Table", kind: "database" },
  { id: "self", title: "Here" }, { id: "moving", title: "Moving" },
  ...Array.from({ length: 10 }, (_, i) => ({ id: String(i), title: "Page " + i })),
];
const pages: PageDirectory = { get: () => undefined, subscribe: () => () => {}, search: async () => rows };
function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("main"));
  const root = createRoot(host);
  const input = () => host.querySelector("input")!;
  const key = (key: string) => act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
  return { host, root, key, input, onPick: vi.fn(), onClose: vi.fn() };
}
let view: ReturnType<typeof mount>;
afterEach(() => {
  act(() => view.root.unmount());
  view.host.remove();
  vi.unstubAllGlobals();
});

it("Move to filters before limiting results and keeps the selected item on Enter", async () => {
  view = mount();
  const { root, host, input, key, onPick, onClose } = view;
  await act(async () => root.render(<MovePicker pages={pages} selfID="self" moving={["moving"]} onPick={onPick} onClose={onClose} />));
  expect(document.activeElement).toBe(input());
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(8);
  expect(host.querySelector('[aria-selected="true"]')?.textContent).toBe("Page 0");
  key("ArrowDown");
  key("Enter");
  expect(onPick).toHaveBeenCalledWith(rows[5]);
  key("Escape");
  expect(onClose).toHaveBeenCalledOnce();
});

it("a button may target its own page but skips missing entries", async () => {
  view = mount();
  const { root, host, onPick, onClose } = view;
  const source = { ...pages, search: async () => [{ id: "gone", title: "Gone", missing: true }, ...rows] };
  await act(async () => root.render(<PageTargetPicker pages={source} onPick={onPick} onClose={onClose} />));
  act(() => host.querySelector("button")!.click());
  expect(onPick).toHaveBeenCalledWith(rows[2]);
});

it("a late database result cannot replace the current search", async () => {
  view = mount();
  const { root, input, key, onPick, onClose } = view;
  let finish!: (rows: PageRef[]) => void;
  const old = new Promise<PageRef[]>((resolve) => { finish = resolve; });
  const source = { list: (q: string) => q ? Promise.resolve([rows[1]!]) : old };
  await act(async () => root.render(<DatabasePicker source={source} onPick={onPick} onClose={onClose} />));
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), "Table");
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => finish([rows[2]!]));
  key("Enter");
  expect(onPick).toHaveBeenCalledWith(rows[1]);
});
