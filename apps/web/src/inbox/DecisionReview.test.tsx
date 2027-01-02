// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AgentSnapshot } from "@based/brain";
import { PHONE_LAYOUT_QUERY } from "../phone/usePhoneLayout.js";
import { AreaViewContext } from "../shell/areaView.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { NotificationsScreen } from "./NotificationsScreen.js";
import { ALL_PROJECTS, decisionDeck, projectNames } from "./decisionDeck.js";
import { inboxLines } from "./model.js";
import { inboxSections } from "./nativeInboxList.js";
import { pendingReviews } from "./approval.js";

const runtime = vi.hoisted(() => ({ answer: vi.fn(), approve: vi.fn(), ui: { approvals: [] } }));
vi.mock("../tasks/runtime.js", () => ({ tasksRuntime: () => ({
  getState: () => runtime.ui, subscribe: () => () => undefined, runner: { answer: runtime.answer },
  agents: { approve: runtime.approve, pendingApprovals: [] },
}) }));
vi.mock("./ticker.js", () => ({ inboxTicker: () => ({ tick: async () => undefined }) }));

function questions(): AgentSnapshot {
  const tasks = Array.from({ length: 12 }, (_, i) => ({
    id: "t" + i, title: "Request " + i,
    data: { input: "Request " + i, updatedAt: 100 - i, projectID: "p" + i % 3, state: "question",
      plan: { actions: [{ type: "ask", id: "q" }] }, question: { actionID: "q", text: "Question " + i + "?", options: ["First", "Second"] } },
  }));
  return {
    tasks, projects: [0, 1, 2].map(i => ({ id: "p" + i, name: "Project " + i, data: { status: "active" } })), runs: [],
    notifications: tasks.map(t => ({ id: "n" + t.id, updatedAt: t.data.updatedAt, data: {
      v: 1, kind: "taskQuestion", state: "seen", at: t.data.updatedAt, key: "task:" + t.id,
      title: "Main agent needs your answer", subject: t.title, body: t.data.question.text, target: { type: "task", id: t.id },
    } })),
  } as unknown as AgentSnapshot;
}

const proto = HTMLDialogElement.prototype;
const { showModal, close } = proto;
let root: Root, host: HTMLElement, snap: AgentSnapshot;
const agents = vi.fn(), syncNow = vi.fn();
const state = () => ({ agents: snap, ready: true, titles: new Map(), status: { state: "local" } }) as unknown as ShellState;
const client = { getState: state, agentSnapshot: async () => snap, syncNow, agents, subscribe: () => () => undefined } as unknown as StoreClient;
const render = () => flushSync(() => root.render(<AreaViewContext.Provider value={{ at: "needsYou", go: vi.fn() }}>
  <NotificationsScreen client={client} state={state()} onNavigate={vi.fn()} showSuggestions={false} />
</AreaViewContext.Provider>));
const button = (label: string) => [...document.querySelectorAll("button")].find(b => b.textContent?.trim().startsWith(label));
const click = (label: string) => flushSync(() => button(label)!.click());
const dialog = () => document.querySelector<HTMLElement>("[data-testid=decision-review]")!;
const arm = () => flushSync(() => vi.advanceTimersByTime(501));
// After an awaited update React may start the 500 ms guard a moment later. Keep advancing until it has run.
const armed = (label: string) => vi.waitFor(() => { arm(); expect(button(label)?.disabled).toBe(false); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
  snap = questions();
  vi.resetAllMocks();
});
afterEach(() => {
  root.unmount(); host.remove();
  Object.assign(proto, { showModal, close });
  vi.unstubAllGlobals(); vi.useRealTimers();
});

test("project scope survives grouped status updates and does not widen after its last decision", () => {
  const original = snap.notifications![0]!;
  snap.notifications!.push({ ...original, id: "status", data: { ...original.data, kind: "runFinished", at: 150 } });
  const deck = decisionDeck(snap, "project:p0");
  expect(deck.count).toBe(12);
  expect(deck.cards.map(c => c.row.head.id)).toEqual(["nt0", "nt3", "nt6", "nt9"]);
  snap.notifications = snap.notifications!.filter(n => !deck.cards.some(c => c.row.ids.includes(n.id)));
  expect(decisionDeck(snap, "project:p0").cards).toEqual([]);
  expect(decisionDeck(snap, ALL_PROJECTS).count).toBe(8);
});

test("skip and arrows navigate without writing, new priorities keep the question, edits invalidate drafts, back restores list", () => {
  render();
  const list = host.querySelector<HTMLElement>("[data-testid=notifications-list]")!;
  list.scrollTop = 90;
  click("Review one by one");
  expect(dialog().textContent).toContain("1 of 12");
  click("Next");
  expect(dialog().textContent).toContain("Question 1?");
  click("Previous"); click("Skip");
  expect(dialog().textContent).toContain("Question 1?");
  flushSync(() => dialog().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
  expect(dialog().textContent).toContain("Question 0?");
  click("First");
  const old = button("Confirm answer")!;
  snap = structuredClone(snap);
  snap.notifications![8]!.data.at = 180;
  render();
  expect(dialog().textContent).toContain("Question 0?");
  expect(button("Confirm answer")).toBe(old);
  snap = structuredClone(snap);
  snap.tasks[0]!.data.question!.text = "Changed question?";
  render();
  expect(dialog().textContent).toContain("Changed question?");
  expect(button("Confirm answer")).toBeUndefined();
  old.click();
  click("Review update");
  list.scrollTop = 0;
  click("Back to list");
  expect(list.scrollTop).toBe(90);
  expect(runtime.answer).not.toHaveBeenCalled();
  expect(runtime.approve).not.toHaveBeenCalled();
});

test("an explicit answer is bound to questionAt, parallel replies discard the old button and the end stays empty", async () => {
  snap.notifications = snap.notifications!.slice(0, 3);
  render(); click("Review one by one"); arm();
  runtime.answer.mockImplementation(async () => { snap = { ...snap, notifications: snap.notifications!.slice(1) }; });
  click("First");
  expect(runtime.answer).not.toHaveBeenCalled();
  click("Confirm answer");
  await vi.waitFor(() => expect(dialog().textContent).toContain("Question 1?"));
  expect(runtime.answer).toHaveBeenCalledWith("t0", "First", { questionAt: 100 });
  arm(); click("Second");
  const old = button("Confirm answer")!;
  snap = { ...snap, notifications: snap.notifications!.slice(1) };
  render();
  expect(dialog().textContent).toContain("Question 2?");
  old.click();
  const held = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, repeat: true });
  button("First")!.dispatchEvent(held);
  expect(held.defaultPrevented).toBe(true);
  expect(runtime.answer).toHaveBeenCalledTimes(1);
  snap = { ...snap, notifications: [] };
  render();
  expect(dialog().textContent).toContain("No more decisions");
});

test("a parallel update cannot arm the next decision while the previous reply is pending", async () => {
  let finish!: () => void;
  runtime.answer.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  render(); click("Review one by one"); arm(); click("First"); click("Confirm answer");
  snap = { ...snap, notifications: snap.notifications!.slice(1) };
  render(); arm();
  expect(dialog().textContent).toContain("Question 1?");
  expect(button("First")?.disabled).toBe(true);
  finish();
  await vi.waitFor(() => expect(button("First")?.disabled).toBe(false));
  click("First"); click("Confirm answer");
  expect(runtime.answer).toHaveBeenCalledTimes(1);
  await armed("Confirm answer");
});

test("lost response checks status without retrying the write", async () => {
  runtime.answer.mockRejectedValue(new Error("offline"));
  syncNow.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(); click("Review one by one"); arm(); click("First"); click("Confirm answer");
  await vi.waitFor(() => expect(button("Check status")).toBeTruthy());
  click("Check status");
  await vi.waitFor(() => expect(button("Check status")?.disabled).toBe(false));
  expect(button("First")).toBeUndefined();
  click("Check status");
  await vi.waitFor(() => expect(button("Check status")).toBeUndefined());
  click("Confirm answer");
  expect(runtime.answer).toHaveBeenCalledTimes(1);
  await armed("Confirm answer");
});

test("the tool request uses the revision read and a changed call restarts the touch guard", async () => {
  const call = { name: "create_page", callID: "a", arguments: { title: "before" } };
  snap.runs = [{ id: "r", updatedAt: 110, data: { kind: "request", title: "Add page?", status: "needsYou", startedAt: 100, approval: call } }] as unknown as AgentSnapshot["runs"];
  const first = snap.notifications![0]!;
  snap.notifications = [{ ...first, data: { ...first.data, key: "run:r", kind: "needsYou", target: { type: "run", id: "r" } } }];
  agents.mockResolvedValue("queued");
  render(); click("Review one by one"); arm();
  const old = button("Allow")!;
  snap = structuredClone(snap);
  snap.runs[0]!.data.approval!.arguments = { title: "after" };
  render(); old.click();
  // Time spent reading the change notice must not arm the new decision behind it.
  arm(); click("Review update"); click("Allow");
  expect(agents).not.toHaveBeenCalled();
  arm(); click("Allow");
  await vi.waitFor(() => expect(dialog().textContent).toContain("No more decisions"));
  expect(agents).toHaveBeenCalledWith({ op: "reviewRequest", id: "r", revision: pendingReviews(snap.runs)[0]!.revision, ok: true });
  expect(agents).toHaveBeenCalledTimes(1);
});

test("a held touch cannot confirm a successor after the guard expires and two devices reply", () => {
  render(); click("Review one by one"); arm(); click("First");
  button("Confirm answer")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  snap = structuredClone(snap);
  snap.notifications = snap.notifications!.slice(2);
  snap.notifications[6]!.data.at = 180;
  render(); arm();
  expect(dialog().textContent).toContain("Question 2?");
  click("Second");
  const confirm = button("Confirm answer")!;
  const release = () => confirm.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  expect(release()).toBe(false);
  expect(runtime.answer).not.toHaveBeenCalled();
  confirm.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  flushSync(() => { release(); });
  expect(runtime.answer).toHaveBeenCalledWith("t2", "Second", { questionAt: 98 });
});

test("a cancelled touch cannot become a confirmation even on the same card", () => {
  render(); click("Review one by one"); arm(); click("First");
  const confirm = button("Confirm answer")!;
  for (const type of ["pointerdown", "pointercancel"]) confirm.dispatchEvent(new MouseEvent(type, { bubbles: true }));
  expect(confirm.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }))).toBe(false);
  expect(runtime.answer).not.toHaveBeenCalled();
});

test("every native row names its own project, also while all projects are shown", () => {
  delete snap.tasks[1]!.data.projectID;
  const rows = (project: string) => {
    const { cards } = decisionDeck(snap, project);
    return inboxSections(inboxLines(cards.map(c => c.row), 200), 200, new Map(), projectNames(cards)).flatMap(s => s.rows);
  };
  const named = new Map(rows(ALL_PROJECTS).map(r => [r.of.head.id, r.project]));
  expect(named.size).toBe(12);
  expect([named.get("nt0"), named.get("nt2"), named.get("nt3")]).toEqual(["Project 0", "Project 2", "Project 0"]);
  expect(named.get("nt1")).toBeUndefined();
  expect(rows("project:p2").map(r => r.project)).toEqual(["Project 2", "Project 2", "Project 2", "Project 2"]);
  // Other views have no deck. Their rows stay as they were.
  const plain = inboxSections(inboxLines(decisionDeck(snap, ALL_PROJECTS).cards.map(c => c.row), 200), 200, new Map());
  expect(plain.flatMap(s => s.rows).some(r => "project" in r)).toBe(false);
});

test("the iPhone app gets the project of each decision, and its filter narrows the rows without answering", async () => {
  interface Part { title: string; filter?: string; sections: { rows: { id: string; title: string; project?: string }[] }[] }
  const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens?: { act(part: string, name: string, ...values: unknown[]): unknown } };
  let sent: Part | null | undefined;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === PHONE_LAYOUT_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined }));
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: async (m: { part?: string; model?: Part | null }) => { if (m.part === "inbox") sent = m.model; } } } };
  const rows = () => (sent?.sections ?? []).flatMap(s => s.rows);
  try {
    render();
    await vi.waitFor(() => expect(rows()).toHaveLength(12));
    expect(new Set(rows().map(r => r.project))).toEqual(new Set(["Project 0", "Project 1", "Project 2"]));
    flushSync(() => { shell.basedScreens!.act("inbox", "filter", "project:p1"); });
    await vi.waitFor(() => expect(rows()).toHaveLength(4));
    expect(sent!.filter).toBe("project:p1");
    expect(rows().every(r => r.project === "Project 1")).toBe(true);
    expect(runtime.answer).not.toHaveBeenCalled();
    expect(runtime.approve).not.toHaveBeenCalled();
  } finally { flushSync(() => root.render(null)); delete shell.basedShell; delete shell.webkit; }
});

test("the iPhone app keeps the filter of an emptied project and drops it once nothing waits anywhere", async () => {
  interface Part { title: string; filter?: string; filters?: unknown[]; sections: { rows: { id: string }[] }[] }
  const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens?: { act(part: string, name: string, ...values: unknown[]): unknown } };
  let sent: Part | null | undefined;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === PHONE_LAYOUT_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined }));
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: async (m: { part?: string; model?: Part | null }) => { if (m.part === "inbox") sent = m.model; } } } };
  const rows = () => (sent?.sections ?? []).flatMap(s => s.rows);
  const keep = (kept: (id: string) => boolean) => { snap = { ...structuredClone(snap), notifications: snap.notifications!.filter(n => kept(n.id)) }; render(); };
  try {
    render();
    await vi.waitFor(() => expect(rows()).toHaveLength(12));
    flushSync(() => { shell.basedScreens!.act("inbox", "filter", "project:p1"); });
    await vi.waitFor(() => expect(rows()).toHaveLength(4));
    // Another device answers everything in this project.
    keep(id => Number(id.slice(2)) % 3 !== 1);
    await vi.waitFor(() => expect(rows()).toHaveLength(0));
    expect(sent!.filter).toBe("project:p1");
    flushSync(() => { shell.basedScreens!.act("inbox", "filter", ALL_PROJECTS); });
    await vi.waitFor(() => expect(rows()).toHaveLength(8));
    keep(() => false);
    await vi.waitFor(() => expect(rows()).toHaveLength(0));
    expect([sent!.filter, sent!.filters]).toEqual([undefined, undefined]);
    expect(runtime.answer).not.toHaveBeenCalled();
    expect(runtime.approve).not.toHaveBeenCalled();
  } finally { flushSync(() => root.render(null)); delete shell.basedShell; delete shell.webkit; }
});
