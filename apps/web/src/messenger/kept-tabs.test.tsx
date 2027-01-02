// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Two tabs of one device share its storage and nothing else. The second one here is a second copy of the modules.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { later, mount, settle } from "../shell/testDom.js";
import { Beeper } from "./Beeper.js";
import { readKept, startKept } from "./kept.js";
import { LocalBrief } from "./LocalBrief.js";
import { connect, disconnect, KEPT_HERE, receive, snapshot } from "./session.js";
import { account, asked, chat, host, hostFetch, kept, message, now, resetHost } from "./testHost.js";

const shell = vi.hoisted(() => ({ changes: new Set<() => void>() }));
vi.mock("../shell/guest.js", () => ({ isGuest: () => false }));
vi.mock("../mail/store.js", () => ({ serverAccess: async () => ({ url: "https://based.test", token: "fixture" }) }));
vi.mock("../shell/storage.js", () => ({ syncConfig: { get: () => undefined, subscribe: (fn: () => void) => {
  shell.changes.add(fn);
  return () => { shell.changes.delete(fn); };
} } }));

const shown = (id: string) => snapshot()?.threads.find(t => t.chat.id === id);
const marker = () => localStorage.getItem(KEPT_HERE);
/** Browsers report a change only to the other tabs. */
const tellTabs = (key = KEPT_HERE) => window.dispatchEvent(new StorageEvent("storage", { key, newValue: localStorage.getItem(key) }));
async function secondTab() {
  vi.resetModules();
  const actions = await import("./kept.js");
  return { ...actions, ...await import("./session.js") };
}

beforeEach(() => {
  localStorage.clear();
  resetHost();
  vi.stubGlobal("fetch", hostFetch);
});
afterEach(async () => {
  localStorage.clear();
  for (const change of [...shell.changes]) change();
  disconnect();
  await settle();
  vi.unstubAllGlobals();
});

test("copies deleted in one tab disappear from the other, with its search, gaps and running requests", async () => {
  connect("Test Mac", [account]);
  receive(chat("t"), { at: now, cursor: null, messages: [message("t", "1", "Only in this tab")] }, false);
  host.threads = [kept("c", "Secret", { localAccess: true }), kept("d", "Paused")];
  host.paused = new Set(["d"]);
  startKept();
  await vi.waitFor(() => expect(shown("c")).toBeDefined());
  const view = mount(<><Beeper /><LocalBrief now={now} snap={{ projects: [], tasks: [] }} onNavigate={() => {}} /></>);
  try {
    await settle();
    view.press("Search Beeper locally");
    expect(view.text()).toContain("Secret");
    host.hold = ask => ask.do === "older" ? later<void>().promise : undefined;
    const running = readKept(chat("c"), true).catch((e: unknown) => e);
    await vi.waitFor(() => expect(asked("older")).toHaveLength(1));
    const other = await secondTab();
    await other.releaseAll();
    expect(marker()).toBeNull();
    const lists = asked("list").length;
    tellTabs();
    expect(await running).toMatchObject({ name: "AbortError" });
    await settle();
    expect(snapshot()!.threads.map(t => t.chat.id)).toEqual(["t"]);
    expect(snapshot()!.gaps ?? []).toEqual([]);
    expect(view.text()).not.toContain("Secret");
    expect(view.text()).toContain("Only in this tab");
    expect(view.host.querySelector("[aria-label='Private Beeper sources']")).toBeNull();
    expect(asked("list")).toHaveLength(lists);
  } finally { view.unmount(); }
});

test("a tab that missed the message notices it as soon as someone looks at it", async () => {
  host.threads = [kept("c", "Secret")];
  startKept();
  await vi.waitFor(() => expect(shown("c")).toBeDefined());
  localStorage.removeItem(KEPT_HERE);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(shown("c")).toBeUndefined();
});

test("access revoked in one tab is revoked in the other", async () => {
  host.threads = [kept("c", "Secret", { localAccess: true })];
  startKept();
  await vi.waitFor(() => expect(shown("c")?.localAccess).toBe(true));
  const other = await secondTab();
  other.startKept();
  const there = () => other.snapshot()?.threads.find(t => t.chat.id === "c");
  await vi.waitFor(() => expect(there()).toBeDefined());
  const before = marker();
  other.updateThread(there()!, { localAccess: false });
  await vi.waitFor(() => expect(marker()).not.toBe(before), 3000);
  expect(host.threads[0]!.localAccess).toBe(false);
  expect(shown("c")!.localAccess).toBe(true);
  tellTabs();
  await vi.waitFor(() => expect(shown("c")!.localAccess).toBe(false));
});

test("a change for another workspace on this device leaves the chats here alone", async () => {
  host.threads = [kept("c", "Secret")];
  startKept();
  await vi.waitFor(() => expect(shown("c")).toBeDefined());
  const lists = asked("list").length;
  tellTabs(KEPT_HERE + ".elsewhere");
  await settle();
  expect(shown("c")).toBeDefined();
  expect(asked("list")).toHaveLength(lists);
});
