// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { AgentStore, CHECK_IN_ID, CHECK_IN_ROLE, MAIN_AGENT_ID, mirrorIssueTask } from "@based/brain";
import { createTaskTracker, MemoryPersistence, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MainConversation } from "../chat/MainConversation.js";
import { ShellDatabaseView } from "../databaseSlot.js";
import { AgentDetailScreen } from "../home/AgentDetail.js";
import { ForYouScreen, SuggestionQueue } from "../inbox/ForYouScreen.js";
import { AreaViewContext } from "../shell/areaView.js";
import { composerDraft } from "../shell/composerDraft.js";
import { later, mount, settle } from "../shell/testDom.js";
import { slots } from "../slots.js";
import { TasksScreen } from "../tasks/TasksScreen.js";
import { Meetings } from "./Meetings.js";
import { boardColumns } from "../team/board.js";
import { RunRowBody } from "../team/RunRow.js";
import type { ShellState, StoreClient } from "../worker/client.js";

vi.mock("../tasks/runtime.js", () => {
  const ui = { ready: true, approvals: [], active: [] };
  return { runsHere: () => true, tasksRuntime: () => ({ getState: () => ui, subscribe: () => () => undefined, agents: {} }) };
});
vi.mock("../shell/ai.js", async (load) => ({ ...(await load<object>()), aiSetting: { get: () => true, subscribe: () => () => undefined } }));
vi.mock("../inbox/ticker.js", () => ({ inboxTicker: () => ({ tick: async () => true }) }));
vi.mock("../components/Connected.js", () => ({ Connected: () => null }));
vi.mock("../home/RunResultPage.js", () => ({ RunResultPage: () => null }));

let view: ReturnType<typeof mount>;
const original = slots.DatabaseView;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => {
  view?.unmount();
  if (original) slots.DatabaseView = original;
  else delete slots.DatabaseView;
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const noop = () => undefined;
function example(snapshot: object = {}, readonly = false) {
  const store = new WorkspaceStore({ node: "demo", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const state = { ready: true, status: { state: readonly ? "readonly" : "local" }, titles: new Map(),
    agents: { ...agents.snapshot(), suggestions: [], notifications: [], ...snapshot } } as unknown as ShellState;
  const invoke = vi.fn(async (_query: { op: string }): Promise<unknown> => []);
  const client = { getState: () => state, subscribe: () => noop, agents: invoke, request: async () => [] } as unknown as StoreClient;
  return { store, client, state, invoke, agents };
}

const key = (el: Element, key: string) => flushSync(() => {
  el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
});
const write = (value: string) => flushSync(() => {
  const textarea = view.host.querySelector<HTMLTextAreaElement>("textarea")!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, value);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
});

it("offers the list picker without the area column and opens Routines from the empty list", async () => {
  const { client, state } = example();
  const go = vi.fn();
  view = mount(<ForYouScreen client={client} state={state} onNavigate={go} />);
  view.press("Browse routines");
  expect(go).toHaveBeenLastCalledWith({ name: "team", tab: "routines" });
  const picker = () => view.host.querySelector<HTMLButtonElement>("[data-testid=foryou-picker] button")!;
  expect(picker().textContent).toContain("Today");
  flushSync(() => picker().click());
  view.press("Done");
  expect(view.text()).toContain("Nothing is done yet.");
  key(view.host.firstElementChild!, "1");
  expect(picker().textContent).toContain("Today");
});

it.each([{ Screen: ForYouScreen, name: "For you" }, { Screen: SuggestionQueue, name: "Inbox" }])("keeps suggestion actions read-only in $name", async ({ Screen }) => {
  const at = Date.now() / 1000 - 978_307_200;
  const { client, state, invoke } = example({ suggestions: [{ id: "a", updatedAt: at, data: { v: 1, kind: "prompt", source: "agent",
    status: "open", title: "Check notes", createdAt: at, stateChangedAt: at, priority: 1, key: "a", prompt: "Check the notes" } }] }, true);
  view = mount(<Screen client={client} state={state} onNavigate={noop} />);
  const row = view.host.querySelector<HTMLElement>(".foryou-row")!;
  expect(row.textContent).toContain("Check notes");
  expect(row.querySelector('[aria-haspopup="dialog"]')).toBeTruthy();
  key(row, "e");
  key(row, "d");
  key(row, "r");
  await settle();
  expect(invoke).not.toHaveBeenCalled();
  expect(view.button("Dismiss: Check notes")).toBeUndefined();
  key(row, "Enter");
  expect(view.text()).toContain("Check the notes");
  expect(view.button("Mark done")).toBeUndefined();
  expect(view.button("Run")).toBeUndefined();
});

it("distinguishes weekly check-ins with the same weekday and time and keeps their results together", async () => {
  const { client, state, agents } = example();
  const ids = [2, 9].map(day => agents.createRun({ kind: "schedule", conversation: "main", role: CHECK_IN_ROLE, scheduleID: CHECK_IN_ID,
    agentID: MAIN_AGENT_ID, title: "Check-in", status: "done", endedAt: new Date(2025, 0, day, 9).getTime() / 1000 - 978_307_200,
    result: "Report " + day }).id);
  const go = vi.fn();
  const snap = agents.snapshot();
  const current = { ...state, agents: { ...state.agents!, ...snap } };
  view = mount(<MainConversation client={{ ...client, getState: () => current } as StoreClient} chats={[]} compact inputID="main-input"
    autoFocus={false} onNavigate={go} onSetup={noop} />);
  await settle();
  const sections = [...view.host.querySelectorAll<HTMLElement>(".talk-task")];
  expect(sections).toHaveLength(2);
  const titles = boardColumns(snap).flatMap((column) => column.cards.map((card) => card.title));
  expect(new Set(titles).size).toBe(2);
  expect(sections[0]!.getAttribute("aria-label")).not.toBe(sections[1]!.getAttribute("aria-label"));
  expect(sections[0]!.querySelector("button")!.textContent).not.toBe(sections[1]!.querySelector("button")!.textContent);
  for (const [index, section] of sections.entries()) {
    expect(section.textContent).toContain(index ? "Report 9" : "Report 2");
    section.querySelector("button")!.click();
    expect(go).toHaveBeenLastCalledWith({ name: "agent", id: ids[index] });
  }
  const stamps = ids.map((id) => {
    view.render(<AgentDetailScreen key={id} client={client} state={current} runID={id} onNavigate={go} onOpenPage={noop} />);
    return view.host.querySelector("[data-testid=agent-status]")?.textContent;
  });
  expect(new Set(stamps).size).toBe(2);
});

it("carries a pending follow-up between full log and run page without sending it twice", async () => {
  const { agents, state, client, invoke } = example();
  const { id } = agents.createRun({ kind: "subagent", status: "done", agentID: MAIN_AGENT_ID, title: "Plan", result: "Ready" });
  const current = { ...state, agents: { ...state.agents!, ...agents.snapshot() } };
  const shared = { ...client, getState: () => current } as StoreClient;
  const next = later<{ id: string }>();
  invoke.mockImplementation(async q => q.op === "followUp" ? next.promise : []);
  const log = <AgentDetailScreen client={shared} state={current} runID={id} onNavigate={noop} onOpenPage={noop} />;
  view = mount(log);
  write("Compare options");
  view.press("Send follow-up");
  view.render(<RunRowBody client={shared} runID={id} readOnly={false} />);
  expect(view.host.querySelector("textarea")?.value).toBe("Compare options");
  view.press("Send follow-up");
  expect(invoke.mock.calls.filter(([q]) => q.op === "followUp")).toHaveLength(1);
  next.resolve({ id: "second" });
  await settle();
  expect(view.host.querySelector("textarea")?.value).toBe("");
  expect(composerDraft("follow:" + id).read()).toBe("");
});

it("keeps a follow-up that was written again while sending and restores it after read-only mode", async () => {
  const { agents, state, client, invoke } = example();
  const { id } = agents.createRun({ kind: "subagent", status: "done", agentID: MAIN_AGENT_ID, title: "Plan", result: "Ready" });
  const current = { ...state, agents: { ...state.agents!, ...agents.snapshot() } };
  const next = later<{ id: string }>(), go = vi.fn();
  invoke.mockImplementation(async q => q.op === "followUp" ? next.promise : []);
  const log = (readonly: boolean) => <AgentDetailScreen client={client} state={readonly ? { ...current, status: { state: "readonly" } } as ShellState : current} runID={id} onNavigate={go} onOpenPage={noop} />;
  view = mount(log(false));
  write("Review");
  view.press("Send follow-up");
  write("Review notes");
  write("Review");
  next.resolve({ id: "second" });
  await settle();
  expect(go).not.toHaveBeenCalled();
  view.render(log(true));
  expect(view.button("Send follow-up")).toBeUndefined();
  view.render(log(false));
  expect(view.host.querySelector("textarea")?.value).toBe("Review");
});

it("shows only assigned issues in Personal and makes the full project available without the area column", async () => {
  const { store, agents, state, client } = example();
  const tracker = createTaskTracker(store, { parent: "w", workspace: true });
  agents.createProject("Website", { id: "site" });
  const tasks = [1, 2].map(number => ({ id: "issue" + number, data: { projectID: "site",
    githubIssue: { repo: "studio/site", number, title: "Item " + number, state: "open", assignedToAccount: number === 1 } } }));
  for (const task of tasks) mirrorIssueTask(store, { ...task.data.githubIssue, projectID: "site", state: "open" });
  const current = { ...state, agents: { ...state.agents, tasks, issueRows: undefined } } as unknown as ShellState;
  const api = { ...client, command: async () => tracker, openPage: async () => ({ store, close: noop }) } as unknown as StoreClient;
  slots.DatabaseView = ShellDatabaseView;
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(900);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(500);
  view = mount(<TasksScreen client={api} state={current} onReview={noop} />);
  const head = () => view.host.querySelector("[data-testid=tasks-count]")?.textContent;
  await vi.waitFor(() => expect(view.text()).toContain("Item 1"));
  expect(head()).toBe("Personal");
  const scope = () => view.host.querySelector<HTMLButtonElement>("[data-testid=tasks-scope] button")!;
  expect(view.text()).not.toContain("Item 2");
  flushSync(() => scope().click());
  view.press("Website");
  await vi.waitFor(() => expect(view.text()).toContain("Item 2"));
  expect(view.text()).toContain("Item 1");
  expect(head()).toBe("Website");
  flushSync(() => scope().click());
  view.press("Personal");
  await vi.waitFor(() => expect(view.text()).not.toContain("Item 2"));
  // Even when the bounded Tasks snapshot omits every issue, the complete index still marks the backlog.
  const index = tasks.map((task, i) => ({ taskID: task.id, rowID: store.children("d:" + tracker.databaseID)[i]!, assigned: i === 0 }));
  const limited = { ...current, agents: { ...current.agents!, tasks: [], issueRows: index } };
  view.render(<TasksScreen client={api} state={limited} onReview={noop} />);
  expect(scope().textContent).toContain("Personal");
  flushSync(() => scope().click());
  // The database also has a view named “All tasks”. Choose the item in the open project menu.
  const all = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((item) => item.textContent?.trim() === "All tasks")!;
  flushSync(() => all.click());
  await vi.waitFor(() => expect(view.text()).toContain("Item 2"));
  expect(head()).toBe("All tasks");
});

it("does not create outside a missing project while navigating to Tasks", async () => {
  const { store, client, state } = example();
  const tracker = createTaskTracker(store, { parent: "w", workspace: true });
  const api = { ...client, command: async () => tracker, openPage: async () => ({ store, close: noop }) } as unknown as StoreClient;
  slots.DatabaseView = ShellDatabaseView;
  const go = vi.fn();
  view = mount(<AreaViewContext.Provider value={{ at: "project/removed", go }}>
    <TasksScreen client={api} state={state} onReview={noop} />
  </AreaViewContext.Provider>);
  await vi.waitFor(() => expect(view.button("Show task list")).toBeDefined());
  expect(view.button("New task")).toBeUndefined();
  key(document.body, "n");
  expect(store.children("d:" + tracker.databaseID)).toHaveLength(0);
  view.press("Show task list");
  expect(go).toHaveBeenLastCalledWith(undefined, undefined);
});

it("does not offer to restore a task list without write access", async () => {
  const { state, client } = example({}, true);
  const api = { ...client, command: async () => ({ blockID: "tasks", trashed: true }) } as unknown as StoreClient;
  view = mount(<TasksScreen client={api} state={state} onReview={noop} />);
  await vi.waitFor(() => expect(view.text()).toContain("Your task list is in the Trash"));
  expect(view.button("Restore")).toBeUndefined();
  key(document.body, "w");
  expect(view.host.querySelector("dialog")).toBeNull();
});

it("keeps a team's formatted findings with its lead and opens the corresponding log", async () => {
  const { agents, state, client } = example();
  const base = { kind: "subagent", status: "done", agentID: MAIN_AGENT_ID, squadID: "s" } as const;
  const lead = agents.createRun({ ...base, title: "Summary", conversation: "main", result: "All set" });
  const part = agents.createRun({ ...base, parentID: lead.id, title: "Findings", squadPart: true, result: "**Two options**" });
  const current = { ...state, agents: { ...state.agents!, ...agents.snapshot() } };
  const go = vi.fn();
  view = mount(<MainConversation client={{ ...client, getState: () => current } as StoreClient} chats={[]} compact inputID="main-input"
    autoFocus={false} onNavigate={go} onSetup={noop} />);
  await settle();
  const team = view.host.querySelector(".talk-task")!;
  expect(team.textContent).toContain("All set");
  expect(team.querySelector(".talk-part strong")?.textContent).toBe("Two options");
  team.querySelector<HTMLButtonElement>(".talk-part button")!.click();
  expect(go).toHaveBeenLastCalledWith({ name: "agent", id: part.id });
});

it("drops a previous transcript immediately when the same turn points to a new chat", async () => {
  const { agents, state, client } = example();
  agents.createRun({ kind: "chat", conversation: "main", agentID: MAIN_AGENT_ID, status: "done", title: "Question", chatID: "a" });
  const snap = agents.snapshot();
  const current = { ...state, agents: { ...state.agents!, ...snap } };
  const second = later<{ events: unknown[] }>();
  const transcript = (text: string) => ({ events: [{ type: "userMessage", text, at: 1 }] });
  const shared = { ...client, getState: () => current, chatLoad: async (id: string) => id === "a" ? transcript("Previous chat") : second.promise } as unknown as StoreClient;
  const chat = () => <MainConversation client={shared} chats={[]} compact inputID="main-input" autoFocus={false} onNavigate={noop} onSetup={noop} />;
  view = mount(chat());
  await vi.waitFor(() => expect(view.text()).toContain("Previous chat"));
  current.agents = { ...current.agents, runs: snap.runs.map(r => ({ ...r, data: { ...r.data, chatID: "b" } })) };
  view.render(chat());
  expect(view.text()).not.toContain("Previous chat");
  second.resolve(transcript("Selected chat"));
  await vi.waitFor(() => expect(view.text()).toContain("Selected chat"));
});

it("keeps the original question visible without a write action during read-only access", async () => {
  const { state, client } = example({ tasks: [{ id: "request", data: { state: "question", input: "Review", createdAt: 1, question: { text: "Which plan?", options: ["Option A"] } } }] }, true);
  view = mount(<TasksScreen request="other" client={client} state={state} onReview={noop} />);
  expect(view.text()).toContain("Which plan?");
  expect(view.button("Option A")).toBeUndefined();
  view.render(<TasksScreen request="other" client={client} state={{ ...state, status: { state: "local" } } as ShellState} onReview={noop} />);
  expect(view.button("Option A")).toBeDefined();
});

it("does not offer creation for read-only meetings and distinguishes identical notes in different years", async () => {
  const { state, client } = example({}, true);
  const create = vi.fn();
  const notes = [2024, 2025].map(year => ({ meetingID: "m" + year, pageID: "p" + year, title: "Weekly", pageTitle: "Weekly",
    status: "done", atMs: new Date(year, 1, 21, 9).getTime() }));
  const list = (api: StoreClient) => <Meetings client={api} state={state} onOpenPage={noop} onSwitch={noop} onNewMeeting={create} />;
  view = mount(list({ ...client, meetings: async () => notes } as StoreClient));
  await vi.waitFor(() => expect(view.text()).toContain("Weekly"));
  expect(view.text().match(/Weekly/g)).toHaveLength(2);
  expect(view.text()).toContain("2024");
  expect(view.text()).toContain("2025");
  key(document.body, "n");
  expect(create).not.toHaveBeenCalled();
  expect(view.button("New meeting")).toBeUndefined();
  const meetings = vi.fn<StoreClient["meetings"]>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue([]);
  const offline = example({}, true).client;
  offline.meetings = meetings;
  view.render(list(offline));
  expect(view.text()).not.toContain("Weekly");
  await vi.waitFor(() => expect(view.button("Retry")).toBeDefined());
  expect(view.text()).not.toContain("No meeting notes yet");
  view.press("Retry");
  await vi.waitFor(() => expect(view.text()).toContain("No meeting notes yet"));
  expect(view.text()).not.toContain("New meeting");
  expect(view.text()).not.toContain("/meet");
});
