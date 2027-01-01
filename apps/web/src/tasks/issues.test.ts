// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { AgentSnapshot, RunData, TaskData } from "@based/brain";
import { describe, expect, it } from "vitest";
import { issueColumns, issueRepos, openIssues } from "./issues.js";

const NOW = Date.UTC(2026, 11, 22, 12);
const swift = (ms: number) => ms / 1000 - 978_307_200;
const HOUR = 3_600_000;
const task = (n: number, data: Partial<TaskData> = {}, issue: Partial<NonNullable<TaskData["githubIssue"]>> = {}) => ({
  id: "t" + n, title: "Issue " + n, name: "Issue " + n,
  data: { v: 1, state: "question", input: "", createdAt: swift(NOW - 5 * HOUR), updatedAt: swift(NOW - 4 * HOUR), attempts: 0, log: [],
    question: { text: "Plan?", actionID: "github-triage", options: [] },
    githubIssue: { repo: "studio/site", number: n, title: "Issue " + n, state: "open", updatedAt: NOW - n * HOUR, receivedAt: 0, ...issue }, ...data } as TaskData,
});
const run = (taskID: string, status: RunData["status"], extra: Partial<RunData> = {}) => ({
  id: "r-" + taskID + "-" + status, name: "Run", data: { kind: "subagent", status, title: "Run", taskID, agentID: "a1", startedAt: swift(NOW - HOUR), costEUR: 0, ...extra } as unknown as RunData,
});
const snap = (tasks: unknown[], runs: unknown[] = []) => ({ tasks, runs, projects: [], schedules: [], main: {}, spentEUR: 0, agents: [{ id: "a1", name: "Reviewer", data: {} }] }) as unknown as AgentSnapshot;
const layout = (s: AgentSnapshot, f = {}) => Object.fromEntries(issueColumns(s, NOW, f).map((c) => [c.id, c.cards.map((x) => x.number)]));

describe("GitHub-Issues als Board", () => {
  it("legt jedes Issue in genau eine Spalte: Lauf vor Auftrag, GitHub vor allem", () => {
    const s = snap([
      task(1), task(2), task(3), task(4), task(5), task(6, {}, { state: "closed" }),
      task(7, { state: "proposal", question: undefined as never }), task(8, { state: "done", answer: "Plan" }),
      task(9, {}, { closeRequestedFor: NOW - 9 * HOUR }),
      { id: "x", title: "Kein Issue", data: { state: "question", input: "" } },
    ], [run("t2", "running"), run("t3", "done", { result: "Fix ready\nDetails" }), run("t4", "failed", { result: "No access" }), run("t5", "needsYou"), run("t6", "running")]);
    expect(layout(s)).toEqual({ new: [1], needsYou: [7, 4, 5], working: [2], review: [3, 8], closed: [9, 6] });
    const cards = issueColumns(s, NOW).flatMap((c) => c.cards);
    expect(cards.find((c) => c.number === 3)).toMatchObject({ preview: "Fix ready", people: ["Reviewer"], state: "1 h ago" });
    expect(cards.find((c) => c.number === 4)).toMatchObject({ failed: true, preview: "No access" });
    expect(openIssues(s.tasks)).toBe(8);
  });
  it("der neueste Lauf zählt", () => {
    const s = snap([task(1)], [run("t1", "failed", { startedAt: swift(NOW - 3 * HOUR) }), run("t1", "running")]);
    expect(layout(s).working).toEqual([1]);
  });
  it("Suche und Repository grenzen ein", () => {
    const s = snap([task(1), task(12, {}, { repo: "studio/app", title: "Fix login" })]);
    expect(layout(s, { query: "#12" }).new).toEqual([12]);
    expect(layout(s, { query: "login" }).new).toEqual([12]);
    expect(layout(s, { repo: "studio/site" }).new).toEqual([1]);
    expect(issueRepos(s.tasks)).toEqual(["studio/app", "studio/site"]);
  });
});

it("keeps manual adoption visible across reassignment and respects removed links", () => {
  const s = snap([task(1), task(2), task(3), task(4)]);
  s.issueRows = [
    { taskID: "t1", rowID: "r1", assigned: true },
    { taskID: "t2", rowID: "r2", assigned: true, personal: true },
    { taskID: "t3", rowID: "r3", assigned: false, personal: false },
  ];
  const labels = () => issueColumns(s, NOW, { personal: ["t3", "t4"] })[0]!.cards.map(c => c.personalLabel);
  expect(labels()).toEqual(["Assigned to you", "Assigned to you · Added manually", undefined, undefined]);
  s.issueRows[1]!.assigned = false;
  expect(labels()[1]).toBe("Added manually");
});
