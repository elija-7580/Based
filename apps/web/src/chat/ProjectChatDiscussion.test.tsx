// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { AgentStore } from "@based/brain";
import { derivedID, MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it, vi } from "vitest";
import { mount, settle } from "../shell/testDom.js";
import type { StoreClient } from "../worker/client.js";
import { ProjectChatDiscussion } from "./ProjectChatDiscussion.js";

vi.mock("../components/PageDiscussion.js", () => ({ PageDiscussion: () => null }));

it("posts only after explicit review to the same open thread and checks access again", async () => {
  const store = new AgentStore(new WorkspaceStore({ node: "demo", persistence: new MemoryPersistence() }));
  const project = store.createProject("Launch");
  store.projectUpdate(project.id, "Notes");
  const pageID = store.projects()[0]!.data.pageID!;
  const agent = store.createAgent({ name: "Reviewer" });
  const other = store.createAgent({ name: "Reviewer" });
  const root = { id: "discussion", body: "Which date?", name: "Ann" };
  store.createRun({ kind: "subagent", status: "done", agentID: agent.id, projectID: project.id, title: "Check date",
    result: "Wednesday", via: "project-comment", projectComment: { pageID, threadID: root.id, revision: derivedID("project-comment", root.body) } });
  const snap = store.snapshot();
  let canComment = true;
  const agents = vi.fn(async () => ({ canComment, comments: [root] }));
  const client = { agents, getState: () => ({ ready: true, titles: new Map([[pageID, "Notes"]]), agents: snap, status: { state: "local" } }) } as unknown as StoreClient;
  const view = mount(<ProjectChatDiscussion client={client} projectID={project.id} pageID={pageID} snap={snap} writable />);
  try {
    view.press("Ask about a comment"); await settle();
    expect(view.button("Ask agent")?.disabled).toBe(true);
    view.press("Review reply");
    expect(agents).toHaveBeenCalledTimes(1);
    canComment = false;
    view.press("Post reviewed reply"); await settle();
    expect(view.text()).toContain("need comment access");
    expect(agents).toHaveBeenCalledTimes(2);
    canComment = true;
    const run = snap.runs[0]!.data;
    run.agentID = other.id;
    view.press("Post reviewed reply"); await settle();
    expect(view.text()).toContain("discussion changed");
    expect(agents).toHaveBeenCalledTimes(3);
    run.agentID = agent.id;
    view.press("Post reviewed reply"); await settle();
    expect(agents).toHaveBeenLastCalledWith({ op: "pageDiscussion", pageID, message: { threadID: root.id, body: "Asked by the workspace owner · Reviewer\nWednesday" } });
  } finally { view.unmount(); }
});
