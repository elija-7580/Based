// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mount, settle } from "../shell/testDom.js";
import { Beeper } from "./Beeper.js";
import { keepChat, releaseChat, startKept, syncKept } from "./kept.js";
import { applyPatch, packThread, threadKey, unpackThread, type Account, type Chat, type KeptPatch, type KeptThread, type Message } from "./model.js";
import { connect, disconnect, focusMessage, KEPT_HERE, receive, snapshot, updateThread, useBeeper } from "./session.js";

const shell = vi.hoisted(() => ({ guest: false, changes: new Set<() => void>() }));
vi.mock("../shell/guest.js", () => ({ isGuest: () => shell.guest }));
vi.mock("../mail/store.js", () => ({ serverAccess: async () => ({ url: "https://based.test", token: "fixture" }) }));
vi.mock("../shell/storage.js", () => ({ syncConfig: { get: () => undefined, subscribe: (fn: () => void) => {
  shell.changes.add(fn);
  return () => { shell.changes.delete(fn); };
} } }));

// Fictional chats. The fake host keeps what the real one would and answers through JSON like it.
const now = Date.parse("2026-12-30T12:30:00Z");
const account: Account = { accountID: "work", network: "Example", status: "connected", user: { id: "me", fullName: "Alex" } };
const chat = (id: string): Chat => ({ accountID: "work", network: "Example", id, title: "Sam", type: "single" });
const message = (chatID: string, id: string, text: string): Message => ({
  accountID: "work", chatID, id, senderID: "sam", senderName: "Sam", isSender: false, text, timestamp: `2026-12-30T12:0${id}:00Z`,
});
const kept = (id: string, text: string, more: Partial<KeptThread> = {}): KeptThread => ({
  chat: chat(id), userID: "me", at: now, cursor: null, changes: [], notes: [], decisions: [], messages: [message(id, "1", text)], ...more,
});
type Ask = KeptPatch & { do: string; accountID?: string; chatID?: string; chat?: Chat };
const host = { threads: [] as KeptThread[], problem: undefined as string | undefined, fail: undefined as number | "offline" | undefined, asked: [] as Ask[] };
const paused = ({ chat: source, userID, at }: KeptThread): KeptThread =>
  ({ chat: source, userID, at, messages: [], cursor: null, changes: [], notes: [], decisions: [], paused: true });

function answer(ask: Ask): object {
  const at = (t: KeptThread) => t.chat.accountID === ask.accountID && t.chat.id === ask.chatID;
  switch (ask.do) {
    case "list": return { at: now, threads: host.threads, problem: host.problem };
    case "keep": {
      const thread = kept(ask.chat!.id, "From the host", { localAccess: ask.localAccess });
      host.threads = [...host.threads, thread];
      return { thread };
    }
    case "save": host.threads = host.threads.map(t => at(t) ? packThread(applyPatch(unpackThread(t), ask), t.userID) : t); break;
    case "drop": host.threads = ask.chatID ? host.threads.filter(t => !at(t)) : []; break;
    default: return { thread: host.threads.find(at) };
  }
  return { kept: host.threads.length };
}
const fetch = vi.fn(async (_url: string, init: RequestInit) => {
  const ask = JSON.parse(String(init.body)) as Ask;
  host.asked.push(ask);
  if (host.fail === "offline") throw new TypeError("offline");
  return host.fail ? Response.json({ error: "Denied" }, { status: host.fail }) : Response.json({ device: "Test Mac", ...answer(ask) });
});
const asked = (what: string) => host.asked.filter(a => a.do === what);
const shown = (id: string) => snapshot()?.threads.find(t => t.chat.id === id);
const restart = () => { for (const change of shell.changes) change(); };

function Probe() {
  return <p>{useBeeper()?.threads.map(t => t.messages.map(m => m.text).join()).join()}</p>;
}

beforeEach(() => {
  localStorage.clear();
  Object.assign(host, { threads: [], problem: undefined, fail: undefined, asked: [] });
  fetch.mockClear();
  vi.stubGlobal("fetch", fetch);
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
  expect(fetch).not.toHaveBeenCalled();
  localStorage.setItem(KEPT_HERE, "1");
  const view = mount(<Probe />);
  try {
    await vi.waitFor(() => expect(view.text()).toContain("Back again"));
    expect(fetch.mock.calls.every(([url]) => url === "https://based.test/beeper/v1/kept")).toBe(true);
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
  host.threads = [paused(host.threads[0]!), host.threads[1]!];
  await syncKept();
  expect(shown("c")).toBeUndefined();
  expect(shown("d")).toBeDefined();
  expect(snapshot()!.gaps).toEqual([{ chat: chat("c"), at: now, kept: true }]);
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
  const calls = fetch.mock.calls.length;
  document.dispatchEvent(new Event("visibilitychange"));
  await settle();
  expect(fetch).toHaveBeenCalledTimes(calls);
});

test("another owner or server never sees the chats of the one before", async () => {
  host.threads = [kept("c", "Secret")];
  startKept();
  await vi.waitFor(() => expect(shown("c")).toBeDefined());
  host.threads = [];
  restart();
  expect(snapshot()?.threads ?? []).toEqual([]);
  await settle();
  expect(snapshot()?.threads ?? []).toEqual([]);
});

test("keeping a chat sends no message and hands over notes, draft and local access", async () => {
  connect("Test Mac", [account]);
  receive(chat("c"), { at: now, cursor: null, messages: [message("c", "1", "Only in this tab")] }, false);
  updateThread(shown("c")!, { localAccess: true, draft: { body: "Mine" }, notes: new Map([["1", { project: "atlas" }]]) });
  await keepChat(shown("c")!);
  expect(shown("c")).toMatchObject({ kept: true, localAccess: true, draft: { body: "Mine" } });
  await vi.waitFor(() => expect(host.threads[0]).toMatchObject({ draft: { body: "Mine" }, notes: [["1", { project: "atlas" }]] }), 3000);
  expect(JSON.stringify(host.asked)).not.toContain("Only in this tab");
  await releaseChat(chat("c"), false);
  expect(host.threads).toEqual([]);
  expect(shown("c")?.kept).toBeUndefined();
  expect(shown("c")?.draft).toEqual({ body: "Mine" });
  expect(localStorage.getItem(KEPT_HERE)).toBeNull();
});

test("the view turns keeping on and asks before it deletes kept chats", async () => {
  connect("Test Mac", [account, { ...account, accountID: "old", status: "reauth-required" }]);
  receive({ ...chat("c"), unreadCount: 3 }, { at: now, cursor: null, messages: [{ ...message("c", "2", "Mine"), isSender: true }, message("c", "1", "Theirs")] }, false);
  const view = mount(<Beeper />);
  const toggle = () => view.host.querySelector<HTMLElement>("[role=switch], input[type=checkbox]")!;
  try {
    expect(view.text()).toContain("Reconnect this account in Beeper");
    expect(view.text()).toContain("3 unread in Beeper when chosen");
    expect(view.text()).toContain("That does not prove the history is complete.");
    expect(fetch).not.toHaveBeenCalled();
    toggle().click();
    await vi.waitFor(() => expect(shown("c")?.kept).toBe(true));
    await settle();
    view.press("Disconnect");
    await settle();
    expect(asked("drop")).toEqual([]);
    expect(view.text()).toContain("Nothing changes in Beeper.");
    view.press("Delete and disconnect");
    await vi.waitFor(() => expect(asked("drop")).toEqual([{ do: "drop" }]));
    await settle();
    expect(host.threads).toEqual([]);
    expect(snapshot()).toMatchObject({ device: "", threads: [] });
    expect(new Set(host.asked.map(a => a.do))).toEqual(new Set(["keep", "list", "drop"]));
  } finally { view.unmount(); }
});

test("removing one kept chat leaves the others on the host and on screen", async () => {
  host.threads = [kept("c", "Gone"), kept("d", "Stays")];
  startKept();
  await vi.waitFor(() => expect(shown("c")).toBeDefined());
  await releaseChat(chat("c"), true);
  expect(snapshot()!.threads.map(t => threadKey(t.chat))).toEqual([threadKey(chat("d"))]);
  expect(host.threads.map(t => t.chat.id)).toEqual(["d"]);
  expect(localStorage.getItem(KEPT_HERE)).toBe("1");
});
