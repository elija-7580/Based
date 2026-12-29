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
  const render = (projectID = project.id, writable = true) => {
    const snap = store.snapshot();
    const [entry] = projectThread(snap, projectID);
    const client = { getState: () => ({ agents: snap }) } as unknown as StoreClient;
    const runner = { confirm: vi.fn(), dismiss: vi.fn(), answer: vi.fn(), retry: vi.fn(), undo: vi.fn() };
    return renderToStaticMarkup(<RequestEntry entry={entry!} client={client} runner={runner} projectName={() => "Demo"}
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
    expect(render()).not.toContain("run-approval");
    mock.runID = run.id;
    expect(render(undefined, false)).not.toContain("run-approval");
    const current = render();
    expect(current).toContain("run-approval");
    expect(current).toContain("Release plan");
    expect(current).not.toContain("Always allow");
    store.updateRun(run.id, { approval: { ...approval, arguments: { title: "Changed" } } });
    expect(render()).not.toContain("run-approval");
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
