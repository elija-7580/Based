// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, WorkspaceStore, createBoardPage, squadPerson } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, MAIN_AGENT_ID, delegateTask, domain, routeAssignment } from "../src/index.js";

function workspace() {
  const store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });
  const team = new AgentStore(store);
  const ada = team.createAgent({ name: "Ada", role: "Research und Analyse" });
  const squad = team.createSquad({ name: "Editorial team", leaderID: ada.id, memberIDs: [] });
  return { store, team, ada, squad };
}

describe("assignment routing", () => {
  it("matches whole words across names and roles, with stable fallback on ties and no matches", () => {
    const { team, ada, squad } = workspace();
    const main = { agentID: MAIN_AGENT_ID };
    const route = (text: string) => routeAssignment(team.snapshot(), text);
    expect(route("Research launch partners")).toEqual({ agentID: ada.id });
    expect(route("ANALYSE: Stand der Kampagne")).toEqual({ agentID: ada.id });
    expect(route("Send an editorial brief")).toEqual({ squadID: squad.id });
    expect(route("Check team adaptability and analytical thinking")).toEqual(main);
    team.createAgent({ name: "Owen", role: "Research" });
    expect(route("Research launch partners")).toEqual(main);
    expect(route("@Ada, research this")).toEqual({ agentID: ada.id });
    expect(route("")).toEqual(main);
    expect(routeAssignment({}, "No agents")).toEqual(main);
  });

  it("persists the previewed squad, its leader, source and Tasks record exactly once", () => {
    const { team, store, ada, squad } = workspace();
    const board = createBoardPage(store, { title: "Research" });
    const text = "Prepare an editorial plan";
    const to = routeAssignment(team.snapshot(), text);
    const result = delegateTask(store, team, { to, text, source: { type: "page", id: board } });
    if (result.status !== "assigned") throw new Error(result.status);
    const { run, rowID } = result;
    expect(run.data).toMatchObject({ taskRowID: rowID, agentID: ada.id, squadID: squad.id, assignee: squadPerson(squad.id) });
    expect(JSON.stringify(store.blocks.get(rowID)?.values)).toContain(squadPerson(squad.id));
    expect(domain.objectLinks(store).filter(l => l.data.a.id === board).map(l => l.data.b.id).sort()).toEqual([rowID, run.id].sort());
    expect(delegateTask(store, team, { to, rowID, text }).status).toBe("duplicate");
    expect(team.runs()).toHaveLength(1);
  });

  it("rolls back a conflicting project on a repeated assignment", () => {
    const { team, store } = workspace();
    const text = "Research partners";
    const to = routeAssignment(team.snapshot(), text);
    const first = team.createProject("One");
    const other = team.createProject("Two");
    const result = delegateTask(store, team, { text, to, projectID: first.id });
    if (result.status !== "assigned") throw new Error(result.status);
    const row = JSON.stringify(store.blocks.get(result.rowID)?.values);
    expect(delegateTask(store, team, { text, to, rowID: result.rowID, projectID: other.id }))
      .toMatchObject({ status: "rejected", reason: "project-conflict" });
    expect(JSON.stringify(store.blocks.get(result.rowID)?.values)).toBe(row);
    expect(team.runs()).toHaveLength(1);
    expect(team.runs()[0]!.data.projectID).toBe(first.id);
  });

  it("never reroutes an unavailable or disallowed recipient behind the user's back", () => {
    const { team, store, ada } = workspace();
    const text = "Research launch partners";
    const to = routeAssignment(team.snapshot(), text);
    team.updateAgent(ada.id, { writeScope: { databases: [], pages: [] } });
    const count = store.blocks.size;
    expect(delegateTask(store, team, { text, to })).toMatchObject({ status: "rejected", reason: "scope" });
    expect(store.blocks.size).toBe(count);
    team.deleteAgent(ada.id);
    expect(delegateTask(store, team, { text, to })).toMatchObject({ status: "rejected", reason: "unknown-agent" });
    expect(team.runs()).toHaveLength(0);
  });
});
