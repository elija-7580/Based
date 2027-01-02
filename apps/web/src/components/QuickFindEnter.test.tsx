// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Enter vor den Treffern: ein Treffer öffnet sich, sobald er da ist. Ein Auftrag an den Agenten startet nie von selbst.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { ShellState, StoreClient } from "../worker/client.js";
import { setDynamicCommands } from "../shell/sidebarNav.js";
import { connect, disconnect, receive } from "../messenger/session.js";
import { recordPick } from "../shell/searchHabits.js";
import type { SearchResult } from "../worker/protocol.js";
import { QuickFind } from "./QuickFind.js";

vi.mock("../shell/ai.js", async (load) => ({ ...(await load<object>()), aiSetting: { get: () => true, subscribe: () => () => undefined } }));

const contacts = vi.hoisted(() => ({ rows: undefined as Promise<Map<string, unknown>> | undefined, found: undefined as Promise<unknown[]> | undefined }));
vi.mock("../shell/objectDirectory.js", async (load) => {
  const all = await load<typeof import("../shell/objectDirectory.js")>();
  return { ...all, contactRows: (...a: Parameters<typeof all.contactRows>) => contacts.rows ?? all.contactRows(...a), objectDirectory: () => ({ search: () => contacts.found ?? Promise.resolve([]) }) };
});

const run = async (hits: unknown[], commands?: () => { id: string; label: string; keywords: string[] }[], desktop = false, query = "prepare quarterly numbers") => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  setDynamicCommands((q) => commands?.() ?? [{ id: `team.hand:${q}`, label: `Hand to the main agent: ${q}`, keywords: [] }]);
  let answer: (h: unknown) => void = () => undefined;
  const wait = new Promise((r) => { answer = r; });
  let state = { ready: true, titles: new Map(), status: { state: "ready" } } as unknown as ShellState;
  const heard = new Set<() => void>();
  const client = new Proxy({}, { get: (_, k) => k === "getState" ? () => state : k === "subscribe" ? (f: () => void) => { heard.add(f); return () => { heard.delete(f); }; } : k === "searchChats" ? async () => [] : typeof k === "string" && /find|search/i.test(k) ? () => wait : async () => undefined }) as unknown as StoreClient;
  const onOpen = vi.fn(), onCommand = vi.fn();
  const host = document.body.appendChild(document.createElement("main"));
  const root = createRoot(host);
  await act(async () => root.render(<QuickFind {...(desktop ? { desktop, objects: {} as never } : {})} client={client} titles={state.titles} recent={[]} onOpen={onOpen} onClose={() => undefined} onCommand={onCommand} />));
  const input = document.querySelector<HTMLInputElement>("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const enter = () => act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await enter();
  await act(async () => { answer({ hits }); await new Promise((r) => setTimeout(r, 50)); });
  const change = (next: Partial<ShellState>) => act(async () => { state = { ...state, ...next }; for (const f of [...heard]) f(); });
  return { onOpen, onCommand, enter, change, text: () => document.body.textContent, done: async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); } };
};

it("ohne Treffer bleibt der Auftrag stehen, bis man ihn selbst wählt", async () => {
  const t = await run([]);
  expect(t.text()).toContain("Hand to the main agent");
  expect(t.onCommand).not.toHaveBeenCalled();
  await t.enter();
  expect(t.onCommand).toHaveBeenCalledWith("team.hand:prepare quarterly numbers");
  await t.done();
});

it("ein gefundener Treffer öffnet sich wie bisher von selbst", async () => {
  const t = await run([{ pageID: "p1", title: "Prepare quarterly numbers", path: "", kind: "page" }]);
  expect(t.onOpen).toHaveBeenCalledWith("p1", undefined);
  expect(t.onCommand).not.toHaveBeenCalled();
  await t.done();
});

it("ein genauer Treffer markiert im Titel kein ähnliches Wort, ein ungefährer schon (#680)", async () => {
  for (const desktop of [false, true]) {
    const t = await run([
      { pageID: "p1", title: "Pages and writing", path: "", kind: "page", snippet: "Die Säge liegt im Keller" },
      { pageID: "p2", title: "Your page", path: "", kind: "page", approx: true },
    ], () => [], desktop, "Säge");
    const marks = [...document.querySelectorAll('[role="option"]')].map((o) => [...o.querySelectorAll("mark")].map((m) => m.textContent));
    expect(marks).toEqual([["Säge"], ["page"]]);
    await t.done();
  }
});

it("ein neuer Stand der Agenten steht in der offenen Suche sofort unter den Befehlen", async () => {
  let label = "Watch the first run";
  const t = await run([], () => [{ id: "team.watch:r1", label, keywords: [] }]);
  expect(t.text()).toContain("Watch the first run");
  label = "Watch the second run";
  await t.change({ agents: { runs: [] } as unknown as NonNullable<ShellState["agents"]> });
  expect(t.text()).toContain("Watch the second run");
  await t.done();
});

it("rückt ein neuer Treffer davor, öffnet ein wartendes Enter trotzdem die gemeinte Zeile", async () => {
  let known!: (m: Map<string, unknown>) => void, found!: (r: unknown[]) => void;
  contacts.rows = new Promise((r) => { known = r; });
  contacts.found = new Promise((r) => { found = r; });
  const t = await run([{ pageID: "r1", title: "Prepare numbers", path: "", kind: "row" }, { pageID: "r2", title: "Quarterly", path: "", kind: "row" }], () => [], true);
  await t.enter();
  expect(t.onOpen).not.toHaveBeenCalled();
  await act(async () => { found([{ title: "prepare quarterly numbers", noun: "Task", group: "Tasks", link: "based://agent/x1" }]); await new Promise((r) => setTimeout(r, 20)); });
  await act(async () => { known(new Map()); await new Promise((r) => setTimeout(r, 20)); });
  expect(t.onOpen.mock.calls.map((c) => c[0])).toEqual(["r1"]);
  contacts.rows = contacts.found = undefined;
  await t.done();
});

it("opens a local message through Inbox without handing its text or IDs to a command, and removes it on disconnect", async () => {
  const chat = { id: "c", accountID: "work", network: "Example", title: "Sam", type: "single" };
  connect("Test Mac", [{ accountID: "work", user: { id: "me" } }]);
  receive(chat, { at: 1, cursor: null, messages: [{ id: "m", accountID: "work", chatID: "c", senderID: "s",
    timestamp: "2026-12-30T12:00Z", isSender: false, text: "Prepare quarterly numbers" }] }, false);
  const t = await run([], undefined, true);
  try {
    expect(t.text()).toContain("Beeper · Example · work · Sam");
    expect(t.onCommand).toHaveBeenCalledExactlyOnceWith("notifications");
    await act(async () => disconnect());
    expect(t.text()).not.toContain("Beeper · Example");
  } finally { await t.done(); }
});

const page = (pageID: string, title: string) => ({ pageID, title, kind: "page" as const, path: "" });
const earlyPage = page("early", "Early title"), contentPage = page("content", "Full text match");
const searchQuery = "prepare quarterly numbers";

async function progressive(desktop = false, more: object = {}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  setDynamicCommands(q => [{ id: `team.hand:${q}`, label: `Hand to the main agent: ${q}`, keywords: [] }]);
  const requests: { args: Parameters<StoreClient["search"]>; send: (r: Partial<SearchResult>) => void; fail: (e: Error) => void }[] = [];
  const state = { ready: true, titles: new Map(), status: { state: "ready" } } as unknown as ShellState;
  const cancelSearch = vi.fn(), onOpen = vi.fn(), onCommand = vi.fn();
  const client = {
    getState: () => state, subscribe: () => () => undefined, warmSearch: async () => true, cancelSearch,
    searchChats: async () => [],
    search: (...args: Parameters<StoreClient["search"]>) => new Promise<Partial<SearchResult>>((send, fail) => requests.push({ args, send, fail })),
  } as unknown as StoreClient;
  const host = document.body.appendChild(document.createElement("main"));
  const root = createRoot(host);
  const close = async () => { await act(async () => root.unmount()); };
  await act(async () => root.render(<QuickFind {...(desktop ? { desktop, objects: {} as never } : {})} {...more} client={client} titles={state.titles} recent={[]} onOpen={onOpen} onClose={() => root.render(null)} onCommand={onCommand} />));
  const input = host.querySelector("input")!;
  const inputText = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const key = (key: string) => act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  await inputText(searchQuery);
  return {
    requests, inputText, key, onOpen, onCommand, cancelSearch, host,
    send: (i: number, hits: SearchResult["hits"], pending?: true) => act(async () => { requests[i]!.send({ hits, contentPending: pending }); }),
    fail: (i: number) => act(async () => { requests[i]!.fail(new Error("offline")); }),
    text: () => host.textContent,
    active: () => host.querySelector('[aria-selected="true"] strong')?.textContent,
    done: async () => { await close(); host.remove(); vi.unstubAllGlobals(); },
  };
}

it("leere frühe Treffer zeigen weiter die Suche und lösen wartendes Enter erst mit Volltext aus", async () => {
  const t = await progressive();
  try {
    await t.key("Enter");
    await t.send(0, [], true);
    expect(t.text()).toContain("Searching");
    expect(t.text()).not.toContain("No results");
    expect(t.text()).not.toContain("Hand to the main agent");
    expect(t.onOpen).not.toHaveBeenCalled();
    await t.send(1, [contentPage]);
    expect(t.active()).toBe(contentPage.title);
    expect(t.onOpen).toHaveBeenCalledExactlyOnceWith("content", undefined);
    expect(t.onCommand).not.toHaveBeenCalled();
  } finally { await t.done(); }
});

it("ein wartendes Enter öffnet einen schon sichtbaren frühen Treffer", async () => {
  const t = await progressive();
  try {
    await t.key("Enter");
    await t.send(0, [earlyPage], true);
    expect(t.active()).toBe(earlyPage.title);
    expect(t.onOpen).toHaveBeenCalledExactlyOnceWith("early", undefined);
  } finally { await t.done(); }
});

it.each([false, true])("hält die Auswahl beim Wechsel zur vollen Liste (manuell: %s)", async (move) => {
  const t = await progressive();
  const second = page("other", "Other title");
  try {
    await t.send(0, [earlyPage, second], true);
    if (move) await t.key("ArrowDown");
    const selected = move ? second : earlyPage;
    expect(t.active()).toBe(selected.title);
    await t.send(1, [contentPage, selected]);
    expect(t.text()).not.toContain((move ? earlyPage : second).title);
    expect(t.text()).toContain(contentPage.title);
    expect(t.active()).toBe(selected.title);
    await t.key("Enter");
    expect(t.onOpen).toHaveBeenCalledExactlyOnceWith(selected.pageID, undefined);
  } finally { await t.done(); }
});

it("ohne frühe Treffer hält eine Funktion die Auswahl nicht fest: Die gefundene Seite steht oben und ist gewählt", async () => {
  const t = await progressive(false, { create: [] });
  try {
    await t.inputText("starred");
    await t.send(1, [], true);
    expect(t.active()).toBe("Starred files");
    await t.send(2, [contentPage]);
    expect(t.active()).toBe(contentPage.title);
  } finally { await t.done(); }
});

it("sagt unter frühen Treffern, dass der Seitentext noch durchsucht wird, aber nicht für einen Augenblick", async () => {
  vi.useFakeTimers();
  const t = await progressive();
  const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  try {
    await t.send(0, [earlyPage], true);
    await later(100);
    expect(t.text()).not.toContain("Searching page text");
    await later(200);
    // Ganz unten: Über den Treffern schöbe der Satz die Zeile unter dem Zeiger weg.
    expect(t.host.querySelector('[role="listbox"]')!.lastElementChild!.textContent).toBe("Searching page text…");
    expect(t.host.querySelector('[data-testid="qf-head"]')).toBeNull();
    await t.send(1, [earlyPage, contentPage]);
    expect(t.text()).toContain(contentPage.title);
    expect(t.text()).not.toContain("Searching page text");
  } finally { await t.done(); vi.useRealTimers(); }
});

it.each(["query", "filter", "close"])("verwirft ein Volltextergebnis nach %s", async (change) => {
  const t = await progressive();
  try {
    await t.send(0, [earlyPage], true);
    if (change === "query") await t.inputText("something else");
    else if (change === "filter") await act(async () => { t.host.querySelector<HTMLButtonElement>('[aria-label="Title only"]')!.click(); });
    else await t.key("Escape");
    if (change !== "close") await t.send(2, [page("fresh", "Current result")]);
    await t.send(1, [contentPage]);
    expect(t.text()).not.toContain(contentPage.title);
    if (change === "close") expect(t.host.querySelector("dialog")).toBeNull();
    else expect(t.active()).toBe("Current result");
  } finally { await t.done(); }
});

it.each(["failure", "overdue"])("behält frühe Treffer bei %s der Volltextsuche", async (problem) => {
  vi.useFakeTimers();
  const t = await progressive();
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
    await t.send(0, [earlyPage], true);
    if (problem === "failure") await t.fail(1);
    else await act(async () => { await vi.advanceTimersByTimeAsync(2_001); });
    expect(t.active()).toBe(earlyPage.title);
    expect(t.text()).toContain("Couldn’t load all search results");
    expect(t.text()).not.toContain("No results");
    if (problem === "overdue") {
      await t.send(1, [contentPage]);
      expect(t.active()).toBe(contentPage.title);
      expect(t.text()).not.toContain("Couldn’t load");
    }
  } finally { await t.done(); vi.useRealTimers(); }
});

it("zählt Fehlschläge des Volltexts auch dann weiter, wenn frühe Treffer kommen", async () => {
  const t = await progressive();
  const retry = () => act(async () => { [...t.host.querySelectorAll("button")].find((b) => b.textContent === "Retry")!.click(); });
  const advice = "Save any open work, then reload Based.";
  try {
    await t.send(0, [earlyPage], true);
    await t.fail(1);
    expect(t.text()).toContain("Couldn’t load all search results");
    expect(t.text()).not.toContain(advice);
    await retry();
    await t.send(2, [earlyPage], true);
    await t.fail(3);
    expect(t.active()).toBe(earlyPage.title);
    expect(t.text()).toContain(advice);
    await retry();
    await t.send(4, [earlyPage], true);
    await t.send(5, [contentPage]);
    expect(t.text()).not.toContain("Couldn’t load");
    await t.inputText("something else");
    await t.fail(6);
    expect(t.text()).toContain("Couldn’t load all search results");
    expect(t.text()).not.toContain(advice);
  } finally { await t.done(); }
});

it("löst Kontakte auf und nutzt gelernte Treffer in beiden Antworten", async () => {
  recordPick(searchQuery, "page:row");
  const t = await progressive(true);
  try {
    const row = { ...page("row", "Raw row"), kind: "row" as const };
    contacts.rows = Promise.resolve(new Map([["row", { title: "Early contact", noun: "Person", group: "Contacts", link: "based://person/row" }]]));
    await t.send(0, [earlyPage, row], true);
    expect(t.active()).toBe("Early contact");
    contacts.rows = Promise.resolve(new Map([["row", { title: "Resolved contact", noun: "Person", group: "Contacts", link: "based://person/row" }]]));
    await t.send(1, [contentPage, row]);
    expect(t.active()).toBe("Resolved contact");
    expect(t.text()).toContain(contentPage.title);
    expect(t.requests.map(r => [r.args[0], r.args[2]?.early, r.args[2]?.habits?.first, r.args[2]?.habits?.boost?.has("row")])).toEqual([
      [searchQuery, true, "row", true], [searchQuery, undefined, "row", true],
    ]);
  } finally { contacts.rows = undefined; localStorage.clear(); await t.done(); }
});
