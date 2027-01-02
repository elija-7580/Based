// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { conversationEntries, type Rec, type RunData } from "@based/brain";
import { cardOrder, nodeActivity, nodeOffer, nodeRuns, nodeShape } from "./agentNode.js";

it("offers only applicable actions and keeps titles and selections out of saved messages", () => {
  for (const [key, label] of [["mail:private", "Draft reply"], ["text:private", "Make a task"], ["page:private", "Summarize"],
    ["calendar", "Find a time"], ["tasks", "Plan my day"], ["project:private", "Next step"]] as const) {
    expect(nodeOffer(key)?.label).toBe(label);
    expect(nodeOffer(key)?.text).not.toContain("private");
  }
  expect(nodeOffer("mail")).toBeUndefined();
  expect(nodeOffer(undefined)).toBeUndefined();
  expect(nodeShape("mail:1")).toBe("mail");
  expect(nodeShape("text:1")).toBe("write");
});

function run(id: string, startedAt: number, patch: Partial<RunData>): Rec<RunData> {
  return { id, name: id, createdAt: startedAt, updatedAt: patch.endedAt ?? startedAt, data: {
    v: 1, title: id, agentID: id, kind: "subagent", startedAt, status: "running",
    usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 }, costEUR: 0, ...patch,
  } };
}

const squad = { projectID: "site", squadID: "one", deviceID: "mac" };
const lead = run("lead", 10, { ...squad, conversation: "main", squadPartIDs: ["copy", "dates"], status: "done", endedAt: 12 });
const part = { ...squad, squadPart: true, parentID: lead.id } as const;
const dates = run("dates", 11, { ...part, status: "done", result: "Friday confirmed.", endedAt: 16 });
const turn = run("answer", 20, { kind: "chat", conversation: "main" });

it("keeps one project card through a partial sync, an approval, and a late result on another device", () => {
  const approval = { callID: "write", name: "create_page", arguments: { title: "Release draft" } };
  const waiting = run("copy", 11, { ...part, status: "needsYou", approval });
  const done = run("copy", 11, { ...part, status: "done", result: "Copy ready.", endedAt: 30 });
  const snapshots = [[turn, lead], [waiting, turn, lead, dates], [turn, dates, done, lead]];
  expect(snapshots.map(runs => cardOrder(conversationEntries(runs)).map(e => e.id)))
    .toEqual(snapshots.map(() => ["lead", "answer"]));
  const jobs = snapshots.map(nodeRuns);
  expect(jobs.map(rows => rows[0]?.status)).toEqual(["running", "needsYou", "done"]);
  expect(jobs[0]?.[0]?.stop).toBeUndefined();
  expect(nodeActivity(jobs[1]!, true)).toMatchObject({ state: "needs", job: { id: "lead", members: ["lead", "copy", "dates"], stop: undefined } });
  expect(nodeActivity(jobs[2]!, true)?.state).toBe("new");
  expect(nodeActivity(jobs[2]!, false)?.job?.stop).toBe("answer");
});

it("stops a project at its lead, never an arbitrary member, and respects uncertain external effects", () => {
  const copy = run("copy", 11, part);
  const reviewing = run("dates", 11, part);
  expect(nodeActivity(nodeRuns([copy, lead, reviewing]), false)?.job?.stop).toBe("lead");
  const sending = run("dates", 11, { ...part, pendingEffect: "delivery" });
  expect(nodeActivity(nodeRuns([copy, lead, sending]), false)?.job).toMatchObject({ id: "lead", stop: undefined });
  expect(nodeActivity(nodeRuns([turn, copy, lead, reviewing]), false)?.job?.stop).toBe("answer");
});

it("offers no partial stop for a parallel team outside a project", () => {
  const task = run("task", 10, { squadID: "one", conversation: "main", status: "done" });
  const member = { squadPart: true, parentID: task.id, squadID: "one" } as const;
  const one = run("one", 11, member), two = run("two", 12, member);
  expect(nodeActivity(nodeRuns([task, one, two]), false)?.job).toMatchObject({ id: "task", stop: undefined });
  expect(nodeActivity(nodeRuns([task, one]), false)?.job?.stop).toBe("one");
});

it("ignores unrelated approvals and silent check-ins when picking an active job", () => {
  const elsewhere = run("other", 1, { kind: "chat", conversation: "elsewhere", status: "needsYou" });
  const wrong = run("outside", 11, { ...part, projectID: "other", status: "needsYou" });
  const quiet = run("check", 12, { kind: "schedule", conversation: "main", quiet: true, status: "done" });
  const finished = run("copy", 11, { ...part, result: "Copy ready.", status: "done" });
  const jobs = nodeRuns([elsewhere, wrong, quiet, finished, lead, dates]);
  expect(jobs.map(job => job.id)).toEqual(["lead"]);
  expect(nodeActivity(jobs, false)).toBeUndefined();
});

it("keeps a simultaneous handoff after its parent, without moving check-ins or reordering model history", () => {
  const parent = run("start", 10, { kind: "chat", conversation: "main", status: "done" });
  const job = run("dispatch", 10, { parentID: parent.id, conversation: "main", endedAt: 30, status: "done" });
  const routine = run("check", 8, { kind: "schedule", conversation: "main", endedAt: 25, status: "done" });
  const transcript = conversationEntries([turn, job, routine, parent]);
  expect(cardOrder(transcript).map(e => e.id)).toEqual(["start", "dispatch", "answer", "check"]);
  expect(transcript.map(e => e.id)).toEqual(["start", "answer", "check", "dispatch"]);
});
