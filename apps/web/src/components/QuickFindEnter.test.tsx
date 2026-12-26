// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Enter vor den Treffern: ein Treffer öffnet sich, sobald er da ist. Ein Auftrag an den Agenten startet nie von selbst.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { ShellState, StoreClient } from "../worker/client.js";
import { setDynamicCommands } from "../shell/sidebarNav.js";
import { QuickFind } from "./QuickFind.js";

vi.mock("../shell/ai.js", async (load) => ({ ...(await load<object>()), aiSetting: { get: () => true, subscribe: () => () => undefined } }));

const run = async (hits: unknown[]) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  setDynamicCommands((q) => [{ id: `team.hand:${q}`, label: `Hand to the main agent: ${q}`, keywords: [] }]);
  let answer: (h: unknown) => void = () => undefined;
  const wait = new Promise((r) => { answer = r; });
  const state = { ready: true, titles: new Map(), status: { state: "ready" } } as unknown as ShellState;
  const client = new Proxy({}, { get: (_, k) => k === "getState" ? () => state : k === "subscribe" ? () => () => undefined : typeof k === "string" && /find|search/i.test(k) ? () => wait : async () => undefined }) as unknown as StoreClient;
  const onOpen = vi.fn(), onCommand = vi.fn();
  const host = document.body.appendChild(document.createElement("main"));
  const root = createRoot(host);
  await act(async () => root.render(<QuickFind client={client} titles={state.titles} recent={[]} onOpen={onOpen} onClose={() => undefined} onCommand={onCommand} />));
  const input = document.querySelector<HTMLInputElement>("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "prepare quarterly numbers");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const enter = () => act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await enter();
  await act(async () => { answer({ hits }); await new Promise((r) => setTimeout(r, 50)); });
  return { onOpen, onCommand, enter, text: () => document.body.textContent, done: async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); } };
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
