// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, test, vi } from "vitest";
import { createTaskTracker, MemoryPersistence, WorkspaceStore } from "@based/core";
import { ShellDatabaseView } from "../databaseSlot.js";
import { slots } from "../slots.js";
import { aiSetting } from "../shell/ai.js";
import { ActivePane } from "../shell/areaSidebar.js";
import { requestCreate } from "../shell/createIntent.js";
import type { StoreClient, ShellState } from "../worker/client.js";
import { TasksScreen } from "./TasksScreen.js";

vi.mock("./runtime.js", () => {
  const ui = { ready: false, approvals: [] };
  return { tasksRuntime: () => ({ getState: () => ui, subscribe: () => () => {} }) };
});

test.each(["tasks", "requests"])("New task from %s creates one editable row in the active pane", async (tab) => {
  const previousAI = aiSetting.get();
  aiSetting.set(true);
  sessionStorage.setItem("based.tasks.tab", tab);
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
    <ActivePane.Provider value={active}><TasksScreen client={client} state={state} onReview={vi.fn()} /></ActivePane.Provider>
  ));
  try {
    render(false);
    expect(host.querySelector(".tasks-screen")?.getAttribute("data-tab")).toBe(tab);
    if (tab === "tasks") await vi.waitFor(() => expect(host.querySelector("[role=grid]")).toBeTruthy());
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true }));
    expect(rows()).toHaveLength(0);
    render(true);
    flushSync(() => requestCreate("task"));
    await vi.waitFor(() => expect(rows()).toHaveLength(1));
    expect(host.querySelector(".tasks-screen")?.getAttribute("data-tab")).toBe("tasks");
    expect(host.querySelector("[role=alert]")).toBeNull();
    await vi.waitFor(() => expect(document.activeElement?.matches("input,textarea,[contenteditable=true]")).toBe(true));
  } finally {
    root.unmount();
    host.remove();
    sessionStorage.removeItem("based.tasks.tab");
    aiSetting.set(previousAI);
    HTMLElement.prototype.scrollIntoView = scroll;
    if (previous) slots.DatabaseView = previous;
    else delete slots.DatabaseView;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
