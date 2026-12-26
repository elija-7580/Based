// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import type { ChatInfo } from "@based/brain";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { ChatHistoryList, type ChatRowActions } from "./ChatView.js";

const at = (daysAgo: number) => (Date.now() - daysAgo * 86_400_000) / 1000 - 978_307_200;
const chat = (id: string, daysAgo: number) => ({ id, title: id, updatedAt: at(daysAgo) }) as ChatInfo;
const store = (transcripts: string[]) => {
  const state = { agents: { runs: transcripts.map((chatID) => ({ id: "r" + chatID, data: { kind: "sub", chatID } })) } };
  return { subscribe: () => () => undefined, getState: () => state } as unknown as StoreClient;
};
let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  host = document.createElement("main"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { root.unmount(); host.remove(); vi.unstubAllGlobals(); });
const draw = (client: StoreClient, chats: ChatInfo[], current?: string, actions: ChatRowActions = {}) =>
  flushSync(() => root.render(<ChatHistoryList client={client} chats={chats} current={current} onOpen={() => undefined} actions={actions} />));

it("die Suche steht auch da, wenn es nur Mitschriften von Agenten gibt", () => {
  draw(store(["a"]), [chat("a", 0)]);
  expect(host.querySelector('[aria-label="Search chats"]')).toBeTruthy();
});
it("der offene Chat steht in der Liste, auch hinter dem zwölften", () => {
  const client = store([]), many = Array.from({ length: 15 }, (_, i) => chat("chat-" + i, 0));
  draw(client, many, "chat-13");
  expect(host.textContent).toContain("chat-13");
  expect(host.textContent).not.toContain("chat-14");
});
it("wer umbenennt, behält Feld und Getipptes, wenn der Chat unter einen anderen Tag rückt", () => {
  const client = store([]), renaming = { id: "b", save: async () => undefined, close: () => undefined };
  draw(client, [chat("a", 0), chat("b", 3)], undefined, { renaming });
  const field = host.querySelector("input")!;
  draw(client, [chat("b", 0), chat("a", 0)], undefined, { renaming });
  expect(host.querySelector("input")).toBe(field);
});
