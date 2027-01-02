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
