// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { briefText } from "../src/index.js";
import { derivedID, MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { AgentStore, answerOnly, changePageComment, commentOwner, pageDiscussion, postPageComment } from "../src/index.js";

it("keeps a reviewed comment scoped, deduplicates sends and rechecks the discussion before execution", () => {
  const store = new WorkspaceStore({ node: "one", persistence: new MemoryPersistence() });
  const s = new AgentStore(store);
  const a = s.createAgent({ name: "Analyst" }), b = s.createAgent({ name: "Editor" });
  const p = s.createProject("Launch");
  s.projectUpdate(p.id, "Project notes");
  const pageID = s.projects().find(v => v.id === p.id)!.data.pageID!;
  const root = postPageComment(store, pageID, { author: "user", authorID: "a", name: "Ann" }, "@Analyst https://example.org")!;
  postPageComment(store, pageID, { author: "user", authorID: "b", name: "Ben" }, "Another reply", root.id);
  expect(s.runs()).toEqual([]);
  const projectComment = { pageID, threadID: root.id, revision: derivedID("project-comment", root.body) };
  const id = crypto.randomUUID();
  const ask = (agentID: string, runID: string, project = p.id) =>
    s.messageProject(project, "Check this", { agentID, projectComment }, false, runID);
  expect(() => ask(a.id, id, s.createProject("Elsewhere").id)).toThrow(/discussion/);
  const first = ask(a.id, id);
  expect(ask(a.id, id).id).toBe(first.id);
  expect(() => ask(b.id, id)).toThrow(/another message/);
  const second = ask(b.id, crypto.randomUUID());
  expect(s.runs()).toHaveLength(2);
  expect(answerOnly(first.data)).toBe(true);
  expect(first.data.foreign).toBe(true);
  expect(briefText(s.contextPack(first.id))).toBe("");
  expect(s.claimRun(first.id, "test")).toBe(true);
  const before = store.revision;
  s.projectUpdate(p.id, "Private answer", first.id);
  expect(store.revision).toBe(before);
  changePageComment(store, pageID, root.id, commentOwner(), { resolved: true });
  expect(s.claimRun(second.id, "test")).toBe(false);
  expect(s.run(second.id)?.data.status).toBe("cancelled");
  expect(() => ask(a.id, crypto.randomUUID())).toThrow(/discussion/);
  expect(pageDiscussion(store, pageID)).toHaveLength(2);
});
