// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fromMs, MAIN_AGENT_ID, type AgentSnapshot, type Rec, type RunData } from "@based/brain";
import { describe, expect, it } from "vitest";
import { agentRows, elapsed, squadMap, squadRows, workingCount, workRows } from "./model.js";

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
      ["Main agent", "Your conversation and project handoffs", 1, true],
      ["Researcher", "finds sources", 1, false],
      ["Writer", "No role yet", 0, false],
    ]);
  });

  it("Das zuletzt eingetroffene Ergebnis bleibt neben der laufenden Arbeit erreichbar", () => {
    const runs = [
      run("long", { status: "done", startedAt: 1, endedAt: 10 }),
      run("short", { status: "failed", startedAt: 3, endedAt: 5 }),
      run("live", { status: "running", startedAt: 9 }),
    ];
    expect(agentRows(snap({ runs }))[0]).toMatchObject({ last: { runID: "long" }, now: { runID: "live" } });
  });

  it("Squads: Leitung und Mitglieder mit Namen, entfernte als „Removed agent“", () => {
    expect(squadRows(s)).toMatchObject([{ id: "q1", name: "Launch", detail: "Lead: Researcher · Writer, Main agent, Removed agent", open: 1 }]);
    expect(squadRows(snap({ squads: [{ id: "q", name: "Solo", createdAt: 0, updatedAt: 0, data: { v: 1, leaderID: MAIN_AGENT_ID, memberIDs: [], createdAt: 0 } }] }))[0]!.detail).toBe("Lead: Main agent · no other members");
  });

  it("Aufgaben: neueste zuerst, mit Agent und Squad, ohne Chats", () => {
    expect(workRows(s).map((r) => [r.runID, r.who, r.label, r.result])).toEqual([
      ["r1", "Researcher · Launch", "Running", undefined],
      ["r2", "Writer · Launch", "Done", "Drafted."],
      ["r3", "Main agent", "Queued", undefined],
    ]);
    expect(workRows(s, 1)).toHaveLength(1);
    // Squads und Routines zeigen nur, was ihnen gehört (24.12.2026)
    expect(workRows(s, 12, "squads").map((r) => r.runID)).toEqual(["r1", "r2"]);
    expect(workRows(snap({ runs: [run("s", { kind: "schedule" }), run("t", {})] }), 12, "routines").map((r) => r.runID)).toEqual(["s"]);
  });

  it("Kopf und ältere Stände ohne agents/squads", () => {
    expect(agentRows(snap())).toHaveLength(1);
    expect(squadRows(snap())).toEqual([]);
  });
});

describe("Team: Agenten bei der Arbeit", () => {
  const at = fromMs, DAY = 86_400_000, now = new Date(2026, 11, 11, 12).getTime();
  const s = snap({
    agents: [agent("a1", "Researcher"), agent("a2", "Writer"), agent("a3", "Idle one")],
    squads: [{ id: "q1", name: "Launch", createdAt: 0, updatedAt: 0, data: { v: 1, leaderID: "a1", memberIDs: ["a2", "gone"], createdAt: 0 } }],
    runs: [
      run("r1", { agentID: "a1", status: "running", title: "Find sources", startedAt: at(now - 125 * 60_000) }),
      run("r2", { agentID: "a1", status: "queued", startedAt: at(now - 1000) }),
      run("r3", { agentID: "a2", status: "needsYou", title: "Draft", startedAt: at(now - 5000) }),
      run("r4", { agentID: "a2", status: "failed", startedAt: at(now - DAY) }),
      run("r5", { agentID: "a2", status: "done", startedAt: at(now - DAY) }),
      run("r6", { agentID: "a2", status: "done", startedAt: at(now - 9 * DAY) }),
      run("r7", { status: "queued", startedAt: at(now) }),
    ],
  });
  const rows = agentRows(s, now);

  it("Präsenz: laufend vor „braucht dich“ vor wartend, sonst ruhend", () => {
    expect(rows.map((r) => [r.name, r.presence, r.now?.title])).toEqual([
      ["Main agent", "queued", undefined], ["Researcher", "working", "Find sources"], ["Writer", "needsYou", "Draft"], ["Idle one", "idle", undefined],
    ]);
    expect(workingCount(rows)).toBe(1);
    expect(elapsed(now - rows[1]!.now!.startedAt)).toBe("2 h 5 min");
    expect([elapsed(0), elapsed(60_000), elapsed(3_600_000)]).toEqual(["<1 min", "1 min", "1 h"]);
  });

  it("Sieben Tage: Läufe nach Starttag und Ausgang, Älteres zählt nicht", () => {
    const w = rows[2]!;
    expect(w.spark).toHaveLength(7);
    expect([w.spark[5]!.done, w.spark[5]!.failed, w.spark[6]!.other, w.sparkPeak]).toEqual([1, 1, 1, 2]);
    expect(w.sparkLabel).toBe("Last 7 days: 3 runs, 1 failed");
  });

  it("Squad: Mitglieder mit Präsenz, Leitung zuerst, Entfernte fehlen", () => {
    const q = squadRows(s)[0]!;
    expect(q.members.map((m) => [m.name, m.lead, m.presence])).toEqual([["Researcher", true, "working"], ["Writer", false, "needsYou"]]);
    expect(q.working).toBe(1);
  });
});

describe("Team: Squad als Bild", () => {
  const DAY = 86_400_000, now = new Date(2026, 11, 11, 12).getTime(), at = fromMs;
  const s = snap({
    agents: [agent("a1", "Lead", "plans"), agent("a2", "Writer", "writes"), agent("a3", "Checker")],
    squads: [{ id: "q1", name: "Launch", createdAt: 0, updatedAt: 0, data: { v: 1, leaderID: "a1", memberIDs: ["a2", "a3", "gone"], createdAt: 0 } }],
    runs: [
      run("lead", { agentID: "a1", squadID: "q1", status: "running", title: "Launch post", startedAt: at(now - 60_000) }),
      run("h1", { agentID: "a2", squadID: "q1", parentID: "lead", status: "running", title: "Draft", startedAt: at(now - 30_000) }),
      run("h2", { agentID: "a2", squadID: "q1", parentID: "old", status: "done", startedAt: at(now - DAY) }),
      run("h3", { agentID: "a3", squadID: "q1", parentID: "old", status: "done", startedAt: at(now - 20 * DAY) }),
    ],
  });

  it("Leitung oben, Mitglieder mit Übergaben der letzten sieben Tagen, laufende Übergabe markiert", () => {
    const m = squadMap(s, "q1", now)!;
    expect([m.lead.name, m.lead.presence, m.lead.now?.title]).toEqual(["Lead", "working", "Launch post"]);
    expect(m.members.map((n) => [n.name, n.handoffs, n.live, n.presence, n.lastRunID])).toEqual([
      ["Writer", 2, true, "working", "h1"], ["Checker", 0, false, "idle", undefined],
    ]);
    expect(m.label).toBe("Launch: lead Lead (working), Writer working, 2 handoffs; Checker idle, 0 handoffs. 2 working.");
    expect(squadMap(s, "nope", now)).toBeUndefined();
  });
});

it("keeps squad activity separate and resolves blocked work and real handoff parents", () => {
  const data = snap({
    agents: [agent("a", "Writer")],
    squads: [{ id: "q", name: "Review", createdAt: 0, updatedAt: 0, data: { v: 1, leaderID: MAIN_AGENT_ID, memberIDs: ["a"], createdAt: 0 } }],
    runs: [
      run("other", { status: "running", agentID: "a", squadID: "other" }),
      run("parent", { squadID: "q", status: "failed" }),
      run("draft", { squadID: "q", agentID: "a", parentID: "parent", dependsOn: ["parent"] }),
    ],
  });
  const member = squadMap(data, "q", fromMs(0))!.members[0]!;
  expect(member.state).toBe("Blocked");
  expect(member.transfers[0]).toMatchObject({ id: "draft", from: "Main agent" });
  expect(member.presence).toBe("queued");
  const request = run("question", { kind: "request", status: "needsYou", squadID: "q", agentID: "a" });
  data.runs.unshift(request);
  expect(squadMap(data, "q")!.members[0]!.state).toBe("Waiting for approval");
  request.data.status = "failed";
  expect(squadMap(data, "q")!.members[0]!.current?.id).toBe("draft");
});

it("puts current project leads after Main, keeping same-name projects and live assignments separate", () => {
  const project = (id: string, agentID: string, squadID?: string) => ({
    id, name: "Atlas", createdAt: 0, updatedAt: 0, data: { v: 1 as const, createdAt: 0, status: "active" as const,
      goal: "Plan " + id, lead: { agentID, ...(squadID ? { squadID } : {}) } },
  });
  const paused = project("old", "a");
  const rows = agentRows(snap({
    agents: [agent("a", "Kai"), agent("b", "Kai")],
    squads: [{ id: "q", name: "Launch", createdAt: 0, updatedAt: 0, data: { v: 1, leaderID: "b", memberIDs: ["a"], createdAt: 0 } }],
    projects: [project("east", "b"), project("west", "b", "q"), project("changed", "a", "q"),
      { ...paused, data: { ...paused.data, status: "paused" } }],
    runs: [run("r", { agentID: "b", status: "running", projectID: "west" })],
  }));
  expect(rows.map(a => a.id)).toEqual([MAIN_AGENT_ID, "b", "a"]);
  expect(rows[1]?.leads).toMatchObject([{ id: "east", goal: "Plan east" }, { id: "west", squad: { id: "q" } }]);
  expect(rows[1]?.now?.runID).toBe("r");
  expect(rows[2]?.leads).toBeUndefined();
});
