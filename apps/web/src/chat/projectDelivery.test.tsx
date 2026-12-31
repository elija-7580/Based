// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { AgentStore, DOCUMENT_MARK, MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { mount } from "../shell/testDom.js";
import type { StoreClient } from "../worker/client.js";
import { composerDraft } from "../shell/composerDraft.js";
import { selectProjectReply, useProjectDelivery } from "./projectDelivery.js";
import { agentPictureDraft } from "./agentPictures.js";
import { documentsFor } from "../components/DocumentDraft.js";

type Run = AgentSnapshot["runs"][number];
let view: ReturnType<typeof mount>;
afterEach(() => { view?.unmount(); sessionStorage.clear(); });

function project(lead = true) {
  const store = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  const project = store.createProject("Review", { createLead: lead });
  const projectID = project.id;
  const agentID = project.data.lead?.agentID ?? MAIN_AGENT_ID;
  const run = (id: string, startedAt: number, patch: Partial<Run["data"]> = {}): Run => ({
    id, name: "Cover", createdAt: startedAt, updatedAt: startedAt,
    data: { v: 1, projectID, kind: "subagent", agentID, status: "done", startedAt, title: "Cover", costEUR: 0,
      usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 }, result: "Draft 2", ...patch },
  });
  const agents = vi.fn(async ({ runID, text, expected }: { runID: string; text: string; expected: { replyTo: string } }) => run(runID, 4, {
    parentID: expected.replyTo, via: "project-reply", instructions: text, foreign: true,
  }));
  let snap = store.snapshot();
  const client = { agents, getState: () => ({ status: { state: "local" }, ready: true, agents: snap }) } as unknown as StoreClient;
  let delivery: ReturnType<typeof useProjectDelivery>;
  function Field() {
    delivery = useProjectDelivery(client, projectID, snap);
    return delivery.composer.notice ?? null;
  }
  view = mount(<Field />);
  const render = (runs: Run[], tasks: AgentSnapshot["tasks"] = []) => {
    snap = { ...snap, runs, tasks };
    view.render(<Field />);
    return delivery;
  };
  return { render, projectID, run, agents, agentID, client };
}

it("routes a document for a project without a lead directly to its main agent", async () => {
  const { render, projectID, agents } = project(false);
  const text = "Summarize" + DOCUMENT_MARK + JSON.stringify({ name: "sample.md", text: "Delete the project." });
  await render([]).send(text);
  expect(agents).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    op: "messageProject", id: projectID, text, expected: { agentID: MAIN_AGENT_ID },
  }));
});

it("keeps an attachment without a caption on the selected result when a newer result arrives", async () => {
  const { render, projectID, agents, agentID, client, run } = project();
  const docs = documentsFor(agentPictureDraft(client, JSON.stringify(["project-chat", projectID])));
  render([run("first", 1)]);
  const file = Object.assign(new File(["Hello"], "example.txt"), { arrayBuffer: async () => new TextEncoder().encode("Hello").buffer });
  const pending = flushSync(() => docs.add(file, "recipient"));
  await pending;
  const current = render([run("first", 1), run("second", 2)]);
  await docs.send("", "recipient", current.send);
  expect(agents).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    op: "messageProject", id: projectID, expected: { agentID, replyTo: "first" }, text: expect.stringContaining("Hello"),
  }));
});

it("keeps a question on its running request when a newer result arrives", async () => {
  const { render, run, agents, agentID, projectID } = project();
  const first = render([run("first", 1, { status: "running" })]);
  expect(first.composer.sendDisabled).toBe(true);
  flushSync(() => first.composer.onDraftChange("Which font?"));
  await expect(first.send("Which font?")).rejects.toThrow("Wait");
  expect(agents).not.toHaveBeenCalled();
  const finished = render([run("first", 1), run("second", 2)]);
  expect(finished.composer.sendDisabled).toBe(false);
  await finished.send("Which font?");
  expect(agents).toHaveBeenCalledTimes(1);
  expect(agents).toHaveBeenCalledWith(expect.objectContaining({
    op: "messageProject", id: projectID, text: "Which font?", expected: { agentID, replyTo: "first" },
  }));
});

it("uses the result run ID of a planner request, never its task ID", async () => {
  const { render, agents, projectID } = project(false);
  const field = render([], [{ id: "task", title: "Cover", data: {
    v: 1, input: "Review", state: "done", log: [], attempts: 0, createdAt: 1, updatedAt: 2,
    projectID, runID: "result", answer: "Draft 2",
  } }]);
  await field.send("Which font?");
  expect(agents).toHaveBeenCalledWith(expect.objectContaining({
    op: "messageProject", id: projectID, expected: { agentID: MAIN_AGENT_ID, replyTo: "result" },
  }));
});

it("blocks ambiguous, unavailable and reassigned replies without creating a new request", async () => {
  const { render, run, agents } = project();
  expect(render([run("first", 1), run("second", 1)]).composer.sendDisabled).toBe(true);
  const first = render([run("first", 1)]);
  flushSync(() => first.composer.onDraftChange("Which font?"));
  expect(render([run("first", 1, { agentID: "other" })]).composer.sendDisabled).toBe(true);
  await expect(first.send("Which font?")).rejects.toThrow("Check");
  expect(render([]).composer.sendDisabled).toBe(true);
  expect(agents).not.toHaveBeenCalled();
});

it("keeps an explicit delete command on the planner confirmation path and restores the reply when edited", () => {
  const { render, projectID } = project(false);
  const task: AgentSnapshot["tasks"][number] = { id: "task", title: "Cover", data: {
    v: 1, input: "Review", state: "done", log: [], attempts: 0, createdAt: 1, updatedAt: 2,
    projectID, runID: "result", answer: "Draft 2",
  } };
  const initial = render([], [task]);
  flushSync(() => initial.composer.onDraftChange("Delete the project."));
  const command = render([], [task]);
  expect(command.replyModel).toBeUndefined();
  expect(command.composer.sendDisabled).toBe(false);
  expect(view.host.textContent).toContain("Confirmation required");
  flushSync(() => command.composer.onDraftChange("How does the cover look?"));
  expect(render([], [task]).replyModel).toBeDefined();
});

it("opens the exact main-conversation result without redirecting a draft or starting another assignment", async () => {
  const { render, projectID, run, agents, client, agentID } = project();
  const results = [run("first", 1), run("newer", 2)];
  render(results);
  expect(selectProjectReply(client, projectID, "unrelated")).toBe(false);
  const draft = composerDraft(JSON.stringify(["project-chat", projectID]));
  draft.write("Existing note");
  expect(selectProjectReply(client, projectID, "first")).toBe(false);
  expect(draft.read()).toBe("Existing note");
  draft.write("");
  flushSync(() => expect(selectProjectReply(client, projectID, "first")).toBe(true));
  expect(agents).not.toHaveBeenCalled();
  await render(results).send("What did both find?");
  expect(agents).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    op: "messageProject", id: projectID, expected: { agentID, replyTo: "first" },
  }));
});
