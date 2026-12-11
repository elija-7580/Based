// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fromMs, MAIN_AGENT_ID, type AgentSnapshot, type Rec, type RunData } from "@based/brain";
import { describe, expect, it } from "vitest";
import { taskBadges } from "./agentBadges.js";

const now = 1_800_000_000_000;
const run = (id: string, status: RunData["status"], startMs: number, extra: Partial<RunData> = {}): Rec<RunData> =>
  ({ id, name: id, createdAt: 0, updatedAt: 0, data: { kind: "subagent", status, title: id, agentID: MAIN_AGENT_ID, startedAt: fromMs(startMs), ...extra } as RunData });
const snap = (runs: Rec<RunData>[]) => ({ runs, tasks: [], projects: [], schedules: [], main: {}, spentEUR: 0, agents: [], squads: [{ id: "q1", name: "Writers", createdAt: 0, updatedAt: 0, data: {} }] }) as unknown as AgentSnapshot;

describe("taskBadges", () => {
  it("zeigt den neuesten Lauf je Aufgabe, solange er offen oder fehlgeschlagen ist", () => {
    const b = taskBadges(snap([
      run("a", "done", now - 600_000, { taskRowID: "r1" }),
      run("b", "running", now - 180_000, { taskRowID: "r1", assignee: `agent:${MAIN_AGENT_ID}` }),
      run("c", "done", now - 60_000, { taskRowID: "r2" }),
      run("d", "failed", now - 60_000, { taskRowID: "r3", assignee: "squad:q1" }),
      run("e", "queued", now, {}),
    ]), now);
    expect(b.get("r1")).toEqual({ runID: "b", who: "Main agent", presence: "working", text: "Working · 3 min" });
    expect(b.has("r2")).toBe(false);
    expect(b.get("r3")).toMatchObject({ who: "Writers", presence: "failed", text: "Failed" });
    expect(b.size).toBe(2);
  });
});
