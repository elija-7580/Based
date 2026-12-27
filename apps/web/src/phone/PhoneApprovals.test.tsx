// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import type { AgentSnapshot } from "@based/brain";
import type { HomeItem } from "@based/brain/home";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NativeApproval } from "../mobile/nativeScreens.js";
import type { StoreClient } from "../worker/client.js";
import { PhoneApprovals } from "./PhoneApprovals.js";

const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: { act(part: string, name: string, ...values: unknown[]): unknown } };
const args = JSON.stringify({ id: "p1" });
const run = { id: "r1", name: "Trash page", data: { kind: "request", status: "needsYou", title: "Trash page", approval: { callID: "c1", name: "trash_page", arguments: args } } };
const snap = { runs: [run], agents: [], projects: [], tasks: [], main: { permissions: { rules: [] } } } as unknown as AgentSnapshot;
const item = { key: "k1", kind: "approval", group: "needs", title: "Trash page", atMs: 0, canDone: false, runID: "r1", needs: { kind: "approval", id: "a", runID: "r1", callID: "c1", title: "Trash page", tool: "trash_page", args } } as unknown as HomeItem;
let root: Root, sent: NativeApproval | undefined, status: string | undefined, loads: number, broken: boolean, opened: number;
const client = {
  subscribe: () => () => {}, getState: () => ({ outline: [], status: { state: "ready" } }),
  agents: (q: { op: string }) => {
    if (q.op === "pendingReviews") { loads += 1; if (broken) return Promise.reject(new Error("Offline")); return Promise.resolve([{ id: "r1", tool: "trash_page", app: "Claude", details: args, revision: "v1", effect: "Moves it to the trash." }]); }
    return Promise.resolve(q.op === "reviewRequest" ? status : undefined);
  },
} as unknown as StoreClient;

beforeEach(() => {
  loads = 0;
  opened = 0;
  broken = false;
  sent = undefined;
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: (m: { part?: string; model?: NativeApproval | null }) => { if (m.part === "approval") sent = m.model ?? undefined; return Promise.resolve(); } } } };
  root = createRoot(document.createElement("div"));
  flushSync(() => root.render(<PhoneApprovals client={client} snap={snap} items={[item]} approvals={[]} writable onOpen={() => { opened += 1; }} onAll={() => {}} />));
});
afterEach(() => { vi.useRealTimers(); flushSync(() => root.unmount()); });
const answer = async (allow: boolean) => {
  await vi.waitFor(() => expect(sent).toMatchObject({ busy: false, decide: true }));
  void shell.basedScreens.act("approval", "answer", sent!.key, allow, false);
};

it.each([[true, "done"], [true, "queued"], [false, "cancelled"]])("angenommen (%s, %s): Die Karte geht", async (allow, said) => {
  status = said;
  await answer(allow);
  await vi.waitFor(() => expect(sent).toBeUndefined());
});

it.each([[true, "failed"], [true, "cancelled"], [true, "needsYou"], [true, undefined], [false, "done"], [false, undefined]])("nicht belegt (%s, %s): Die Karte bleibt und wird neu geladen", async (allow, said) => {
  status = said;
  await answer(allow);
  await vi.waitFor(() => expect(sent?.error).toBe("Could not confirm this. Read it again before you decide."));
  await vi.waitFor(() => expect(loads).toBeGreaterThan(1));
});

const again = () => { flushSync(() => root.render(<PhoneApprovals client={client} snap={{ ...snap }} items={[item]} approvals={[]} writable onOpen={() => { opened += 1; }} onAll={() => {}} />)); };

it("nicht zu laden: kein Kreis, keine Entscheidung über die Fassung davor, und es versucht sich selbst wieder", async () => {
  await vi.waitFor(() => expect(sent).toMatchObject({ busy: false, decide: true }));
  const key = sent!.key;
  vi.useFakeTimers({ shouldAdvanceTime: true });
  broken = true;
  status = "done";
  again();
  await vi.waitFor(() => expect(sent).toMatchObject({ busy: false, hold: true, error: "Could not load this request. Check your connection." }));
  void shell.basedScreens.act("approval", "answer", key, true, false);
  void shell.basedScreens.act("approval", "answer", key, false, false);
  broken = false;
  await vi.advanceTimersByTimeAsync(5100);
  await vi.waitFor(() => expect(sent).toMatchObject({ busy: false, error: "" }));
  expect(sent!.hold).toBeUndefined();
});

it("„Open“ gilt nur der Karte, auf der es stand", async () => {
  await vi.waitFor(() => expect(sent).toMatchObject({ busy: false }));
  shell.basedScreens.act("approval", "open", "k0|c0|v0");
  expect(opened).toBe(0);
  shell.basedScreens.act("approval", "open", sent!.key);
  expect(opened).toBe(1);
});
