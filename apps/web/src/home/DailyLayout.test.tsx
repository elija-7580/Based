// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { webcrypto } from "node:crypto";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SyncConfig } from "../worker/protocol.js";
import { readLayout } from "../shell/layoutOptions.js";
import { redoNext, undoNext } from "../shell/pageUndo.js";
import { later, mount } from "../shell/testDom.js";
import { DailyLayoutPanel, readDaily, useDailyLayout } from "./DailyLayout.js";

const scope = vi.hoisted(() => ({ guest: false, device: "first", server: undefined as SyncConfig | undefined, call: vi.fn() }));
vi.mock("../shell/storage.js", () => ({
  syncConfig: { get: () => scope.server, subscribe: () => () => undefined, unread: () => false },
  deviceNode: { get: () => scope.device },
}));
vi.mock("../shell/guest.js", () => ({ isGuest: () => scope.guest }));
vi.mock("../shell/account.js", () => ({ call: scope.call }));

const fallback = readLayout({ daily: true, recent: false });
const initial = ["projects", "undated", "recent", "progress"];
const stores = new Map<string, string>();
const save = vi.fn((key: string, value: string) => { stores.set(key, value); });

function Settings() {
  const layout = useDailyLayout(true, fallback);
  return <DailyLayoutPanel layout={layout} />;
}

let view: ReturnType<typeof mount>;
const order = () => [...view.host.querySelectorAll("li")].map(li => li.dataset.section);
const ready = () => vi.waitFor(() => expect(view.text()).not.toContain("verified profile"));
const selected = (id: string) => view.host.querySelector<HTMLInputElement>('[data-section="' + id + '"] input')!;
beforeEach(() => {
  scope.device = "first"; scope.server = undefined; scope.guest = false;
  scope.call.mockReset(); stores.clear(); save.mockClear();
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
  vi.stubGlobal("localStorage", { getItem: (key: string) => stores.get(key) ?? null, setItem: save });
});
afterEach(() => { view?.unmount(); vi.unstubAllGlobals(); });

it("validates stored sections and restores omitted ones without making decisions or chat optional", () => {
  expect(readDaily({ order: ["recent", "recent", "needs", "ask", 8], progress: 1, undated: false }, fallback))
    .toMatchObject({ order: ["recent", "projects", "undated", "progress"], progress: false, recent: false, undated: false });
  expect(readDaily({ order: "projects" }, fallback).order).toEqual(initial);
});

it("persists a layout for just this profile and restores defaults without changing classic Home", async () => {
  view = mount(<Settings />);
  await ready();
  expect(order()).toEqual(initial);
  expect(selected("recent").checked).toBe(false);
  view.press("Move Active projects down");
  flushSync(() => selected("undated").click());
  expect(order()).toEqual(["undated", "projects", "recent", "progress"]);
  expect(selected("undated").checked).toBe(false);
  expect(stores.size).toBe(1);
  view.unmount(); view = mount(<Settings />);
  await ready();
  expect(order()[0]).toBe("undated");
  expect(selected("undated").checked).toBe(false);
  scope.device = "second";
  view.render(<Settings />);
  expect(order()).toEqual(initial);
  await ready();
  expect(selected("undated").checked).toBe(true);
  scope.device = "first"; view.render(<Settings />);
  await ready();
  expect(selected("undated").checked).toBe(false);
  view.press("Restore defaults");
  expect(order()).toEqual(initial);
  expect(selected("undated").checked).toBe(true);
  expect(selected("recent").checked).toBe(true);
  expect(stores.has("based.layout.v1")).toBe(false);
  expect(scope.call).not.toHaveBeenCalled();
});

it("follows other windows and reports a session-only change if storage fails", async () => {
  view = mount(<Settings />);
  await ready();
  view.press("Move Active projects down");
  const key = [...stores.keys()][0]!;
  stores.set(key, '{"progress":true}');
  flushSync(() => window.dispatchEvent(new StorageEvent("storage", { key })));
  expect(selected("progress").checked).toBe(true);
  expect(order()).toEqual(initial);
  save.mockImplementationOnce(() => { throw new Error("quota"); });
  view.press("Move Active projects down");
  expect(order()[0]).toBe("undated");
  expect(view.text()).toContain("Couldn’t save");
  expect(stores.get(key)).toBe('{"progress":true}');
});

it("keeps a move control focused at the boundary and supports undo and redo", async () => {
  view = mount(<Settings />);
  await ready();
  const up = "Move Tasks without a date up";
  view.button(up)!.focus();
  view.press(up);
  expect(order()[0]).toBe("undated");
  await vi.waitFor(() => expect(document.activeElement).toBe(view.button("Move Tasks without a date down")));
  const undone = await undoNext(async step => {
    if (typeof step.undo !== "function") return false;
    await step.undo();
    return true;
  });
  expect(undone?.result).toBe("done");
  await vi.waitFor(() => expect(order()).toEqual(initial));
  await redoNext();
  await vi.waitFor(() => expect(order()[0]).toBe("undated"));
});

it("ignores a stale identity response, isolates server profiles and never saves guest preferences", async () => {
  const delayed = later<Response>();
  const server = { url: "https://server.example.test", token: "secret-old" };
  const admin = (login: string) => new Response(JSON.stringify({ role: "admin", login }));
  scope.server = server;
  scope.call.mockReturnValueOnce(delayed.promise).mockResolvedValueOnce(admin("user-two"));
  view = mount(<Settings />);
  scope.server = { ...server, token: "secret-new" }; view.render(<Settings />);
  await ready();
  view.press("Move Active projects down");
  delayed.resolve(admin("user-one"));
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(order()[0]).toBe("undated");
  expect([...stores.keys()].join()).not.toMatch(/secret|server|user-/);
  scope.server = server; scope.call.mockResolvedValueOnce(admin("user-one")); view.render(<Settings />);
  await ready();
  expect(order()).toEqual(initial);
  scope.guest = true; view.render(<Settings />);
  expect(view.text()).toContain("verified profile");
  view.press("Move Active projects down");
  expect(save).toHaveBeenCalledTimes(1);
});
