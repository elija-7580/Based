// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// What must not happen to kept chats: a change that reaches the wrong server or person, one chat that holds up
// the others, and text that gets lost without a word.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { later, settle } from "../shell/testDom.js";
import { holdChanges, keepChat, readKept, releaseChat, startKept, syncKept } from "./kept.js";
import { DRAFT_LIMIT, threadKey, type KeptThread } from "./model.js";
import { connect, disconnect, KEPT_HERE, receive, snapshot, updateThread } from "./session.js";
import { account, asked, chat, host, hostFetch, kept, message, now, resetHost } from "./testHost.js";

const HOME = "https://based.test", OTHER = "https://other.test";
/** Longer than the pause after typing before something is saved. */
const TYPED_MS = 600;

const shell = vi.hoisted(() => ({ server: "", config: undefined as object | undefined, changes: new Set<() => void>() }));
vi.mock("../shell/guest.js", () => ({ isGuest: () => false }));
vi.mock("../mail/store.js", () => ({ serverAccess: async () => ({ url: shell.server, token: "fixture" }) }));
vi.mock("../shell/storage.js", () => ({ syncConfig: { get: () => shell.config, subscribe: (fn: () => void) => {
  shell.changes.add(fn);
  return () => { shell.changes.delete(fn); };
} } }));

const shown = (id: string) => snapshot()?.threads.find(t => t.chat.id === id);
const marker = () => localStorage.getItem(KEPT_HERE);
const unsaved = () => [...snapshot()?.unsaved ?? []];
const pause = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
function moveTo(server: string): void {
  Object.assign(shell, { server, config: { server } });
  for (const change of [...shell.changes]) change();
}
async function show(...threads: KeptThread[]): Promise<void> {
  host.threads = threads;
  startKept();
  await vi.waitFor(() => { for (const t of threads) expect(shown(t.chat.id)).toBeDefined(); });
}
function readInTab(id: string, text: string): void {
  connect("Test Mac", [account]);
  receive(chat(id), { at: now, cursor: null, messages: [message(id, "1", text)] }, false);
}

beforeEach(() => {
  localStorage.clear();
  resetHost();
  Object.assign(shell, { server: HOME, config: undefined });
  vi.stubGlobal("fetch", hostFetch);
});
afterEach(async () => {
  localStorage.clear();
  moveTo(HOME);
  disconnect();
  await settle();
  vi.unstubAllGlobals();
});

test("requests that still wait when the connection changes never reach the new server", async () => {
  await show(kept("c", "Secret"), kept("d", "Other"));
  const gate = later<void>();
  host.hold = ask => ask.do === "refresh" ? gate.promise : undefined;
  const ended = Promise.allSettled([readKept(chat("c"), false), releaseChat(chat("d"), true)]);
  await vi.waitFor(() => expect(asked("refresh")).toHaveLength(1));
  Object.assign(host, { reached: [], threads: [] });
  moveTo(OTHER);
  gate.resolve();
  expect(await ended).toMatchObject([
    { status: "rejected", reason: { name: "AbortError" } }, { status: "rejected", reason: { name: "AbortError" } },
  ]);
  await vi.waitFor(() => expect(marker()).toBeNull());
  expect(host.reached).toEqual([{ url: OTHER + "/beeper/v1/kept", what: "list" }]);
  expect(asked("drop")).toEqual([]);
  expect(snapshot()!.threads).toEqual([]);
});

test("text typed just before the connection changes is not sent to the other server", async () => {
  await show(kept("c", "Secret"));
  updateThread(shown("c")!, { draft: { body: "For the first server" } });
  // The other server happens to keep the same chat.
  moveTo(OTHER);
  window.dispatchEvent(new Event("pagehide"));
  await syncKept();
  await pause(TYPED_MS);
  expect(shown("c")).toBeDefined();
  expect(shown("c")!.draft).toBeUndefined();
  expect(asked("save")).toEqual([]);
});

test("closing the page sends what was typed to the server it belongs to", async () => {
  await show(kept("c", "Secret"));
  updateThread(shown("c")!, { draft: { body: "Last words" } });
  window.dispatchEvent(new Event("pagehide"));
  expect(asked("save")).toEqual([{ do: "save", accountID: "work", chatID: "c", userID: "me", draft: { body: "Last words" } }]);
  expect(host.reached.at(-1)).toEqual({ url: HOME + "/beeper/v1/kept", what: "save" });
});

test("another person on the same account does not get the earlier draft, labels or access", async () => {
  await show(kept("c", "Mine", { localAccess: true }));
  updateThread(shown("c")!, { draft: { body: "Written by me" }, notes: new Map([["1", { person: "Sam" }]]) });
  host.threads = [kept("c", "Theirs", { userID: "other" })];
  await syncKept();
  await pause(TYPED_MS);
  expect(shown("c")!.messages.map(m => m.text)).toEqual(["Theirs"]);
  expect(shown("c")!.draft).toBeUndefined();
  expect(shown("c")!.notes?.size ?? 0).toBe(0);
  expect(shown("c")!.localAccess).toBeFalsy();
  expect(asked("save")).toEqual([]);
});

test("loading older messages for someone who no longer uses the account fails and shows the current chat", async () => {
  await show(kept("c", "Mine"));
  host.threads = [kept("c", "Theirs", { userID: "other" })];
  await expect(readKept(chat("c"), true)).rejects.toThrow("This chat is not kept.");
  expect(asked("older")).toMatchObject([{ userID: "me" }]);
  await vi.waitFor(() => expect(shown("c")!.messages.map(m => m.text)).toEqual(["Theirs"]));
});

test("deleting the copy of an earlier person leaves the chat the present one chose", async () => {
  readInTab("c", "Chosen just now");
  updateThread(shown("c")!, { draft: { body: "Mine" } });
  host.threads = [kept("c", "From before", { userID: "old" })];
  await releaseChat(chat("c"), true, "old");
  expect(asked("drop")).toMatchObject([{ userID: "old" }]);
  expect(host.threads).toEqual([]);
  expect(shown("c")).toMatchObject({ draft: { body: "Mine" }, messages: [{ text: "Chosen just now" }] });
});

test("a draft that is too long stays in this tab, says so and holds up nothing else", async () => {
  await show(kept("c", "Hello"), kept("d", "Hi"));
  updateThread(shown("c")!, { draft: { body: "x".repeat(DRAFT_LIMIT + 1) }, notes: new Map([["1", { person: "Sam" }]]) });
  updateThread(shown("d")!, { draft: { body: "Short" } });
  await syncKept();
  expect(host.threads).toMatchObject([{ notes: [["1", { person: "Sam" }]] }, { draft: { body: "Short" } }]);
  expect(host.threads[0]!.draft).toBeUndefined();
  expect(shown("c")!.draft!.body).toHaveLength(DRAFT_LIMIT + 1);
  expect(unsaved()).toEqual([[threadKey(chat("c")), "The draft is longer than 20,000 characters. Shorten it to save it."]]);
  updateThread(shown("c")!, { draft: { body: "Shorter" } });
  await syncKept();
  expect(host.threads[0]!.draft).toEqual({ body: "Shorter" });
  expect(unsaved()).toEqual([]);
});

test("one chat the host refuses to save does not stop the others and is tried again", async () => {
  await show(kept("c", "Hello"), kept("d", "Hi"));
  host.fail = ask => ask.do === "save" && ask.chatID === "c" ? 502 : undefined;
  updateThread(shown("c")!, { draft: { body: "First" } });
  updateThread(shown("d")!, { draft: { body: "Second" } });
  await syncKept();
  expect(host.threads.map(t => t.draft?.body)).toEqual([undefined, "Second"]);
  expect(unsaved()).toEqual([[threadKey(chat("c")), "Denied"]]);
  expect(shown("c")!.draft).toEqual({ body: "First" });
  host.fail = undefined;
  await syncKept();
  expect(host.threads.map(t => t.draft?.body)).toEqual(["First", "Second"]);
  expect(unsaved()).toEqual([]);
});

test("revoked access goes first and alone, and the list counts even if nothing else can be saved", async () => {
  await show(kept("c", "Hello", { localAccess: true }), kept("d", "Removed elsewhere"));
  updateThread(shown("c")!, { localAccess: false, draft: { body: "Mine" } });
  host.threads = host.threads.slice(0, 1);
  host.fail = ask => ask.do === "save" && ask.draft ? 503 : undefined;
  await syncKept();
  expect(shown("d")).toBeUndefined();
  expect(asked("save")[0]).toEqual({ do: "save", accountID: "work", chatID: "c", userID: "me", localAccess: false });
  expect(host.threads[0]!.localAccess).toBe(false);
  expect(shown("c")).toMatchObject({ localAccess: false, draft: { body: "Mine" } });
  expect(unsaved()).toEqual([[threadKey(chat("c")), "Denied"]]);
});

test("revoked access is saved even while the list cannot be read", async () => {
  await show(kept("c", "Hello", { localAccess: true }));
  host.fail = ask => ask.do === "list" ? 503 : undefined;
  updateThread(shown("c")!, { localAccess: false });
  await syncKept();
  expect(host.threads[0]!.localAccess).toBe(false);
  expect(snapshot()!.problem).toBe("Denied");
});

test("text for a chat that is paused before it was saved is kept, sent and back with the chat", async () => {
  await show(kept("c", "Hello"));
  updateThread(shown("c")!, { draft: { body: "Half written" } });
  host.paused = new Set(["c"]);
  host.fail = ask => ask.do === "save" ? "offline" : undefined;
  await syncKept();
  expect(shown("c")).toBeUndefined();
  expect(unsaved().map(([key]) => key)).toEqual([threadKey(chat("c"))]);
  host.fail = undefined;
  await syncKept();
  expect(host.threads[0]!.draft).toEqual({ body: "Half written" });
  expect(unsaved()).toEqual([]);
  host.paused = new Set();
  await syncKept();
  expect(shown("c")!.draft).toEqual({ body: "Half written" });
});

test("a session that starts anew after a read error brings unsaved text back", async () => {
  await show(kept("c", "Hello"));
  updateThread(shown("c")!, { draft: { body: "Not saved yet" } });
  holdChanges();
  disconnect("The connection changed.");
  expect(snapshot()!.threads).toEqual([]);
  await syncKept();
  expect(shown("c")!.draft).toEqual({ body: "Not saved yet" });
  expect(host.threads[0]!.draft).toEqual({ body: "Not saved yet" });
});

test.each([
  ["a problem on the host", { problem: "The stored chats could not be opened." }],
  ["an unreadable store", { unreadable: true }],
])("an empty list because of %s does not end the choice of this device", async (_, state) => {
  Object.assign(host, state);
  localStorage.setItem(KEPT_HERE, "1");
  await syncKept();
  expect(asked("list")).toHaveLength(1);
  expect(marker()).not.toBeNull();
  Object.assign(host, { problem: undefined, unreadable: undefined });
  await syncKept();
  expect(marker()).toBeNull();
});

test("a chat kept without an answer is found again with the next list", async () => {
  readInTab("c", "Only in this tab");
  host.fail = "offline";
  await expect(keepChat(shown("c")!)).rejects.toThrow("Could not reach Based");
  expect(shown("c")!.kept).toBeUndefined();
  expect(marker()).not.toBeNull();
  Object.assign(host, { fail: undefined, threads: [kept("c", "From the host")] });
  await syncKept();
  expect(shown("c")).toMatchObject({ kept: true, messages: [{ text: "From the host" }] });
});

test("an expired sign-in hides everything, but the chats return after signing in again", async () => {
  await show(kept("c", "Secret"));
  host.fail = 401;
  await syncKept();
  expect(snapshot()).toMatchObject({ device: "", threads: [] });
  expect(marker()).not.toBeNull();
  host.fail = undefined;
  await syncKept();
  expect(shown("c")).toBeDefined();
});
