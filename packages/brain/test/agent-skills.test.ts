// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Skills und Verbindungen je Agent (Elija 11.12.2026, Multica-Abgleich).
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentBrain, AgentStore, connectionsFor, fromMs, type Connection } from "../src/index.js";

function setup() {
  let t = fromMs(Date.UTC(2026, 11, 11, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  return { store, agents: new AgentStore(store), brain: new AgentBrain(store) };
}

describe("Skills je Agent", () => {
  it("feste Skills stehen im System-Text jedes Laufs; ausgeschaltete und gelöschte fallen weg", () => {
    const { agents, brain } = setup();
    brain.ensure();
    const tone = brain.saveSkill({ name: "House tone", description: "How we write", body: "Short sentences. No jargon." });
    const off = brain.saveSkill({ name: "Old", description: "", body: "never" });
    brain.setSkillEnabled(off.id, false);
    const a = agents.createAgent({ name: "Writer", role: "writes posts", skills: [tone.id, off.id, "missing", tone.id] });
    expect(a.data.skills).toEqual([tone.id, off.id, "missing"]);
    const run = agents.assign({ agentID: a.id }, "Draft the launch post");
    expect(run.data.system).toContain("You are Writer, writes posts.");
    expect(run.data.system).toContain("## Skill: House tone");
    expect(run.data.system).toContain("Short sentences. No jargon.");
    expect(run.data.system).not.toContain("never");
    const schedule = agents.createSchedule("Post", "every 2h", "Draft", { agentID: a.id });
    const scheduled = agents.fireDueSchedule(schedule.id, Date.now() + 3 * 3_600_000);
    expect(scheduled?.data.system).toBe(run.data.system);
    const byEvent = agents.fireRoutine(schedule.id, { kind: "manual" });
    expect(byEvent?.data.system).toBe(run.data.system);
    const squad = agents.createSquad({ name: "Launch", leaderID: a.id, memberIDs: [] });
    const lead = agents.assign({ squadID: squad.id }, "Prepare a launch");
    expect(lead.data.system).toContain("## Skill: House tone");
    expect(lead.data.system).not.toContain("never");
    expect(agents.updateAgent(a.id, { skills: [] }).data.skills).toBeUndefined();
  });

  it("Verbindungen: Liste setzen und auf „alle“ zurück; connectionsFor schränkt danach ein", () => {
    const { agents } = setup();
    const a = agents.createAgent({ name: "Scout", connections: ["c1"] });
    expect(a.data.connections).toEqual(["c1"]);
    const conn = (id: string) => ({ id, name: id, createdAt: 0, updatedAt: 0, data: { enabled: true, exposeToAgents: true } }) as unknown as Connection;
    expect(connectionsFor([conn("c1"), conn("c2")], { agent: a.data }).map((c) => c.id)).toEqual(["c1"]);
    expect(agents.updateAgent(a.id, { connections: null }).data.connections).toBeUndefined();
  });
});
