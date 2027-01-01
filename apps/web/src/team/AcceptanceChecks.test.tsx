// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createPage, MemoryPersistence, renamePage, WorkspaceStore } from "@based/core";
import type { AgentSnapshot } from "@based/brain";
import { expect, it, vi } from "vitest";
import { flushSync } from "react-dom";
import { mount } from "../shell/testDom.js";
import type { PageReplica, ShellState, StoreClient } from "../worker/client.js";
import { AcceptanceChecks } from "./AcceptanceChecks.js";
import { manualChecks, pageRevision, type ManualCheck } from "./acceptanceEvidence.js";

const guest = vi.hoisted(() => ({ value: false }));
vi.mock("../shell/guest.js", () => ({ isGuest: () => guest.value }));

function fixture() {
  const snapshot: AgentSnapshot = {
    tasks: [], schedules: [], spentEUR: 0, projects: [],
    main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" } },
    plans: [{ id: "p", name: "Launch", createdAt: 1, updatedAt: 2, data: {
      v: 1, status: "started", createdAt: 1, nodes: [{ id: "n", title: "Test", runID: "r", acceptance: ["Build", "Browser", "Phone"] }],
    } }],
    runs: [{ id: "r", name: "Launch test", createdAt: 1, updatedAt: 2, data: {
      v: 1, kind: "subagent", status: "done", agentID: "a", planID: "p", planNodeID: "n", title: "Test",
      startedAt: 2, endedAt: 3, costEUR: 0, usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 },
      result: "All checks passed!", evidence: { passed: true },
    } }],
  };
  const state: ShellState = { ready: true, titles: new Map(), outline: undefined, agents: snapshot,
    status: { state: "local", persistent: true, canUndo: false, canRedo: false } };
  const client = { getState: () => state, subscribe: () => () => undefined } as unknown as StoreClient;
  return { client, state, run: snapshot.runs[0]!.data, plan: snapshot.plans![0]!.data, book: manualChecks(client) };
}
const review: ManualCheck = { source: "manual", verdict: "confirmed", note: "Ran build locally", artifact: "commit", revision: "a".repeat(40) };

it("keeps execution separate and rejects late checks for an earlier output, even on the same run", () => {
  const { book, run } = fixture();
  const original = book.read("p");
  expect(original.map(c => c.status)).toEqual(["unchecked", "unchecked", "unchecked"]);
  expect(book.record(original[0]!, review)).toBe(true);
  expect(book.record(original[1]!, { ...review, verdict: "failed", note: "Safari clips the button" })).toBe(true);
  expect(book.read("p", "r").map(c => c.status)).toEqual(["confirmed", "failed", "unchecked"]);
  expect(book.read("p")[0]!.receipt).toMatchObject({ runID: "r", criterionID: original[0]!.id, source: "manual", checkedAt: expect.any(Number), version: original[0]!.version });
  run.result = "Second version";
  expect(book.record(original[2]!, review)).toBe(false);
  const updated = book.read("p");
  expect(updated.map(c => c.status)).toEqual(["stale", "stale", "unchecked"]);
  expect(book.record(updated[1]!, { ...review, artifact: "document", revision: "Proposal v2" })).toBe(true);
  expect(book.read("p").map(c => c.status)).toEqual(["stale", "confirmed", "unchecked"]);
  run.retryCount = 1;
  expect(book.read("p")[1]!.status).toBe("stale");
});

it("keeps IDs stable on reorder and rejects blank notes, short SHAs and conflicting manual reviews", () => {
  const { plan, book } = fixture();
  const before = book.read("p")[0]!;
  expect(book.record(before, { ...review, note: " " })).toBe(false);
  expect(book.record(before, { ...review, revision: "deadbee" })).toBe(false);
  expect(book.record(before, { ...review, source: "model" } as unknown as ManualCheck)).toBe(false);
  expect(book.record(before, review)).toBe(true);
  expect(book.record(before, { ...review, verdict: "failed" })).toBe(false);
  plan.nodes[0]!.acceptance = ["Phone", "Build", "Browser v2"];
  expect(book.read("p")[1]).toMatchObject({ id: before.id, status: "confirmed" });
  expect(book.read("p")[2]!.status).toBe("unchecked");
  delete plan.nodes[0]!.acceptance;
  expect(book.read("p")).toEqual([]);
});

it("requires the same live client, run, project, plan, writable state and non-guest access", () => {
  const { book, state, run } = fixture();
  const shown = book.read("p")[0]!;
  guest.value = true;
  try {
    expect(book.read("p")).toEqual([]);
    expect(book.record(shown, review)).toBe(false);
  } finally { guest.value = false; }
  state.status.state = "readonly";
  expect(book.record(shown, review)).toBe(false);
  state.status.state = "local";
  expect(book.record(shown, review)).toBe(true);
  expect(fixture().book.read("p")[0]!.receipt).toBeUndefined();
  run.projectID = "elsewhere";
  expect(book.read("p")).toEqual([]);
  delete run.projectID;
  run.planNodeID = "wrong";
  expect(book.read("p")).toEqual([]);
});

it("shows one session summary in both plan and run and opens the actual review note", () => {
  const { client, book } = fixture();
  const view = mount(<><AcceptanceChecks client={client} planID="p" /><AcceptanceChecks client={client} planID="p" runID="r" /></>);
  try {
    const sections = view.host.querySelectorAll<HTMLElement>("[data-testid=manual-checks]");
    expect(sections.length).toBe(2);
    expect(sections[0]!.textContent).toContain("3 unchecked");
    flushSync(() => { book.record(book.read("p")[0]!, review); });
    expect(sections[0]!.textContent).toContain("1 confirmed · 2 unchecked");
    expect(sections[0]!.textContent).toBe(sections[1]!.textContent);
    flushSync(() => sections[1]!.querySelector("button")!.click());
    flushSync(() => sections[1]!.querySelectorAll("button")[1]!.click());
    expect(view.text()).toContain(review.note);
    expect(view.text()).toContain("Reloading clears it");
  } finally { view.unmount(); }
});

it("invalidates changed step instructions and preserves earlier evidence for just that criterion", () => {
  const { book, client, plan } = fixture();
  const first = book.read("p")[0]!;
  expect(book.record(first, review)).toBe(true);
  plan.nodes[0]!.instructions = "Build for the phone";
  const updated = book.read("p")[0]!;
  expect(updated.status).toBe("stale");
  expect(book.record(updated, { ...review, verdict: "failed", note: "Phone build failed" })).toBe(true);
  expect(book.read("p")[1]!.previous).toEqual([]);
  const view = mount(<AcceptanceChecks client={client} planID="p" />);
  try {
    const section = view.host.querySelector("[data-testid=manual-checks]")!;
    flushSync(() => section.querySelector("button")!.click());
    flushSync(() => section.querySelectorAll("button")[1]!.click());
    expect(view.text()).toContain("Phone build failed");
    expect(view.text()).not.toContain(review.note);
    view.press("Show earlier checks");
    expect(view.text()).toContain("Previous version");
    expect(view.text()).toContain(review.note);
  } finally { view.unmount(); }
});

it("tracks the selected Based page and expires only its criterion after an edit, even on a late confirmation", () => {
  const { book, state } = fixture();
  const store = new WorkspaceStore({ node: "one", persistence: new MemoryPersistence() });
  const pageID = createPage(store, { title: "Original" });
  state.titles = new Map([[pageID, "Original"]]);
  const release = vi.fn();
  const page = { pageID, store, hold: () => release } as unknown as PageReplica;
  const check = { ...review, artifact: "page" as const, revision: pageRevision(page) };
  const [first, second, third] = book.read("p");
  expect(book.record(first!, check, page)).toBe(true);
  expect(book.record(second!, review)).toBe(true);
  renamePage(store, pageID, "Updated");
  expect(book.read("p").map(c => c.status)).toEqual(["stale", "confirmed", "unchecked"]);
  expect(release).toHaveBeenCalledOnce();
  expect(book.record(third!, check, page)).toBe(false);
  expect(book.record(book.read("p")[0]!, { ...check, revision: pageRevision(page) }, page)).toBe(true);
});

it("hides revoked page evidence including history and rejects a late result with identical text", () => {
  const { book, state } = fixture();
  const store = new WorkspaceStore({ node: "one", persistence: new MemoryPersistence() });
  const pageID = createPage(store, { title: "Original" });
  state.titles = new Map([[pageID, "Original"]]);
  const page = { pageID, store, hold: () => () => {} } as unknown as PageReplica;
  const check = { ...review, artifact: "page" as const, revision: pageRevision(page), note: "Restricted observation" };
  const [first, second, pending] = book.read("p");
  expect(book.record(first!, check, page)).toBe(true);
  expect(book.record(second!, check, page)).toBe(true);
  expect(book.record(book.read("p")[1]!, review)).toBe(true);
  state.titles = new Map();
  expect(book.read("p").map(c => c.status)).toEqual(["unchecked", "confirmed", "unchecked"]);
  expect(JSON.stringify(book.read("p"))).not.toContain(check.note);
  state.agents!.runs[0]!.updatedAt++;
  expect(book.read("p")[1]!.status).toBe("stale");
  expect(book.record(pending!, review)).toBe(false);
});
