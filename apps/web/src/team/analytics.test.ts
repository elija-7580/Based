// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fromMs, MAIN_AGENT_ID, type AgentSnapshot, type Rec, type RunData, type ScheduleData } from "@based/brain";
import { describe, expect, it } from "vitest";
import { analytics, chartLabel, compact, euro } from "./analytics.js";
import { openPresets, ROUTINE_PRESETS, routineProblem, routineRows } from "./routines.js";

const NOW = new Date(2026, 11, 11, 12, 0).getTime();
const at = (daysAgo: number, h = 9) => fromMs(new Date(2026, 11, 11 - daysAgo, h).getTime());
const run = (id: string, patch: Partial<RunData>): Rec<RunData> => ({
  id, name: id, createdAt: 0, updatedAt: 0,
  data: { v: 1, kind: "subagent", status: "done", agentID: MAIN_AGENT_ID, title: id, startedAt: at(0), usage: { inputTokens: 1000, outputTokens: 200, costUSD: 0 }, costEUR: 0.1, ...patch },
});
const schedule = (id: string, name: string, patch: Partial<ScheduleData> = {}): Rec<ScheduleData> => ({ id, name, createdAt: 0, updatedAt: 0, data: { v: 1, when: "daily 07:00", prompt: "Do it", agentID: MAIN_AGENT_ID, enabled: true, ...patch } });
const snap = (runs: Rec<RunData>[], schedules: Rec<ScheduleData>[] = []): AgentSnapshot => ({
  tasks: [], runs, projects: [], schedules, spentEUR: 0, main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" } },
  agents: [{ id: "a1", name: "Researcher", createdAt: 0, updatedAt: 0, data: { v: 1, kind: "custom", permissions: { mode: "askEdits", rules: "" } } }], squads: [],
} as unknown as AgentSnapshot);

describe("Analytics", () => {
  it("zählt Läufe im Zeitraum, je Tag, je Agent und je Modell; Chats und ältere Läufe zählen nicht", () => {
    const a = analytics(snap([
      run("r1", { agentID: "a1", model: "anthropic/claude-sonnet-5-5" }),
      run("r2", { agentID: "a1", status: "failed", model: "anthropic/claude-sonnet-5-5", startedAt: at(1) }),
      run("r3", { kind: "schedule", status: "running", startedAt: at(13) }),
      run("r4", { startedAt: at(14) }),
      run("r5", { kind: "chat" }),
      run("r6", { status: "queued", startedAt: at(30) }),
    ]), NOW);
    expect(a).toMatchObject({ runs: 3, done: 1, failed: 1, open: 2, costEUR: 0.3, tokens: 3600, successRate: 0.5, peak: 1, empty: false });
    expect(a.days).toHaveLength(14);
    expect(a.days.map((d) => d.count)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1]);
    expect(a.days.at(-1)).toMatchObject({ today: true, label: "11 Dec" });
    expect(a.byAgent.map((r) => [r.name, r.runs, r.done, r.failed])).toEqual([["Researcher", 2, 1, 1], ["Main agent", 1, 0, 0]]);
    expect(a.byModel.map((r) => [r.name, r.runs])).toEqual([["anthropic/claude-sonnet-5-5", 2]]);
    expect(chartLabel(a)).toMatch(/^Runs per day, last 14 days: 28 Nov 1, .* 11 Dec 1$/);
  });

  it("leer: keine Quote, Höhe 1", () => {
    const a = analytics(snap([]), NOW);
    expect(a).toMatchObject({ runs: 0, empty: true, peak: 1, byAgent: [], byModel: [] });
    expect(a.successRate).toBeUndefined();
  });

  it("Zahlen kurz", () => {
    expect([compact(999), compact(1200), compact(2_000_000), compact(3_450_000), euro(0.5)]).toEqual(["999", "1.2k", "2M", "3.5M", "€0.50"]);
  });
});

describe("Routines", () => {
  it("Zeilen mit nächstem Termin, pausiert, ohne weiteren Lauf", () => {
    const rows = routineRows(snap([], [
      schedule("s1", "Morning briefing", { nextAt: fromMs(new Date(2026, 11, 12, 7).getTime()) }),
      schedule("s2", "Archive", { enabled: false, when: "weekly fri 16:00" }),
      schedule("s3", "Once", { when: "2026-12-01 09:00" }),
    ]), NOW);
    expect(rows.map((r) => [r.name, r.detail, r.enabled])).toEqual([
      ["Archive", "weekly fri 16:00 · off", false],
      ["Morning briefing", "daily 07:00 · next Sat 07:00", true],
      ["Once", "2026-12-01 09:00 · no further run", true],
    ]);
  });

  it("Vorlagen: lesbare Zeiten, fehlen, sobald es sie gibt", () => {
    for (const p of ROUTINE_PRESETS) expect(routineProblem(p.name, p.when, p.prompt), p.id).toBeUndefined();
    expect(openPresets(snap([], [schedule("s1", "Morning briefing")])).map((p) => p.id)).toEqual(["weekly", "meetings"]);
  });

  it("Eingabe prüfen", () => {
    expect(routineProblem("", "daily 07:00", "x")?.field).toBe("name");
    expect(routineProblem("A", "sometimes", "x")?.field).toBe("when");
    expect(routineProblem("A", "every 1m", "x")?.field).toBe("when");
    expect(routineProblem("A", "weekdays 18:00", " ")?.field).toBe("prompt");
  });
});
