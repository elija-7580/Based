// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AgentStore, CONVERSATION_RESULT_CHARS } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import type { StoreClient } from "../worker/client.js";
import { projectThread } from "./projectThread.js";
import { RequestEntry } from "./RequestEntry.js";

const mock = vi.hoisted(() => ({ transcript: "", runID: "" }));
vi.mock("./ChatMessages.js", () => ({ AnswerMarkdown: ({ text }: { text: string }) => text }));
vi.mock("../home/RunWait.js", () => ({ RunWait: () => null }));
vi.mock("../home/hooks.js", () => ({
  useRunEvents: (_: unknown, chatID?: string) => chatID === "turn" ? [{ type: "text", text: mock.transcript }] : [],
}));
vi.mock("../tasks/runtime.js", () => ({
  tasksRuntime: () => ({ getState: () => ({ approvals: [
    { runID: mock.runID, callID: "one", name: "create_page", input: { title: "Release plan" } },
  ] }) }),
}));

const question = "Which milestones do we need to reach before launch? Include all dates and the rollout plan, too.";
function fixture() {
  const store = new AgentStore(new WorkspaceStore({ node: "demo", persistence: new MemoryPersistence() }));
  const project = store.createProject("Demo", { createLead: true });
  const run = store.messageProject(project.id, question, project.data.lead!);
  const render = (projectID = project.id, writable = true, id?: string) => {
    const snap = store.snapshot();
    const entry = projectThread(snap, projectID).find(e => !id || e.runs.some(item => item.id === id));
    const client = { getState: () => ({ agents: snap }) } as unknown as StoreClient;
    const runner = { confirm: vi.fn(), dismiss: vi.fn(), answer: vi.fn(), retry: vi.fn(), undo: vi.fn() };
    return renderToStaticMarkup(<RequestEntry entry={entry!} client={client} runner={runner} projectName={() => "Demo project"}
      writable={writable} disabled={false} busy={false} act={vi.fn()} onNavigate={vi.fn()} />);
  };
  return { store, run, render };
}

describe("project requests", () => {
  it("keeps a direct question and progress together and hides late text after stop", () => {
    const { store, run, render } = fixture();
    expect(store.snapshot().tasks).toHaveLength(0);
    mock.transcript = "Checking the schedule.";
    store.updateRun(run.id, { status: "running", chatID: "turn", writeTracking: true });
    const running = render();
    expect(running).toContain(question);
    expect(running).toContain('data-status="running"');
    expect(running).toContain(mock.transcript);
    expect(running).toContain("Stop");
    store.updateRun(run.id, { status: "needsYou", result: "Which date works?" });
    expect(render()).toContain("Which date works?");
    store.updateRun(run.id, { status: "cancelled", result: "Cancelled by user." });
    mock.transcript = "Late result";
    const stopped = render();
    expect(stopped).not.toContain(mock.transcript);
    expect(stopped).toContain("Cancelled by user.");
    expect(stopped).toContain("Retry");
    store.restartRun(run.id, 0);
    store.updateRun(run.id, { status: "running" });
    expect(render()).not.toContain(mock.transcript);
    store.updateRun(run.id, { status: "done", result: "Checked the schedule." });
    expect(render()).toContain("Checked the schedule.");
  });

  it.each([280, CONVERSATION_RESULT_CHARS])("recovers a longer answer from the same transcript at %i characters", limit => {
    const { store, run, render } = fixture();
    mock.transcript = "A".repeat(limit) + " Launch on Tuesday.";
    store.updateRun(run.id, { status: "done", chatID: "turn", result: mock.transcript.slice(0, limit) });
    expect(render()).toContain("Launch on Tuesday.");
    mock.transcript = "Unrelated answer";
    expect(render()).not.toContain("Unrelated answer");
  });

  it("offers a one-time decision only for the current run, call and arguments", () => {
    const { store, run, render } = fixture();
    expect(store.main().permissions.mode).toBe("askEdits");
    const approval = { callID: "one", name: "create_page", arguments: { title: "Release plan" } };
    store.updateRun(run.id, { status: "needsYou", approval });
    mock.runID = "another";
    expect(render()).toContain("Waiting for the current request to sync.");
    expect(render()).not.toContain("run-approval");
    mock.runID = run.id;
    expect(render(undefined, false)).not.toContain("run-approval");
    const current = render();
    expect(current).toContain("run-approval");
    expect(current).toContain("Release plan");
    expect(current).toContain(" · Demo project");
    expect(current).not.toContain("Always allow");
    store.updateRun(run.id, { approval: { ...approval, arguments: { title: "Changed" } } });
    expect(render()).not.toContain("run-approval");
  });

  it("withholds actions for a different device, an unconfirmed effect and a late decision", () => {
    const { store, run, render } = fixture();
    mock.runID = run.id;
    const approval = { callID: "one", name: "create_page", arguments: { title: "Release plan" },
      scope: { id: "scope", runID: run.id, agentID: run.data.agentID, attempt: "0.0", projectID: run.data.projectID!,
        effect: "write" as const, expiresAt: Date.now() + 60_000, deviceID: "other-mac" } };
    store.updateRun(run.id, { status: "needsYou", approval });
    expect(render()).not.toContain("run-approval");
    store.updateRun(run.id, { approval: { callID: "one", name: approval.name, arguments: approval.arguments }, pendingEffect: "private-call" });
    const waiting = render();
    expect(waiting).toContain("Check the outcome");
    expect(waiting).not.toContain("private-call");
    expect(waiting).not.toContain("run-approval");
    store.updateRun(run.id, { status: "cancelled", result: "Stopped" });
    expect(render()).not.toContain("run-approval");
    expect(render()).not.toContain("Waiting for confirmation");
  });

  it("shows a task run’s assigned device and offers Stop only until it finishes", () => {
    const { store, run, render } = fixture();
    const projectID = run.data.projectID!;
    const task = store.createTask("Check agenda", { projectID });
    const job = store.createRun({ kind: "subagent", status: "running", title: "Check agenda", taskID: task.id,
      agentID: run.data.agentID, projectID, deviceID: "workshop-mac" });
    const draw = (writable = true) => render(projectID, writable, job.id);
    expect(draw()).toContain("Assigned to workshop-mac");
    expect(draw()).toContain("Stop");
    expect(draw(false)).not.toContain("Stop");
    store.updateRun(job.id, { status: "done", result: "Checked" });
    expect(draw()).not.toContain("Stop");
  });

  it("keeps the main agent's question in the identically named project without a lead", () => {
    const { store, render } = fixture();
    const other = store.createProject("Demo");
    const task = store.createTask("Set the date.", { projectID: other.id });
    store.apply(task.id, { type: "understand" });
    const ask = { id: "ask", type: "ask" as const, question: "Which date?", options: ["Tuesday", "Friday"], reason: "", confidence: 1 };
    store.apply(task.id, { type: "planned", plan: { actions: [ask] }, decisions: { ask: "ask" }, next: "question",
      question: { actionID: ask.id, text: ask.question, options: ask.options } });
    const html = render(other.id);
    expect(html).toContain("Which date?");
    expect(html).toContain("Tuesday");
    expect(html).not.toContain(question);
  });
});

it("shows a decision and both late findings once, with controls on the original project entry", () => {
  const { store, run, render: draw } = fixture();
  const member = store.createAgent({ name: "Analyst" });
  const squad = store.createSquad({ name: "Workshop", leaderID: run.data.agentID, memberIDs: [member.id] });
  const projectID = run.data.projectID!;
  store.updateProject(projectID, { lead: { agentID: run.data.agentID, squadID: squad.id } });
  const lead = store.messageProject(projectID, "Check the workshop", { ...store.projects()[0]!.data.lead! });
  const part = { kind: "subagent", status: "queued", projectID, parentID: lead.id, squadID: squad.id, squadPart: true, agentID: member.id } as const;
  const first = store.createRun({ ...part, title: "Count seats" });
  const second = store.createRun({ ...part, title: "Check date" });
  store.updateRun(lead.id, { status: "done", result: "Assigned both." });
  const render = (id = projectID, writable = true) => draw(id, writable, lead.id);
  const pending = render();
  expect(pending).toContain("Analyst");
  expect(pending).toContain("Pause");
  expect(pending).toContain("Priority");
  expect(pending).not.toContain("Assigned both.");
  expect(render(projectID, false)).not.toContain("Pause");
  store.updateRun(first.id, { status: "done", result: "37 seats." });
  store.updateRun(second.id, { status: "needsYou", squadQuestion: { id: "day", text: "Which Friday?" } });
  expect(render()).toContain("Which Friday?");
  expect(render()).toContain("Send answer");
  expect(render(projectID, false)).not.toContain("Send answer");
  store.updateRun(second.id, { status: "done", result: "Done.", squadQuestion: { id: "day", text: "Which Friday?", answer: "Next Friday" } });
  expect(render()).toContain("No confirmed findings");
  expect(render()).not.toContain("Assigned both.");
  store.updateRun(second.id, { status: "done", result: "Friday confirmed." });
  const ready = render();
  expect(ready.match(/thread-result/g)).toHaveLength(1);
  expect(ready.match(/37 seats\./g)).toHaveLength(1);
  expect(ready.match(/Friday confirmed\./g)).toHaveLength(1);
  expect(ready).not.toContain("Send answer");
  expect(ready).toContain("Which Friday?");
  expect(ready).toContain("Your answer · Next Friday");
});
