// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { openTasks } from "@based/brain/home";
import { expect, test } from "vitest";
import { createTaskTracker, MemoryPersistence, QueryEngine, WorkspaceStore } from "@based/core";
import { AgentStore, githubIssueRowID, mirrorIssueTask, type AgentSnapshot } from "@based/brain";
import { projectOnlyRows } from "./personalIssues.js";
import { taskCount } from "./TaskTracker.js";

test("100 project issues, two assigned, one adopted, no duplicated tracker rows", () => {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "issues" });
  const tracker = createTaskTracker(store, { parent: "w", workspace: true });
  new AgentStore(store).createProject("Website", { id: "website" });
  const tasks = Array.from({ length: 100 }, (_, number) => ({
    id: "issue" + number, data: { projectID: "website", githubIssue: { repo: "studio/site", number: number + 1, title: "Work", state: "open", assignedToAccount: number < 2 } },
  })) as unknown as AgentSnapshot["tasks"];
  for (const task of tasks) mirrorIssueTask(store, { ...task.data.githubIssue!, projectID: "website" });
  const excludeRows = projectOnlyRows(tasks, ["issue2", "issue1"]);
  expect(excludeRows.size).toBe(97);
  expect(openTasks(store, undefined, excludeRows)).toHaveLength(3);
  expect(taskCount(store, tracker.databaseID, excludeRows)).toBe("3 open");
  const view = [...store.views.values()].find(v => v.databaseID === tracker.databaseID)!;
  expect(new QueryEngine(store, { excludeRows }).run(view).rows).toHaveLength(3);
  expect(taskCount(store, tracker.databaseID)).toBe("100 open");
  tasks[0]!.data.githubIssue!.assignedToAccount = false;
  expect(projectOnlyRows(tasks, ["issue2"]).has(githubIssueRowID("website", "studio/site", 1))).toBe(true);
});
