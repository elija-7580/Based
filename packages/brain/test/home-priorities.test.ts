// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { said } from "../src/index.js";
import { addRow, createTaskTracker, MemoryPersistence, objectLink, pv, setPageFormat, setValue, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { fromMs } from "../src/agents/basics.js";
import { PROJECT_TYPE, putRecord, updateRecord, type ProjectData } from "../src/agents/records.js";
import { AgentStore } from "../src/agents/store.js";
import { createTask } from "../src/agents/taskCreate.js";
import { OBJECT_LINK_TYPE, objectLinkID, objectLinks } from "../src/domain/links.js";
import { dayStart, homeDuePage } from "../src/home/brief.js";
import { dueState } from "../src/home/due.js";
import { homeList } from "../src/home/list.js";
import { confirmDeadline, personalPriorities, projectOnlyRows, taskSourceLink } from "../src/home/priorities.js";
import { mailSourceID } from "../src/mail/source.js";

const today = +new Date(2026, 11, 31, 11);
function setup() {
  let now = today;
  const store = new WorkspaceStore({ node: "personal", persistence: new MemoryPersistence(), now: () => fromMs(now) });
  const agents = new AgentStore(store, () => now);
  const tracker = createTaskTracker(store, { parent: "w", workspace: true });
  const task = (title: string, extra = {}) => {
    const row = createTask(store, { title, ...extra });
    if (!row.ok) throw new Error(row.message);
    return row.rowID;
  };
  const mail = (id: string) => {
    const source = mailSourceID("test-account", "thread");
    store.transact("Test mail link", tx => putRecord(store, tx, OBJECT_LINK_TYPE, objectLinkID(id, source), "",
      { v: 1, a: { type: "mail", id: source }, b: { type: "task", id } }));
    return source;
  };
  const view = () => personalPriorities(store, agents.snapshot(), now);
  return { store, agents, tracker, task, mail, view, time: (ms: number) => { now = ms; } };
}

describe("one workspace task per commitment", () => {
  it("moves only the selected task, links mail and chat in order, and undoes both edits together", () => {
    const { task, store, agents, mail, view, time } = setup();
    const id = task("Proofs", { due: "2026-12-30" });
    const other = task("Proofs", { due: "2026-12-30" });
    const source = mail(id);
    time(today + 2000);
    const runID = agents.say("Move the proofs to Thursday.").id;
    const input = { taskRowID: id, runID, expectedDay: "2026-12-30", day: "2026-12-31" };
    expect(confirmDeadline(store, input)).toEqual({ changed: true });
    const version = store.revision;
    expect(confirmDeadline(store, input)).toEqual({ changed: false });
    expect(view().due.map(d => d.rowID)).toEqual([other, id]);
    expect(view().due[1]).toMatchObject({ dueMs: dayStart(today), priority: { reason: "Due today", sources: [
      { kind: "mail", id: source }, { kind: "chat", id: runID, label: "Deadline: 2026-12-30 → 2026-12-31" },
    ] } });
    expect(store.revision).toBe(version);
    expect(() => confirmDeadline(store, { ...input, day: "2027-01-03" })).toThrow(/changed/);
    expect(store.undo().applied).toBeGreaterThan(0);
    expect(dueState(store, id)?.dueMs).toBe(dayStart(today, -1));
    expect(objectLinks(store)).toHaveLength(1);
  });

  it("refuses invalid dates, unknown turns, completed tasks and ranges and preserves times and reminders", () => {
    const { store, task, tracker, view } = setup();
    const id = task("Reply");
    const input = { taskRowID: id, day: "2026-12-31", expectedDay: null };
    expect(() => confirmDeadline(store, { ...input, day: "2026-02-29" })).toThrow(/valid/);
    expect(() => confirmDeadline(store, { ...input, runID: "missing" })).toThrow(/conversation/);
    expect(view().open).toHaveLength(1);
    const date = { start: fromMs(today), includeTime: true, remind: true };
    setValue(store, id, tracker.properties.due, pv("date", { ...date, end: fromMs(today + 1000) }));
    expect(() => confirmDeadline(store, input)).toThrow(/Review/);
    setValue(store, id, tracker.properties.due, pv("date", date));
    confirmDeadline(store, { ...input, day: "2027-01-01", expectedDay: input.day });
    const tomorrow = +new Date(2027, 0, 1, 11);
    expect(store.blocks.get(id)?.values?.[tracker.properties.due]).toMatchObject({ date: { _0: { ...date, start: fromMs(tomorrow) } } });
    const status = store.databases.get(tracker.databaseID)!.properties.find(p => p.type === "status")!;
    setValue(store, id, status.id, pv("status", status.statusGroups!.at(-1)!.optionIDs[0]!));
    expect(() => confirmDeadline(store, input)).toThrow(/open/);
    expect(view().due).toEqual([]);
  });

  it("honors a stored calendar day across zones, keeps linked older and undated tasks, and respects hidden trackers", () => {
    const { task, store, tracker, mail, view } = setup();
    const id = task("Calendar day");
    setValue(store, id, tracker.properties.due, pv("date", { start: fromMs(dayStart(today) - 3600_000), includeTime: false, day: "2026-12-31" }));
    const old = task("Old promise", { due: "2025-01-01" });
    mail(old);
    task("Old import", { due: "2025-01-01" });
    const promised = task("Undated promise");
    mail(promised);
    for (let i = 0; i < 10; i++) task("Import " + i);
    const items = view();
    expect(items.open).toHaveLength(11);
    expect(items.open[0]?.rowID).toBe(promised);
    expect(homeDuePage(items.due, today).items.map(d => d.rowID)).toEqual([old, id]);
    expect(items.due[1]?.dueMs).toBe(dayStart(today));
    setPageFormat(store, tracker.blockID, { hideOnHome: true });
    expect(view()).toMatchObject({ due: [], open: [] });
  });

  it("separates other people's work and the project backlog before applying limits", () => {
    const { store, tracker, task, agents } = setup();
    const foreign = task("Other person");
    setValue(store, foreign, tracker.properties.assignee, pv("person", ["u-other"]));
    const mine = task("My task");
    const issue = task("Project issue");
    const snap = { ...agents.snapshot(), issueRows: [{ taskID: "request", rowID: issue, assigned: false }] };
    expect(personalPriorities(store, snap, today).open.map(t => t.rowID)).toEqual([mine]);
    expect(personalPriorities(store, snap, today, projectOnlyRows(snap, ["request"])).open.map(t => t.rowID)).toEqual([issue, mine]);
  });

  it("finds linked and personally assigned commitments in another tracker without importing its backlog", () => {
    const { store, mail, view } = setup();
    const tracker = createTaskTracker(store, { parent: "w" });
    const add = (title: string) => addRow(store, tracker.databaseID, { title })!;
    const linked = add("Linked"), old = add("Assigned"), other = add("For a colleague");
    add("Backlog");
    mail(linked);
    setValue(store, old, tracker.properties.assignee, pv("person", ["me"]));
    setValue(store, old, tracker.properties.due, pv("date", { start: fromMs(dayStart(today, -130)), includeTime: false }));
    setValue(store, other, tracker.properties.assignee, pv("person", ["u-other"]));
    mail(other);
    expect(view().open.map(row => row.rowID)).toEqual([linked]);
    expect(view().due.map(row => row.rowID)).toEqual([old]);
  });

  it("uses the same priority order before and after the daily cap and identifies a blocking task", () => {
    const { task, store, tracker, view } = setup();
    const due = "2026-12-31";
    const blocker = task("Proofs");
    for (let i = 0; i < 53; i++) task("Import " + i, { due, id: "a" + i });
    const urgent = task("Sign off", { due, id: "z" });
    const priority = store.databases.get(tracker.databaseID)!.properties.find(p => p.id === tracker.properties.priority)!;
    setValue(store, urgent, priority.id, pv("select", priority.options![0]!.id));
    setValue(store, urgent, tracker.properties.blockedBy, pv("relation", [blocker]));
    const page = homeDuePage(view().due, today);
    expect(page.cutDays).toEqual([dayStart(today)]);
    expect(page.items[0]).toMatchObject({ rowID: urgent, priority: { reason: "Due today · Urgent", next: "First resolve “Proofs”" } });
    expect(homeList({ nowMs: today, due: page.items }).items[0]?.pageID).toBe(urgent);
    setValue(store, blocker, tracker.properties.assignee, pv("person", ["u-other"]));
    expect(view().due[0]?.priority?.next).toBe("Check the blocking task");
  });

  it("keeps local work while omitting unapproved mail, chat, GitHub or project page details", () => {
    const { task, store, mail, agents } = setup();
    const id = task("Proposal"), issue = task("Imported issue");
    mail(id);
    const run = agents.say(said("I’ll send " + objectLink({ type: "task", id })));
    const project = agents.createProject("Proposal", {});
    agents.projectUpdate(project.id, "Proofreading complete");
    const snapshot = { ...agents.snapshot(), issueRows: [{ taskID: "req", rowID: issue, assigned: true }] };
    const filtered = personalPriorities(store, snapshot, today, undefined, false,
      { github: false, conversation: false, mail: false, page: false });
    expect(filtered.open).toHaveLength(1);
    expect(filtered.open[0]).toMatchObject({ rowID: id, priority: { sources: [] } });
    expect(filtered.projects).toEqual([]);
    const visible = personalPriorities(store, snapshot, today, undefined, false, { page: true });
    expect(visible.open[0]?.priority?.sources.map(s => s.kind).sort()).toEqual(["chat", "mail"]);
    expect(visible.open[0]?.priority?.sources.map(taskSourceLink)).toContain(objectLink({ type: "run", id: run.id }));
    expect(visible.projects).toMatchObject([{ projectID: project.id, progress: "Proofreading complete" }]);
  });

  it("ranks neglected goals by last activity and reports progress without creating a task or treating a chat question as work", () => {
    const { store, agents, time, view } = setup();
    time(dayStart(today, -20));
    const old = agents.createProject("First", { goal: "Complete review" });
    const paused = agents.createProject("Paused", { goal: "Do this later" });
    agents.updateProject(paused.id, { status: "paused" });
    time(dayStart(today, -10));
    const next = agents.createProject("Second", { goal: "Check wording" });
    time(today);
    const project = agents.createProject("First", { goal: "Ship release" });
    store.transact("Milestone", tx => updateRecord<ProjectData>(tx, PROJECT_TYPE, project.id, p => {
      p.milestones = [{ id: "m", name: "Signed off", day: "2026-12-31", doneAt: today }];
    }));
    agents.say("How is First going?");
    const before = store.revision;
    const result = view();
    expect(result.projects.map(p => p.projectID)).toEqual([old.id, next.id, project.id]);
    expect(result.projects[0]).toMatchObject({ goal: old.data.goal, lastMs: dayStart(today, -20), neglected: true, next: expect.stringContaining("Complete review") });
    expect(result.projects[2]).toMatchObject({ neglected: false, progress: "Completed · Signed off", progressID: project.id });
    expect(result.open).toEqual([]);
    expect(store.revision).toBe(before);
  });
});
