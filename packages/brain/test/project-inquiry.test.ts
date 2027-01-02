// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { said } from "../src/index.js";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { AgentStore, WorkspaceTools } from "../src/index.js";

it.each(["Was ist der Stand?", "What did both find?", "Wie weit sind die beiden", "Status?", "Who is waiting?", "Was haben beide geprüft", "Which files changed", "Wie läuft es?!", "Status."])(
  "a question cannot hand out work through a run tool · %s", async text => {
    const store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });
    const agents = new AgentStore(store);
    const tools = new WorkspaceTools(store, { groups: ["team"] });
    const p = agents.createProject("Workshop", { createLead: true });
    const member = agents.createAgent({ name: "Analyst" });
    const team = agents.createSquad({ name: "Studio", leaderID: p.data.lead!.agentID, memberIDs: [member.id] });
    const target = { ...p.data.lead!, squadID: team.id };
    agents.updateProject(p.id, { lead: target });
    const main = agents.say(said(text));
    expect(agents.claimRun(main.id, "local")).toBe(true);
    const request = { task: "Prepare report", project_id: p.id };
    expect(await tools.callForRun(main.id, "start_background_task", request)).toMatchObject({ isError: true });
    expect(() => agents.startBackground(main.id, { squadID: team.id }, said(request.task), "Report", p.id)).toThrow();
    const direct = agents.messageProject(p.id, said(text), target);
    expect(agents.claimRun(direct.id, "local")).toBe(true);
    expect(await tools.callForRun(direct.id, "delegate_task", { agent: member.id, task: "Prepare report" })).toMatchObject({ isError: true });
    expect(agents.runs()).toHaveLength(2);
    expect(agents.tasks()).toEqual([]);
    tools.dispose();
  });

it("stops only open direct parts and leaves completed findings, replies and other projects intact", () => {
  const store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });
  const a = new AgentStore(store);
  const p = a.createProject("Site", { createLead: true }), other = a.createProject("Site");
  const lead = a.messageProject(p.id, "Review", p.data.lead!);
  const squad = a.createSquad({ name: "Review", leaderID: lead.data.agentID, memberIDs: [] });
  const job = a.assign({ squadID: squad.id }, "Review plans", { projectID: p.id });
  const part = { kind: "subagent", title: "Check", status: "queued", agentID: lead.data.agentID,
    projectID: p.id, squadID: squad.id, squadPart: true, parentID: job.id } as const;
  const done = a.createRun({ ...part, status: "done", result: "Checked capacity" });
  const live = a.createRun(part);
  const elsewhere = a.createRun({ ...part, projectID: other.id });
  a.updateRun(job.id, { status: "done", result: "Assigned" });
  a.stopRun(job.id);
  a.stopRun(job.id);
  expect(a.run(live.id)?.data.status).toBe("cancelled");
  expect(a.run(done.id)?.data.result).toBe("Checked capacity");
  expect(a.run(elsewhere.id)?.data.status).toBe("queued");
  expect(a.run(lead.id)?.data.status).toBe("queued");
});
