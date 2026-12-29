// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { AgentStore, planProgress, type PlanNode } from "../src/index.js";

const steps: PlanNode[] = [
  { id: "prepare", title: "Prepare" },
  { id: "check", title: "Check", dependsOn: ["prepare"] },
  { id: "finish", title: "Finish", dependsOn: ["check"] },
];

function started(nodes: PlanNode[] = steps) {
  const store = new WorkspaceStore({ node: "plans", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const plan = agents.startPlan(agents.createPlan({ name: "Review", nodes }).id);
  const run = (step: string) => plan.data.nodes.find(n => n.id === step)!.runID!;
  const progress = () => planProgress(agents.plan(plan.id)!.data, agents.runs());
  return { agents, plan, run, progress };
}

it.each(["failed", "cancelled"] as const)("does not leave a plan running after a %s final step", status => {
  const { agents, run, progress } = started();
  agents.updateRun(run("prepare"), { status: "done" });
  agents.updateRun(run("check"), { status: "done" });
  agents.updateRun(run("finish"), { status });
  expect(progress()).toMatchObject({ status: "failed", done: 2, total: 3 });
  agents.retryRun(run("finish"));
  expect(progress().status).toBe("running");
  agents.updateRun(run("finish"), { status: "done" });
  expect(progress()).toMatchObject({ status: "done", done: 3 });
});

it("recognizes an entire stalled chain while leaving its queued steps untouched", () => {
  const { agents, run, progress } = started();
  agents.updateRun(run("prepare"), { status: "failed" });
  expect(progress()).toMatchObject({ status: "failed", needsYou: ["check"] });
  expect(agents.run(run("finish"))?.data.status).toBe("queued");
  agents.retryRun(run("prepare"));
  expect(progress()).toMatchObject({ status: "running", needsYou: [] });
});

it("keeps an independent approval actionable when another branch failed", () => {
  const { agents, run, progress, plan } = started([...steps, { id: "other", title: "Second branch" }]);
  agents.updateRun(run("prepare"), { status: "failed" });
  agents.updateRun(run("other"), { status: "needsYou" });
  expect(progress()).toMatchObject({ status: "needsYou", needsYou: ["check", "other"] });
  agents.updateRun(run("other"), { status: "done" });
  expect(progress().status).toBe("failed");
  agents.cancelPlan(plan.id);
  expect(progress().status).toBe("cancelled");
});
