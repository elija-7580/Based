// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MAIN_AGENT_ID, type AgentSnapshot, type Rec, type RunData } from "@based/brain";
import { describe, expect, it } from "vitest";
import { agentRows, squadRows, teamCount, workRows } from "./model.js";

const run = (id: string, patch: Partial<RunData>): Rec<RunData> => ({ id, name: id, createdAt: 0, updatedAt: 0, data: { v: 1, kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: id, startedAt: 0, usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 }, costEUR: 0, ...patch } });
const snap = (p: Partial<AgentSnapshot> = {}): AgentSnapshot => ({ tasks: [], runs: [], projects: [], schedules: [], main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" } }, spentEUR: 0, ...p });
const agent = (id: string, name: string, role?: string) => ({ id, name, createdAt: 0, updatedAt: 0, data: { v: 1 as const, kind: "agent" as const, permissions: { mode: "askEdits" as const, rules: "" }, ...(role ? { role } : {}) } });

describe("Team: Listen", () => {
  const s = snap({
    agents: [agent("a1", "Researcher", "finds sources"), agent("a2", "Writer")],
    squads: [{ id: "q1", name: "Launch", createdAt: 0, updatedAt: 0, data: { v: 1, leaderID: "a1", memberIDs: ["a2", MAIN_AGENT_ID, "gone"], createdAt: 0 } }],
    runs: [
      run("r1", { agentID: "a1", status: "running", squadID: "q1", startedAt: 3 }),
      run("r2", { agentID: "a2", status: "done", squadID: "q1", startedAt: 2, result: "Drafted." }),
      run("r3", { status: "queued", startedAt: 1 }),
      run("chat", { kind: "chat", status: "running", startedAt: 9 }),
    ],
  });

  it("Agenten: Hauptagent zuerst, Rolle oder Hinweis, offene Läufe ohne Chats", () => {
    expect(agentRows(s).map((r) => [r.name, r.detail, r.open, r.main])).toEqual([
      ["Main agent", "Plans what you type on Home and does it", 1, true],
      ["Researcher", "finds sources", 1, false],
      ["Writer", "No role yet", 0, false],
    ]);
  });

  it("Squads: Leitung und Mitglieder mit Namen, entfernte als „Removed agent“", () => {
    expect(squadRows(s)).toEqual([{ id: "q1", name: "Launch", detail: "Lead: Researcher · Writer, Main agent, Removed agent", open: 1 }]);
    expect(squadRows(snap({ squads: [{ id: "q", name: "Solo", createdAt: 0, updatedAt: 0, data: { v: 1, leaderID: MAIN_AGENT_ID, memberIDs: [], createdAt: 0 } }] }))[0]!.detail).toBe("Lead: Main agent · no other members");
  });

  it("Aufgaben: neueste zuerst, mit Agent und Squad, ohne Chats", () => {
    expect(workRows(s).map((r) => [r.runID, r.who, r.label, r.result])).toEqual([
      ["r1", "Researcher · Launch", "Running", undefined],
      ["r2", "Writer · Launch", "Done", "Drafted."],
      ["r3", "Main agent", "Queued", undefined],
    ]);
    expect(workRows(s, 1)).toHaveLength(1);
  });

  it("Kopf und ältere Stände ohne agents/squads", () => {
    expect(teamCount(s)).toBe("3 agents · 1 squad");
    expect(teamCount(snap())).toBe("1 agent · 0 squads");
    expect(agentRows(snap())).toHaveLength(1);
    expect(squadRows(snap())).toEqual([]);
  });
});
