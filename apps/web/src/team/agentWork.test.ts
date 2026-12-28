// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fromMs, MAIN_AGENT_ID, newTask, type AgentSnapshot, type Rec, type RunData } from "@based/brain";
import { describe, expect, it } from "vitest";
import { agentWork, since } from "./agentWork.js";

const NOW = 1_800_000_000_000;
const min = (n: number) => fromMs(NOW - n * 60_000);
const run = (id: string, patch: Partial<RunData>): Rec<RunData> => ({ id, name: id, createdAt: 0, updatedAt: 0, data: { v: 1, kind: "subagent", status: "queued", agentID: "a1", title: id, startedAt: min(60), usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 }, costEUR: 0, ...patch } });
const snap: AgentSnapshot = {
  tasks: [{ id: "q", title: "Schedule call", data: { ...newTask("Schedule call", min(4)), state: "question", question: { text: "Which day?", options: ["Monday"] } } }],
  runs: [
    run("wait", { status: "needsYou", startedAt: min(9), approval: { callID: "c", name: "send_mail", arguments: {} } }),
    run("runs", { status: "running", startedAt: min(3) }),
    run("step", { dependsOn: ["runs"], startedAt: min(2) }),
    run("done", { status: "done", startedAt: min(90), endedAt: min(80), result: "Sent." }),
    run("failed", { status: "failed", agentID: MAIN_AGENT_ID, startedAt: min(20), endedAt: min(15), result: "Model refused" }),
    run("app", { kind: "request", status: "needsYou", startedAt: min(1), approval: { callID: "c", name: "create_page", arguments: {} } }),
  ],
  projects: [], schedules: [], spentEUR: 0, main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" } },
  agents: [{ id: "a1", name: "Writer", createdAt: 0, updatedAt: 0, data: { v: 1, kind: "agent", permissions: { mode: "askEdits", rules: "" } } }],
};
const ids = (agentID?: string) => agentWork(snap, NOW, agentID).map((g) => g.items.map((x) => x.id));

describe("Agents: Aufgaben in Gruppen", () => {
  it("wartet auf dich (längste zuerst), läuft oder steht an, fertig (neueste zuerst)", () => {
    expect(ids()).toEqual([["wait", "task:q", "request:app"], ["runs", "step"], ["failed", "done"]]);
  });
  it("ein Agent: nur seine Aufgaben, Aufträge ohne Lauf gehören dem Hauptagenten, Apps keinem", () => {
    expect(ids("a1")).toEqual([["wait"], ["runs", "step"], ["done"]]);
    expect(ids(MAIN_AGENT_ID)).toEqual([["task:q"], [], ["failed"]]);
  });
  it("ein Programm von außen steht mit Namen und Frage bei allen, nicht beim Hauptagenten", () => {
    const ask = run("ask", { agentID: MAIN_AGENT_ID, status: "needsYou", external: true, externalAgent: "Codex", result: "Which branch?" });
    const with_ = { ...snap, runs: [ask] };
    expect(agentWork(with_, NOW)[0]!.items.find((x) => x.id === "ask")).toMatchObject({ agent: "Codex", note: "Which branch?" });
    expect(agentWork(with_, NOW, MAIN_AGENT_ID)[0]!.items.map((x) => x.id)).toEqual(["task:q"]);
  });
  it("hinter dem Titel steht nur, was die Gruppe nicht schon sagt", () => {
    const all = agentWork(snap, NOW).flatMap((g) => g.items);
    expect(Object.fromEntries(all.map((x) => [x.id, [x.tone, x.note]]))).toMatchObject({
      wait: ["danger", "Wants to send an email"], "task:q": ["danger", "Which day?"], runs: ["active", ""], step: ["queued", "Waits for earlier steps"], failed: ["failed", "Failed"], done: ["done", ""],
    });
  });
  it("Zeitspalte", () => {
    expect([30_000, 12 * 60_000, 5 * 3_600_000, 80 * 3_600_000].map(since)).toEqual(["now", "12 min", "5 h", "3 d"]);
  });
});
