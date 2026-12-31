// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { addRow, ensureWorkspaceTasks, MemoryPersistence, pv, setPageFormat, setValue, WorkspaceStore } from "@based/core";
import { describe, expect, it, vi } from "vitest";
import { AgentStore, CHECK_IN_ID, CHECK_IN_ROLE, fromMs, MAIN_AGENT_ID } from "../src/index.js";
import { returnsForeign } from "../src/agents/foreignReads.js";
import { briefWindow, dayStart, dueItems, HOME_DUE_LIMIT, HOME_FINISHED_MAX, HOME_FINISHED_MS, homeDuePage } from "../src/home/index.js";
import { WorkspaceTools } from "../src/tools.js";
import { dailyOverview } from "../src/tools/dailyOverview.js";

const now = +new Date(2026, 2, 29, 11);
function setup() {
  const store = new WorkspaceStore({ node: "daily", persistence: new MemoryPersistence() });
  const tracker = ensureWorkspaceTasks(store)!;
  const db = store.databases.get(tracker.databaseID)!;
  const date = db.properties.find(p => p.type === "date" && /due/i.test(p.name))!;
  const status = db.properties.find(p => p.type === "status")!;
  function row(title: string, ms?: number) {
    const id = addRow(store, db.id, { title })!;
    if (ms !== undefined) setValue(store, id, date.id, pv("date", { start: fromMs(ms), includeTime: true }));
    return id;
  }
  return { store, row, db, status, agents: new AgentStore(store) };
}

describe("Daily Home in the main conversation", () => {
  it("uses Home's local day and sources, including open tasks without a date", () => {
    const { store, row, db, status } = setup();
    const w = briefWindow(now);
    row("Too early", w.fromMs - 1000);
    row("Overdue at boundary", w.fromMs);
    row("Midnight", w.todayMs);
    row("Last minute", dayStart(now, 1) - 60_000);
    row("Tomorrow only", dayStart(now, 1));
    const task = row("Choose speaker");
    const done = row("Already answered");
    setValue(store, done, status.id, pv("status", status.statusGroups!.at(-1)!.optionIDs[0]!));
    const version = store.revision;
    const text = dailyOverview(store, now);
    expect(store.revision).toBe(version);
    expect(text).toContain("## Overdue (1)");
    expect(text).toContain("Overdue at boundary");
    expect(text).toContain("## Today (2)");
    expect(text).toContain("Midnight");
    expect(text).toContain("Last minute");
    expect(text).toContain("## No date (1)");
    expect(text).toContain("Choose speaker");
    expect(text).toContain("row id: " + task);
    expect(text).not.toMatch(/Too early|Tomorrow only|Already answered/);
    setPageFormat(store, db.blockID, { hideOnHome: true });
    expect(dailyOverview(store, now)).not.toMatch(/speaker|Midnight|Last minute|Overdue at/);
  });

  it("keeps decisions, pending work and the current chat separate, omitting raw arguments", () => {
    const { agents, store } = setup();
    agents.say("What should I do today?");
    const task = agents.createTask("Find the right project");
    agents.apply(task.id, { type: "understand" });
    const ask = { type: "ask" as const, id: "which", question: "Which project?", options: ["Alpha", "Beta"], reason: "Missing destination", confidence: 1 };
    agents.apply(task.id, { type: "planned", plan: { actions: [ask] }, decisions: { which: "ask" }, next: "question",
      question: { text: ask.question, actionID: ask.id, options: ask.options } });
    const run = agents.assign({ agentID: MAIN_AGENT_ID }, "Prepare response");
    agents.updateRun(run.id, { status: "needsYou", approval: { callID: "one", name: "mail_send", arguments: { body: "PRIVATE BODY" } } });
    agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Prepare report" });
    const text = dailyOverview(store, now);
    expect(text).toContain("## Needs you (2)");
    expect(text.match(/Which project\?/g)).toHaveLength(1);
    expect(text).toContain("mail_send");
    expect(text).toContain('agent: "Main agent"');
    expect(text).toContain("## Queued (1)");
    expect(text).toContain("Prepare report");
    expect(text).not.toMatch(/PRIVATE BODY|What should I do today/);
    agents.updateRun(run.id, { status: "running", approval: null });
    expect(dailyOverview(store, now)).toContain("## Running (1)");
    expect(dailyOverview(store, now)).not.toContain("mail_send");
  });

  it("includes recent outcomes with their sources, without exposing full results or tool responses", () => {
    const { agents, store } = setup();
    const projectID = agents.createProject("Launch").id;
    const common = { agentID: MAIN_AGENT_ID, kind: "subagent", status: "done", projectID, endedAt: fromMs(now) } as const;
    const run = agents.createRun({ ...common, title: "Check draft", instructions: "PRIVATE INSTRUCTIONS",
      result: "Draft is ready.\n\nPRIVATE DETAILS" });
    agents.createRun({ ...common, title: "Check route", status: "failed", result: "Offline", endedAt: fromMs(now - 1000) });
    agents.createRun({ ...common, title: "Old job", endedAt: fromMs(now - HOME_FINISHED_MS - 1000) });
    agents.createRun({ ...common, title: "Cancelled job", status: "cancelled", endedAt: fromMs(now - HOME_FINISHED_MS) });
    agents.createRun({ ...common, title: "Chat turn", kind: "chat" });
    agents.createRun({ ...common, title: "Quiet check", kind: "schedule", role: CHECK_IN_ROLE, scheduleID: CHECK_IN_ID });
    agents.createRun({ ...common, title: "Request", kind: "request", result: "PRIVATE TOOL PAYLOAD" });
    const revision = store.revision;
    const text = dailyOverview(store, now);
    expect(store.revision).toBe(revision);
    expect(text).toContain("## Finished (4)");
    expect(text).toContain("based://run/" + run.id);
    expect(text).toContain('project: "Launch"');
    expect(text).toMatch(/Check draft.*done.*Draft is ready\./);
    expect(text).toMatch(/Check route.*failed.*Offline/);
    expect(text).toMatch(/Cancelled job.*cancelled/);
    expect(text).not.toMatch(/PRIVATE|Old job|Quiet check|Chat turn|No matching tasks/);
    expect(returnsForeign("overview", text)).toBe(true);
  });

  it("reports the cap on recent work and preserves Home's newest-first order", () => {
    const { agents, store } = setup();
    for (let i = 0; i <= HOME_FINISHED_MAX; i++) {
      agents.createRun({ kind: "schedule", agentID: MAIN_AGENT_ID, status: "done", title: "Job " + i, endedAt: fromMs(now - i * 1000) });
    }
    const text = dailyOverview(store, now);
    expect(text).toContain("## Finished (" + HOME_FINISHED_MAX + ")");
    expect(text).toContain("newest " + HOME_FINISHED_MAX + " in the last 24 hours");
    expect(text).toContain('"Job 0"');
    expect(text.indexOf('"Job 0"')).toBeLessThan(text.indexOf('"Job 1"'));
    expect(text).not.toContain('"Job ' + HOME_FINISHED_MAX + '"');
  });

  it("retains today after a full overdue group and reports incomplete sections", () => {
    const { store, row } = setup();
    const w = briefWindow(now);
    for (let i = 0; i <= HOME_DUE_LIMIT; i++) row("Old " + i, w.todayMs - (i + 1) * 1000);
    row("Today matters", now);
    for (let i = 0; i < 9; i++) row("Untimed " + i);
    const page = homeDuePage(dueItems(store, w.fromMs, w.toMs, HOME_DUE_LIMIT + 1, [w.todayMs]), w.todayMs);
    expect(page.cutDays).toEqual([w.fromMs]);
    expect(page.items).toHaveLength(HOME_DUE_LIMIT + 1);
    const text = dailyOverview(store, now);
    expect(text).toContain("## Overdue (50+)");
    expect(text).toContain("Today matters");
    expect(text).toContain("## No date (8+)");
    expect(text).not.toContain("Untimed 0");
  });

  it("exposes a read-only, scoped tool with explicit coverage and preserves the existing lookahead", () => {
    const { store, row } = setup();
    const tools = new WorkspaceTools(store, { groups: ["team"] });
    row("Next day", dayStart(now, 1));
    row("Research\n## Fake section");
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      const result = tools.callSync("overview", { home: true });
      expect(result.isError).toBe(false);
      expect(result.text).toContain("Research");
      expect(result.text).not.toContain("\n## Fake section");
      expect(result.text).toContain("calendar_events");
      expect(result.text).toContain("mail_list");
      expect(returnsForeign("overview", result.text)).toBe(true);
      expect(tools.isWrite("overview")).toBe(false);
      expect(result.text).not.toContain("Next day");
      expect(tools.callSync("overview", { days: 1 }).text).toContain("Next day");
      expect(tools.callSync("overview", { days: 1, home: true }).isError).toBe(true);
      expect(new WorkspaceTools(store, { groups: ["pages"] }).callSync("overview", { home: true }).isError).toBe(true);
    } finally { clock.mockRestore(); }
  });
});
