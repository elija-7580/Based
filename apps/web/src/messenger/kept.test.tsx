// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mount, settle } from "../shell/testDom.js";
import { Beeper } from "./Beeper.js";
import { keepChat, releaseChat, startKept, syncKept } from "./kept.js";
import { threadKey } from "./model.js";
import { connect, disconnect, focusMessage, KEPT_HERE, receive, snapshot, updateThread, useBeeper } from "./session.js";
import { account, asked, chat, host, hostFetch, kept, message, now, resetHost } from "./testHost.js";

const shell = vi.hoisted(() => ({ guest: false, changes: new Set<() => void>() }));
vi.mock("../shell/guest.js", () => ({ isGuest: () => shell.guest }));
vi.mock("../mail/store.js", () => ({ serverAccess: async () => ({ url: "https://based.test", token: "fixture" }) }));
vi.mock("../shell/storage.js", () => ({ syncConfig: { get: () => undefined, subscribe: (fn: () => void) => {
  shell.changes.add(fn);
  return () => { shell.changes.delete(fn); };
} } }));

const shown = (id: string) => snapshot()?.threads.find(t => t.chat.id === id);
const restart = () => { for (const change of shell.changes) change(); };

function Probe() {
  return <p>{useBeeper()?.threads.map(t => t.messages.map(m => m.text).join()).join()}</p>;
}

const nameOf = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
/** A closed question stays in the document, so the page and the questions are searched apart. */
function press(label: string, place: "page" | "question" = "page") {
  const button = [...document.querySelectorAll("button")].filter(b => !!b.closest("dialog") === (place === "question") && nameOf(b) === label).at(-1);
  if (!button) throw new Error(`No button “${label}” on the ${place}`);
  flushSync(() => button.click());
}

beforeEach(() => {
  localStorage.clear();
  resetHost();
  hostFetch.mockClear();
  vi.stubGlobal("fetch", hostFetch);
});
afterEach(async () => {
  localStorage.clear();
  restart();
  disconnect();
  await settle();
  vi.unstubAllGlobals();
});

test("a device asks the host only after the owner chose that here, then chats return without a click", async () => {
  host.threads = [kept("c", "Back again")];
  const before = mount(<Probe />);
  await settle();
  before.unmount();
  expect(hostFetch).not.toHaveBeenCalled();
  localStorage.setItem(KEPT_HERE, "1");
  const view = mount(<Probe />);
  try {
    await vi.waitFor(() => expect(view.text()).toContain("Back again"));
    expect(host.reached.every(r => r.url === "https://based.test/beeper/v1/kept")).toBe(true);
    shell.guest = true;
    expect(snapshot()).toBeUndefined();
  } finally { shell.guest = false; view.unmount(); }
});

test("own changes are saved once and survive a refresh, changes from another device arrive", async () => {
  host.threads = [kept("c", "Hello")];
  startKept();
  await vi.waitFor(() => expect(shown("c")).toBeDefined());
  const opened = shown("c")!.messages[0]!;
  focusMessage(opened);
  updateThread(shown("c")!, { draft: { body: "Half a sen" } });
  // Another device labelled the message while this draft is not saved yet.
  host.threads = [{ ...host.threads[0]!, notes: [["1", { person: "Sam" }]] }];
  await syncKept();
  expect(shown("c")).toMatchObject({ draft: { body: "Half a sen" }, notes: new Map([["1", { person: "Sam" }]]) });
  expect(shown("c")!.messages[0]).toBe(opened);
  expect(snapshot()!.target).toBe(opened);
  expect(host.threads[0]!.draft).toEqual({ body: "Half a sen" });
  const saves = asked("save").length;
  await syncKept();
  expect(asked("save")).toHaveLength(saves);
  updateThread(shown("c")!, { draft: { body: "Half a sentence" } });
  await vi.waitFor(() => expect(host.threads[0]!.draft?.body).toBe("Half a sentence"), 3000);
  expect(JSON.stringify(host.asked)).not.toContain("Hello");
});

test("an interrupted chat hides its content and shows the last successful time", async () => {
  host.threads = [kept("c", "Secret"), kept("d", "Still here")];
  startKept();
  await vi.waitFor(() => expect(shown("c")).toBeDefined());
  host.paused = new Set(["c"]);
  await syncKept();
  expect(shown("c")).toBeUndefined();
  expect(shown("d")).toBeDefined();
  expect(snapshot()!.gaps).toEqual([{ chat: chat("c"), at: now, userID: "me", kept: true }]);
  host.fail = "offline";
  await syncKept();
  expect(snapshot()!.problem).toContain("Could not reach Based");
  expect(shown("d")).toBeDefined();
});

test.each([403, 404])("status %i removes everything from the screen and stops asking", async status => {
  host.threads = [kept("c", "Secret")];
  startKept();
  await vi.waitFor(() => expect(shown("c")).toBeDefined());
  host.fail = status;
  await syncKept();
  expect(snapshot()).toMatchObject({ device: "", threads: [] });
  const calls = hostFetch.mock.calls.length;
  document.dispatchEvent(new Event("visibilitychange"));
  await settle();
  expect(hostFetch).toHaveBeenCalledTimes(calls);
});

test("keeping a chat hands over notes and draft, but neither messages nor the access given to this tab", async () => {
  connect("Test Mac", [account]);
  receive(chat("c"), { at: now, cursor: null, messages: [message("c", "1", "Only in this tab")] }, false);
  updateThread(shown("c")!, { localAccess: true, draft: { body: "Mine" }, notes: new Map([["1", { project: "atlas" }]]) });
  await keepChat(shown("c")!);
  expect(shown("c")).toMatchObject({ kept: true, localAccess: false, draft: { body: "Mine" } });
  await vi.waitFor(() => expect(host.threads[0]).toMatchObject({ draft: { body: "Mine" }, notes: [["1", { project: "atlas" }]] }), 3000);
  expect(host.threads[0]!.localAccess).toBe(false);
  expect(host.asked.some(a => a.localAccess)).toBe(false);
  expect(JSON.stringify(host.asked)).not.toContain("Only in this tab");
  // A new choice, made while the chat is kept, does reach the other devices.
  updateThread(shown("c")!, { localAccess: true });
  await vi.waitFor(() => expect(host.threads[0]!.localAccess).toBe(true), 3000);
  await releaseChat(chat("c"), false);
  expect(host.threads).toEqual([]);
  expect(shown("c")?.kept).toBeUndefined();
  expect(shown("c")?.draft).toEqual({ body: "Mine" });
  expect(localStorage.getItem(KEPT_HERE)).toBeNull();
});

test("the view names who sees a chat, and disconnecting leaves the copies on the host", async () => {
  connect("Test Mac", [account, { ...account, accountID: "old", status: "reauth-required" }]);
  receive({ ...chat("c"), unreadCount: 3 }, { at: now, cursor: null, messages: [{ ...message("c", "2", "Mine"), isSender: true }, message("c", "1", "Theirs")] }, false);
  const view = mount(<Beeper />);
  const toggle = () => view.host.querySelector<HTMLElement>("[role=switch], input[type=checkbox]")!;
  try {
    expect(view.text()).toContain("Reconnect this account in Beeper");
    expect(view.text()).toContain("3 unread in Beeper when chosen");
    expect(view.text()).toContain("That does not prove the history is complete.");
    expect(view.text()).toContain("Not shown there. Allowing it applies to this tab only.");
    press("Allow local access");
    expect(view.text()).toContain("Shown next to your main chat in this tab only.");
    expect(view.text()).toContain("main chat access starts off again");
    expect(hostFetch).not.toHaveBeenCalled();
    toggle().click();
    await vi.waitFor(() => expect(shown("c")?.kept).toBe(true));
    await settle();
    expect(view.text()).toContain("Not shown there. Allowing it applies to every device that shows your kept chats.");
    press("Disconnect");
    press("Disconnect", "question");
    await vi.waitFor(() => expect(snapshot()).toMatchObject({ device: "", threads: [] }));
    await settle();
    expect(host.threads.map(t => t.chat.id)).toEqual(["c"]);
    expect([...asked("drop"), ...asked("dropAll")]).toEqual([]);
    expect(localStorage.getItem(KEPT_HERE)).toBeNull();
    expect(view.text()).toContain("1 chat is kept there. This device does not show it.");
    press("Show on this device");
    await vi.waitFor(() => expect(shown("c")?.kept).toBe(true));
  } finally { view.unmount(); }
});

test("the owner finds and deletes copies from a device that shows none of them", async () => {
  host.threads = [kept("c", "First secret"), kept("d", "Second secret", { chat: { ...chat("d"), title: "Kim" } })];
  const view = mount(<Beeper />);
  try {
    expect(hostFetch).not.toHaveBeenCalled();
    press("List copies");
    await vi.waitFor(() => expect(view.text()).toContain("Example · work · Kim"));
    expect(view.text()).not.toContain("secret");
    expect(host.asked).toEqual([{ do: "inventory" }]);
    expect(snapshot()!.threads).toEqual([]);
    expect(localStorage.getItem(KEPT_HERE)).toBeNull();
    press("Delete copy · Example · work · Kim");
    expect(view.text()).toContain("Delete the copy of Example · work · Kim?");
    expect(asked("drop")).toEqual([]);
    press("Delete copy", "question");
    await vi.waitFor(() => expect(view.text()).toContain("Copy deleted."));
    expect(asked("drop")).toEqual([{ do: "drop", accountID: "work", chatID: "d", userID: "me" }]);
    expect(host.threads.map(t => t.chat.id)).toEqual(["c"]);
    await settle();
    press("Delete all copies");
    press("Delete all copies", "question");
    await vi.waitFor(() => expect(view.text()).toContain("All copies deleted."));
    expect(host.threads).toEqual([]);
  } finally { view.unmount(); }
});

test("a failed deletion is never reported as done", async () => {
  host.threads = [kept("c", "Secret")];
  const view = mount(<Beeper />);
  try {
    press("List copies");
    await vi.waitFor(() => expect(view.text()).toContain("Example · work · Sam"));
    host.fail = 503;
    press("Delete all copies");
    press("Delete all copies", "question");
    await vi.waitFor(() => expect(view.text()).toContain("Denied"));
    expect(view.text()).not.toContain("All copies deleted.");
    expect(view.text()).toContain("Example · work · Sam");
    await settle();
    // The host answers, but could not finish the job on its disk.
    Object.assign(host, { fail: undefined, problem: "The copy may come back after a restart." });
    press("Delete all copies");
    press("Delete all copies", "question");
    await vi.waitFor(() => expect(view.text()).toContain("The copy may come back after a restart."));
    expect(view.text()).not.toContain("All copies deleted.");
  } finally { view.unmount(); }
});

test("removing one kept chat leaves the others on the host and on screen", async () => {
  host.threads = [kept("c", "Gone"), kept("d", "Stays")];
  startKept();
  await vi.waitFor(() => expect(shown("c")).toBeDefined());
  await releaseChat(chat("c"), true);
  expect(snapshot()!.threads.map(t => threadKey(t.chat))).toEqual([threadKey(chat("d"))]);
  expect(host.threads.map(t => t.chat.id)).toEqual(["d"]);
  expect(localStorage.getItem(KEPT_HERE)).not.toBeNull();
});
