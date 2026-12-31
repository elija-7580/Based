// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { expect, it } from "vitest";
import { SyncService } from "../src/sync.js";

it.each(["answer", "cancel", "different question", "changed lead"] as const)(
  "applies only the first matching project clarification · %s", outcome => {
    const db = openNodeDatabase(":memory:");
    const sync = new SyncService(db, { executesTasks: true });
    const agents = new AgentStore(sync.store);
    try {
      const project = agents.createProject("Demo", { createLead: true });
      const agentID = agents.createAgent({ name: "Analyst" }).id;
      const squadID = agents.createSquad({ name: "Team", leaderID: project.data.lead!.agentID, memberIDs: [agentID] }).id;
      const target = { ...project.data.lead!, squadID };
      agents.updateProject(project.id, { lead: target });
      const lead = agents.messageProject(project.id, "Prepare a report", target);
      const part = agents.assign({ agentID }, "Measure area", {
        parentID: lead.id, projectID: project.id, squadID, squadPart: true,
      });
      agents.updateRun(lead.id, { status: "done", result: "Assigned." });
      const question = { id: "q1", text: "Which unit?" };
      agents.updateRun(part.id, { status: "needsYou", squadQuestion: question, result: question.text });
      const answer = (node: string, text: string) => {
        const store = new WorkspaceStore({ node, persistence: new MemoryPersistence() });
        store.applyRemote(sync.store.allRecords());
        new AgentStore(store).answerTeamQuestion(project.id, lead.id, part.id, question.id, text);
        return store.allRecords().find(r => r.kind === "block" && r.data.id === part.id)!;
      };
      const a = answer("phone", "square meters");
      const b = answer("mac", "square feet");
      const stale = sync.store.allRecords().find(r => r.kind === "block" && r.data.id === part.id)!;
      const push = (record: typeof a) => sync.push({ records: [record] });
      const data = () => agents.run(part.id)!.data;
      if (outcome === "cancel") agents.stopRun(part.id);
      if (outcome === "different question") agents.updateRun(part.id, { squadQuestion: { ...question, id: "q2" } });
      if (outcome === "changed lead") agents.updateProject(project.id, { lead: { agentID } });
      const before = data();
      push(a);
      push(stale);
      push(b);
      push(a);
      if (outcome === "answer") {
        expect(data()).toMatchObject({ status: "queued", retryCount: 1, foreign: true,
          squadQuestion: { ...question, answer: "square meters" } });
        expect(data().approval).toBeUndefined();
        expect(data().resume).toBeUndefined();
        expect(agents.claimRun(part.id, "server")).toBe(true);
        push(b);
        expect(data().status).toBe("running");
        agents.updateRun(part.id, { status: "done", result: "Area is 25 square meters.", lease: null });
        const finished = data();
        push(b);
        push(stale);
        expect(data()).toEqual(finished);
      } else {
        expect(data()).toEqual(before);
        if (outcome === "cancel") {
          expect(data().squadQuestion).toBeUndefined();
          expect(agents.retryRun(part.id)?.data.status).toBe("queued");
          expect(agents.claimRun(part.id, "server")).toBe(true);
        }
      }
      expect(agents.runs().map(r => r.id).sort()).toEqual([lead.id, part.id].sort());
    } finally {
      sync.close();
      db.close();
    }
  },
);
