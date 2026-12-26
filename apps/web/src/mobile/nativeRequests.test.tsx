// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RequestState, Review } from "../inbox/approval.js";
import type { StoreClient } from "../worker/client.js";
import { NativeChatRequests } from "./NativeChatRequests.js";
import type { NativeAsked } from "./nativeScreens.js";

const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: { act(part: string, name: string, ...values: unknown[]): unknown } };
const open = (id: string, tool = "trash_page"): RequestState =>
  ({ id, title: id, status: "needsYou", review: { id, tool, input: { id: "p" + id }, revision: "r" } as unknown as Review, page: { title: id, place: "", state: "open" as const } });
let root: Root, rows: RequestState[], state: object, tell: () => void, sent: NativeAsked | undefined;
const reviewed: string[] = [], waits: (number | undefined)[] = [];
const client = {
  subscribe: (l: () => void) => { tell = l; return () => undefined; }, getState: () => state,
  agents: (q: { op: string; id?: string; ok?: boolean }) => {
    if (q.op === "requests") return Promise.resolve(rows);
    if (q.op === "reviewRequest") { reviewed.push(q.id + ":" + q.ok); rows = rows.map((r) => (r.id === q.id ? { id: r.id, title: r.title, status: "done" } : r)); }
    return Promise.resolve(undefined);
  },
} as unknown as StoreClient;

beforeEach(() => {
  reviewed.length = waits.length = 0;
  state = { agents: {}, outline: [], status: { state: "ready" } };
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: (m: { part?: string; model?: { turns: NativeAsked[] } | null }) => { if (m.part === "asked") { sent = m.model?.turns[0]; waits.push(sent?.waits); } return Promise.resolve(); } } } };
  root = createRoot(document.createElement("div"));
});
afterEach(() => { root.unmount(); });
const show = () => flushSync(() => root.render(<NativeChatRequests client={client} page="main" chat="c" turns={[{ turn: "c/t", ids: ["a", "b", "x", "y", "z", "v", "w"], live: false }]} />));

it("Eine Sammelantwort gilt nur für das, was dastand, und meldet sich, wenn alles beantwortet ist", async () => {
  rows = [open("a"), open("b")];
  show();
  await vi.waitFor(() => expect(sent?.pages?.off).toBe(true));
  expect(await shell.basedScreens.act("asked", "decide", "c/t", sent!.pages!.key, true), "kurz nach dem Erscheinen").toBeNull();
  await vi.waitFor(() => expect(sent?.pages?.off).toBeUndefined(), 3000);
  expect(sent!.waits).toBe(2);
  expect(await shell.basedScreens.act("asked", "decide", "c/t", "[]", true), "ein anderer Stand").toBeNull();
  expect(reviewed).toEqual([]);
  const first = shell.basedScreens.act("asked", "decide", "c/t", sent!.pages!.key, true);
  void shell.basedScreens.act("asked", "decide", "c/t", sent!.pages!.key, false);
  expect(await first).toBe(true);
  expect(reviewed, "der zweite Tipp zählt nicht").toEqual(["a:true", "b:true"]);
});

it("Zählt, was zu entscheiden ist: eine mehr, wenn eine dazukommt, gleich viele beim Aufklappen", async () => {
  rows = [..."xyzvw"].map((id) => open(id, "delete_forever"));
  show();
  await vi.waitFor(() => expect(sent?.waits).toBe(5));
  expect(sent!.asks).toHaveLength(3);
  waits.length = 0;
  shell.basedScreens.act("asked", "more", "c/t");
  await vi.waitFor(() => expect(sent?.asks).toHaveLength(5));
  expect(new Set(waits)).toEqual(new Set([5]));
  rows = [...rows, open("a", "delete_forever")];
  state = { ...state, agents: {} };
  flushSync(tell);
  await vi.waitFor(() => expect(sent?.waits).toBe(6));
  expect(sent!.asks).toHaveLength(6);
});
