// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { it, expect, vi } from "vitest";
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
