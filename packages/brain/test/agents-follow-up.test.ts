// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Nachfrage an einen beendeten Lauf (11.12.2026, Vorbild Orca): neuer Lauf desselben Agenten mit dem Zusammenhang.
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, fromMs, MAIN_AGENT_ID } from "../src/index.js";

async function setup() {
  let t = fromMs(Date.UTC(2026, 11, 11, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  return { agents: new AgentStore(store) };
}

describe("Nachfrage an einen Lauf", () => {
  it("neuer Lauf desselben Agenten mit früherer Aufgabe und Ergebnis, Verweis auf den alten", async () => {
    const { agents } = await setup();
    const res = agents.createAgent({ name: "Researcher" });
    const p = agents.createProject("Launch");
    const a = agents.assign({ agentID: res.id }, "Compare pricing of three competitors", { projectID: p.id });
    agents.updateRun(a.id, { status: "done", result: "A: 10 €, B: 12 €, C: 9 €" });
    const f = agents.followUp(a.id, "Now write a short summary for the team");
    expect(f.data).toMatchObject({ status: "queued", agentID: res.id, parentID: a.id, projectID: p.id, title: "Now write a short summary for the team" });
    expect(f.data.instructions).toContain("Now write a short summary for the team");
    expect(f.data.instructions).toContain('earlier task "Compare pricing of three competitors"');
    expect(f.data.instructions).toContain("A: 10 €, B: 12 €, C: 9 €");
    expect(agents.run(a.id)!.data.status).toBe("done");
  });

  it("gescheiterter Lauf: Ergebnis als nicht fertig markiert; Squad-Auftrag geht wieder an den Squad", async () => {
    const { agents } = await setup();
    const q = agents.createSquad({ name: "Launch", leaderID: MAIN_AGENT_ID, memberIDs: [] });
    const a = agents.assign({ squadID: q.id }, "Plan the launch", { assignee: `squad:${q.id}` });
    agents.updateRun(a.id, { status: "failed", result: "Ran out of budget" });
    const f = agents.followUp(a.id, "Try again with only the first phase");
    expect(f.data.squadID).toBe(q.id);
    expect(f.data.instructions).toContain("Earlier result (it did not finish):\nRan out of budget");
  });

  it("offene Läufe und leere Nachfragen werden abgelehnt", async () => {
    const { agents } = await setup();
    const a = agents.assign({ agentID: MAIN_AGENT_ID }, "Do it");
    expect(() => agents.followUp(a.id, "more")).toThrow(/still open/);
    agents.updateRun(a.id, { status: "done" });
    expect(() => agents.followUp(a.id, "  ")).toThrow(/next/);
    expect(() => agents.followUp("nope", "x")).toThrow(/no longer exists/);
  });
});
