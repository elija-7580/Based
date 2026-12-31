// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { AgentSnapshot } from "@based/brain";
import { describe, expect, it } from "vitest";
import { projectThread } from "../chat/projectThread.js";
import { projectTurns } from "./NativeProjectChat.js";

const task = (id: string, updatedAt: number, data: Record<string, unknown>) => ({ id, data: { input: "Ask " + id, projectID: "p", state: "done", createdAt: updatedAt, updatedAt, ...data } });
const thread = (tasks: unknown[], runs: unknown[] = []) => projectThread({ tasks, runs } as unknown as Pick<AgentSnapshot, "tasks" | "runs">, "p");

describe("Projekt-Chat zum Lesen", () => {
  it("stellt das Neueste ans Ende, Frage vor Antwort", () => {
    const turns = projectTurns(thread([task("old", 1, { answer: "First" }), task("new", 2, { answer: "Second" })]), () => undefined);
    expect(turns.map((t) => `${t.kind}:${t.id}`)).toEqual(["ask:task:old:ask", "answer:task:old", "ask:task:new:ask", "answer:task:new"]);
    expect(turns[0]!.runs).toEqual([{ t: "Ask old" }]);
    expect(turns[1]!.pieces!.flatMap((p) => p.blocks ?? [])).toMatchObject([{ text: "First" }]);
    expect(turns[1]!.tools!.map((t) => t.id)).toEqual(["copy"]);
  });

  it("macht aus einem Artefakt eine Karte und aus einem Lauf eine Zeile", () => {
    const run = { id: "r", name: "Writer", updatedAt: 3, data: { projectID: "p", taskID: "a", kind: "agent", status: "done", title: "Drafts it" } };
    const answer = projectTurns(thread([task("a", 1, { answer: "Here.\n\n```html\n<!doctype html><title>Budget</title><p>Hi</p>\n```" })], [run]), () => undefined)[1]!;
    expect(answer.pieces![0]).toMatchObject({ id: "runs", steps: [{ id: "r", label: "Drafts it", open: true }] });
    expect(answer.pieces!.filter((p) => p.artifact).map((p) => p.artifact!.title)).toEqual(["Budget"]);
    expect(JSON.stringify(answer)).not.toContain("doctype");
  });
});

it("keeps the original question and shows both project findings only after the last result", () => {
  const data = { projectID: "p", kind: "subagent", squadID: "team", status: "done", agentID: "a" };
  const lead = { id: "lead", name: "Lead", updatedAt: 1, data: { ...data, title: "Check", instructions: "Review seats", startedAt: 1,
    result: "Dispatched", squadPartIDs: ["one", "two"] } };
  const part = (id: string, result: string) => ({ id, name: id, updatedAt: 2, data: {
    ...data, title: id, parentID: lead.id, startedAt: 2, squadPart: true, result,
  } });
  const first = part("one", "37 seats");
  const pending = projectTurns(thread([], [lead, first]), () => undefined);
  expect(pending[0]!.runs).toEqual([{ t: "Review seats" }]);
  expect(JSON.stringify(pending)).not.toContain("Dispatched");
  expect(pending[1]!.tools).toEqual([]);
  const done = projectTurns(thread([], [lead, first, part("two", "Receipt 42")]), () => undefined);
  expect(done).toHaveLength(2);
  expect(JSON.stringify(done)).toContain("37 seats");
  expect(JSON.stringify(done)).toContain("Receipt 42");
  expect(done[1]!.tools!.map(t => t.id)).toEqual(["copy"]);
});
