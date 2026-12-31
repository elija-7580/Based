// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { it, expect, vi } from "vitest";
import { SYNCED_BUT_INCOMPLETE, syncedButWaiting } from "@based/sync";
import { watchReview } from "./watchReview.js";
import type { ShellState, StoreClient } from "../worker/client.js";

function fixture() {
  const state: ShellState = { ready: true, titles: new Map(), outline: undefined,
    status: { persistent: true, state: "local", canUndo: false, canRedo: false } };
  const request = { id: "internal", revision: "private", question: "Share page?", app: "Studio", tool: "share_page",
    effect: "This shares the page.", preview: "My draft", details: "Recipient" };
  const agents = vi.fn(async action => {
    if (action.op === "snapshot") return { notifications: [] };
    if (action.op === "pendingReviews") return [request];
    return "queued";
  });
  return { state, request, agents, review: watchReview({ agents: async <T>(action: Parameters<StoreClient["agents"]>[0]) => await agents(action) as T, getState: () => state }) };
}

it("keeps the revision on the phone and consumes a ticket before the worker responds", async () => {
  const { review, agents } = fixture();
  const list = await review("list", "");
  const response = JSON.stringify(list);
  expect(response).not.toContain("private");
  expect(response).not.toContain("internal");
  expect(response).toContain("Recipient");
  const ticket = JSON.parse(response).items[0].ticket;
  expect(await Promise.all([review("allow", ticket), review("allow", ticket)])).toEqual([{ status: "queued" }, { status: "expired" }]);
  expect(agents).toHaveBeenLastCalledWith({ op: "reviewRequest", id: "internal", revision: "private", ok: true });
});

it("refuses long, refreshed, expired and read-only requests", async () => {
  const { review, agents, state, request } = fixture();
  const ticket = async () => JSON.parse(JSON.stringify(await review("list", ""))).items[0].ticket;
  const old = await ticket();
  const current = await ticket();
  expect(await review("allow", old)).toEqual({ status: "expired" });
  vi.useFakeTimers();
  try {
    vi.advanceTimersByTime(121000);
    expect(await review("decline", current)).toEqual({ status: "expired" });
  } finally { vi.useRealTimers(); }
  request.details = "x".repeat(1001);
  expect(await ticket()).toBeUndefined();
  state.status.state = "readonly";
  expect(await review("list", "")).toEqual({ status: "unavailable" });
  expect(agents).not.toHaveBeenCalledWith(expect.objectContaining({ op: "reviewRequest" }));
});

it.each(["offline", "error", "syncing"] as const)("shows a preview without a decision while the phone is %s", async stateName => {
  const { review, agents, state } = fixture();
  state.status.state = "synced";
  const ticket = (await review("list", "")).items![0]!.ticket!;
  state.status.state = stateName;
  expect(await review("allow", ticket)).toEqual({ status: "sync" });
  const preview = await review("list", "");
  expect(preview).toMatchObject({ status: "preview", pending: 1, items: [{ title: "Share page?" }] });
  expect(preview.items![0]).not.toHaveProperty("ticket");
  state.status.state = "synced";
  expect(await review("allow", ticket)).toEqual({ status: "expired" });
  expect(agents).not.toHaveBeenCalledWith(expect.objectContaining({ op: "reviewRequest" }));
  const fresh = await review("list", "");
  expect(await review("allow", fresh.items![0]!.ticket!)).toEqual({ status: "queued" });
});

it("invalidates the previous ticket immediately and ignores a late refresh", async () => {
  const { review, agents } = fixture();
  const first = await review("list", "");
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  agents.mockImplementationOnce(async () => { await wait; return { notifications: [] }; });
  const slow = review("list", "");
  expect(await review("decline", first.items![0]!.ticket!)).toEqual({ status: "expired" });
  const latest = await review("list", "");
  release();
  expect(await slow).toEqual({ status: "expired" });
  expect(await review("allow", latest.items![0]!.ticket!)).toEqual({ status: "queued" });
});

it("never authorizes through a server change, incomplete pull or lost storage", async () => {
  const { review, agents, state } = fixture();
  state.status.state = "synced";
  const before = await review("list", "");
  state.status.serverChange = { reason: "address", to: "https://new.example" };
  expect(await review("decline", before.items![0]!.ticket!)).toEqual({ status: "sync" });
  delete state.status.serverChange;
  state.status.arriving = 3;
  expect((await review("list", "")).status).toBe("preview");
  state.status.storageGone = true;
  expect(await review("list", "")).toEqual({ status: "unavailable" });
  expect(agents).not.toHaveBeenCalledWith(expect.objectContaining({ op: "reviewRequest" }));
});

it.each([SYNCED_BUT_INCOMPLETE, syncedButWaiting(1)])("requires a fresh review after a partial round (%s)", async detail => {
  const { review, agents, state } = fixture();
  state.status.state = "synced";
  const before = await review("list", "");
  state.status.detail = `Synced · live (protocol v3) · ${detail}`;
  review.stateChanged();
  delete state.status.detail;
  review.stateChanged();
  expect(await review("allow", before.items![0]!.ticket!)).toEqual({ status: "expired" });
  state.status.detail = detail;
  const partial = await review("list", "");
  expect(partial.status).toBe("preview");
  expect(partial.items![0]).not.toHaveProperty("ticket");
  expect(agents).not.toHaveBeenCalledWith(expect.objectContaining({ op: "reviewRequest" }));
});
