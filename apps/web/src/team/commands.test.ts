// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fromMs, MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { describe, expect, it } from "vitest";
import { fits, parseTeamCommand, teamCommands } from "./commands.js";

const now = new Date(2026, 11, 11, 12).getTime();
const snap = {
  tasks: [], projects: [], spentEUR: 0, main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" } },
  agents: [{ id: "a1", name: "Researcher", createdAt: 0, updatedAt: 0, data: { v: 1, kind: "agent", permissions: { mode: "askEdits", rules: "" } } }],
  squads: [{ id: "q1", name: "Launch", createdAt: 0, updatedAt: 0, data: { v: 1, leaderID: "a1", memberIDs: [], createdAt: 0 } }],
  schedules: [{ id: "s1", name: "Morning briefing", createdAt: 0, updatedAt: 0, data: {} }],
  runs: [{ id: "r1", name: "r1", createdAt: 0, updatedAt: 0, data: { v: 1, kind: "subagent", status: "running", agentID: "a1", title: "Find sources", startedAt: fromMs(now - 1000), usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 }, costEUR: 0 } }],
} as unknown as AgentSnapshot;

describe("Agenten in ⌘K", () => {
  it("passt auf Wortanfänge", () => {
    expect([fits("res", "Researcher"), fits("assign res", "Assign a task to Researcher"), fits("xyz", "Researcher"), fits("", "x")]).toEqual([true, true, false, false]);
  });
  it("Agent: zuweisen und, wenn er arbeitet, zusehen; Squad und Routine", () => {
    expect(teamCommands(snap, "res", now).map((c) => [c.id, c.label])).toEqual([
      ["team.assign:agent:a1", "Assign a task to Researcher"], ["team.watch:r1", "Watch Researcher: Find sources"],
    ]);
    expect(teamCommands(snap, "launch", now).map((c) => c.id)).toEqual(["team.assign:squad:q1"]);
    expect(teamCommands(snap, "morning", now).map((c) => c.label)).toEqual(["Run routine Morning briefing now"]);
    expect(teamCommands(snap, "assign", now).map((c) => c.id)).toEqual(["team.assign:agent:" + MAIN_AGENT_ID, "team.assign:agent:a1", "team.assign:squad:q1"]);
  });
  it("nichts passt, ein Satz: an den Hauptagenten; ein Wort: nichts", () => {
    expect(teamCommands(snap, "summarise my week please", now).map((c) => c.label)).toEqual(["Hand to the main agent: summarise my week please"]);
    expect(teamCommands(snap, "zzz", now)).toEqual([]);
  });
  it("Kennungen zurücklesen", () => {
    expect(parseTeamCommand("team.assign:agent:a1", snap)).toEqual({ kind: "assign", to: { agentID: "a1" }, name: "Researcher" });
    expect(parseTeamCommand("team.assign:squad:q1", snap)).toEqual({ kind: "assign", to: { squadID: "q1" }, name: "Launch" });
    expect(parseTeamCommand("team.watch:r1", snap)).toEqual({ kind: "watch", runID: "r1" });
    expect(parseTeamCommand("team.run:s1", snap)).toEqual({ kind: "run", scheduleID: "s1" });
    expect(parseTeamCommand("team.hand:do it: now", snap)).toEqual({ kind: "hand", task: "do it: now" });
    expect(parseTeamCommand("home", snap)).toBeUndefined();
  });
});
