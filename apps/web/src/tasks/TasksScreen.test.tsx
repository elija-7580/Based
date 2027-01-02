// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, test, vi } from "vitest";
import { createTaskTracker, MemoryPersistence, titleOf, WorkspaceStore } from "@based/core";
import { ShellDatabaseView } from "../databaseSlot.js";
import { slots } from "../slots.js";
import { mountView } from "../test/dom.js";
import { ANSWER_LIMIT_MS } from "../components/answering.js";
import { aiSetting } from "../shell/ai.js";
import { ActivePane } from "../shell/areaSidebar.js";
import { requestCreate } from "../shell/createIntent.js";
import type { StoreClient, ShellState } from "../worker/client.js";
import { TasksScreen } from "./TasksScreen.js";

const seen = vi.hoisted(() => ({ answer: vi.fn() }));
vi.mock("./runtime.js", () => {
  const ui = { ready: false, approvals: [] };
  return { tasksRuntime: () => ({ getState: () => ui, subscribe: () => () => {}, runner: { answer: seen.answer } }) };
});

async function withTracker(tab: string, run: (host: HTMLElement, rows: () => string[], store: WorkspaceStore) => Promise<void>) {
  const previousAI = aiSetting.get();
  aiSetting.set(true);
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => 1000 });
  const tracker = createTaskTracker(store, { parent: "w" });
  const rows = () => store.children("d:" + tracker.databaseID);
  const client = {
    command: async () => ({ blockID: tracker.blockID, trashed: false }),
    openPage: async () => ({ store, close: vi.fn() }),
  } as unknown as StoreClient;
  const state = { ready: true, status: { state: "ready" }, agents: { tasks: [], runs: [], projects: [], main: {}, spentEUR: 0 } } as unknown as ShellState;
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const previous = slots.DatabaseView;
  slots.DatabaseView = ShellDatabaseView;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  // The virtual table needs a non-zero viewport to mount a row in jsdom.
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(900);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(500);
  const scroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const render = (active: boolean) => flushSync(() => root.render(
    <ActivePane.Provider value={active}><TasksScreen {...(tab === "requests" ? { request: "x" } : {})} client={client} state={state} onReview={vi.fn()} /></ActivePane.Provider>
  ));
  try {
    render(false);
    expect(host.querySelector(".tasks-screen")?.getAttribute("data-tab")).toBe(tab);
    if (tab === "tasks") await vi.waitFor(() => expect(host.querySelector("[role=grid]")).toBeTruthy());
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true }));
    expect(rows()).toHaveLength(0);
    render(true);
    await run(host, rows, store);
  } finally {
    root.unmount();
    host.remove();
    aiSetting.set(previousAI);
    HTMLElement.prototype.scrollIntoView = scroll;
    if (previous) slots.DatabaseView = previous;
    else delete slots.DatabaseView;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
}

test.each(["tasks", "requests"])("New task from %s creates one editable row in the active pane", async (tab) => {
  await withTracker(tab, async (host, rows) => {
    flushSync(() => requestCreate("task"));
    await vi.waitFor(() => expect(rows()).toHaveLength(1));
    expect(host.querySelector(".tasks-screen")?.getAttribute("data-tab")).toBe("tasks");
    expect(host.querySelector("[role=alert]")).toBeNull();
    await vi.waitFor(() => expect(document.activeElement?.matches("input,textarea,[contenteditable=true]")).toBe(true));
  });
});

function key(target: Element, key: string, isComposing = false) {
  const e = new KeyboardEvent("keydown", { key, isComposing, bubbles: true, cancelable: true });
  target.dispatchEvent(e);
  return e;
}

test.each(["Enter", "Escape"])("typing the entire task and %s in the N key turn commits one title per task", async (end) => {
  await withTracker("tasks", async (host, rows, store) => {
    const grid = host.querySelector<HTMLElement>("[role=grid]")!;
    grid.focus();
    const titles = ["Steuer abgeben", "Angebot an Kunde schicken"];
    for (const [i, title] of titles.entries()) {
      // Synchronous keydowns force all keys to be buffered before the editor mounts.
      for (const char of ["n", ...title, end]) key(grid, char);
      await vi.waitFor(() => {
        expect(rows()).toHaveLength(i + 1);
        expect(rows().map(id => titleOf(store, id))).toEqual(titles.slice(0, i + 1));
        expect(document.activeElement).toBe(grid);
      });
      key(grid, "Escape");
    }
  });
});

test("IME confirmation stays in the task editor and Escape keeps the normal popover behavior", async () => {
  await withTracker("tasks", async (host, rows, store) => {
    const grid = host.querySelector<HTMLElement>("[role=grid]")!;
    grid.focus();
    expect(key(grid, "n", true).defaultPrevented).toBe(false);
    expect(rows()).toHaveLength(0);
    for (const char of ["n", "A", "n"]) key(grid, char);
    await vi.waitFor(() => expect((document.activeElement as HTMLInputElement).value).toBe("An"));
    const input = document.activeElement!;
    for (const name of ["Enter", "Escape"]) {
      expect(key(input, name, true).defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(input);
    }
    key(input, "Escape");
    await vi.waitFor(() => expect(document.activeElement).toBe(grid));
    expect(rows().map(id => titleOf(store, id))).toEqual(["An"]);
  });
});

test("pending task text and Escape never replay into a different field", async () => {
  await withTracker("tasks", async (host) => {
    const grid = host.querySelector<HTMLElement>("[role=grid]")!;
    grid.focus();
    for (const char of ["n", "A", "n", "Escape"]) key(grid, char);
    const search = document.createElement("input");
    const pressed = vi.fn();
    search.addEventListener("keydown", pressed);
    host.append(search);
    search.focus();
    key(search, "x");
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(search.value).toBe("");
  });
});

test("a visible new task accepts input without waiting for an animation frame", async () => {
  await withTracker("tasks", async (host, rows, store) => {
    const grid = host.querySelector<HTMLElement>("[role=grid]")!;
    grid.focus();
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0);
    try {
      flushSync(() => { key(grid, "n"); });
      const field = document.activeElement as HTMLInputElement;
      expect(field.dataset.taskTitleRow).toBe(rows()[0]);
      expect(field.tagName).toBe("INPUT");
      field.value = "First title";
      key(field, "Enter");
      expect(rows().map(id => titleOf(store, id))).toEqual(["First title"]);
    } finally {
      frame.mockRestore();
    }
  });
});

const delegated = (id: string, resultKey: string, result: string) => ({ ready: true, status: { state: "ready" }, agents: { runs: [], projects: [], main: {}, spentEUR: 0,
  tasks: [{ id, data: { input: "Website", state: "question", runID: "main", delegatedRunIDs: ["main"], createdAt: 1, updatedAt: 2,
    question: { text: result, options: ["Mark complete", "File as note"], resultKey } } }] } }) as unknown as ShellState;

async function withRequest(id: string, run: (view: ReturnType<typeof mountView>, show: (resultKey: string, result: string) => void, complete: () => HTMLButtonElement) => Promise<void>) {
  const previousAI = aiSetting.get(), client = { command: async () => undefined } as unknown as StoreClient;
  aiSetting.set(true);
  seen.answer.mockReset();
  const scroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const screen = (resultKey: string, result: string) => <TasksScreen request={id} client={client} state={delegated(id, resultKey, result)} onReview={vi.fn()} />;
  const view = mountView(screen("first", "First draft"));
  try { await run(view, (resultKey, result) => view.render(screen(resultKey, result)), () => view.maybeButton("Mark complete")!); }
  finally { vi.useRealTimers(); view.close(); aiSetting.set(previousAI); HTMLElement.prototype.scrollIntoView = scroll; }
}

test("the second click of a double click never accepts a result that arrived in between", () => withRequest("x", async (view, show, complete) => {
  seen.answer.mockRejectedValueOnce(new Error("The result changed."));
  flushSync(() => complete().click());
  expect(seen.answer).toHaveBeenCalledExactlyOnceWith("x", "Mark complete", expect.objectContaining({ resultKey: "first" }));
  show("second", "Second draft");
  await vi.waitFor(() => expect(view.host.textContent).toContain("The result changed."));
  expect(view.host.textContent).toContain("Second draft");
  flushSync(() => complete().click());
  expect(seen.answer).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(complete().disabled).toBe(false), 3_000);
}));

test("an answer that fails after the next one was given says nothing any more", () => withRequest("late", async (view, show, complete) => {
  let fail = (_: Error) => {};
  seen.answer.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; })).mockResolvedValueOnce(undefined);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  flushSync(() => complete().click());
  vi.advanceTimersByTime(ANSWER_LIMIT_MS);
  vi.useRealTimers();
  show("second", "Second draft");
  await vi.waitFor(() => expect(complete().disabled).toBe(false));
  flushSync(() => complete().click());
  expect(seen.answer).toHaveBeenLastCalledWith("late", "Mark complete", expect.objectContaining({ resultKey: "second" }));
  fail(new Error("The result changed."));
  await new Promise((done) => setTimeout(done, 20));
  expect(view.host.textContent).not.toContain("The result changed.");
}));
