// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { MAIN_AGENT_ID, type AgentSnapshot, type ChatInfo } from "@based/brain";
import { routeFromHash, routeToHash } from "../shell/router.js";
import { groupChats, isTalk, projectFollowUp, projectThread } from "./projectThread.js";

type Run = AgentSnapshot["runs"][number];
const usage = { inputTokens: 0, outputTokens: 0, costUSD: 0, estimated: false };
const run = (id: string, overrides: Partial<Run["data"]> = {}): Run => ({
  id, name: id, createdAt: 1, updatedAt: 2,
  data: { v: 1, projectID: "one", kind: "subagent", agentID: "a", status: "done", title: id, startedAt: 1, usage, costEUR: 0, ...overrides },
});
const task = (id: string, projectID: string, updatedAt = 1): AgentSnapshot["tasks"][number] => ({
  id, title: id, data: { v: 1, input: id, state: "done", log: [], attempts: 0, createdAt: 1, updatedAt, projectID },
});
const chat = (id: string, pinned = false): ChatInfo => ({ id, title: id, createdAt: 1, updatedAt: 2, usage, events: 1, pinned });

describe("project conversations", () => {
  it("keeps separate routes for projects and message links even with slashes or Unicode", () => {
    for (const route of [{ name: "chat", projectID: "R&D/Ö" }, { name: "chat", id: "project", message: "one" }, { name: "chat" }] as const) {
      expect(routeFromHash("#" + routeToHash(route))).toEqual(route);
    }
  });
  it("joins steps only by both project and task, elevates pending decisions and retains standalone requests", () => {
    const entries = projectThread({
      tasks: [task("design", "one"), task("private", "two"), task("done", "one", 7)],
      runs: [
        run("wrong project", { projectID: "two", taskID: "design" }),
        run("mirror", { kind: "main", taskID: "design" }),
        run("images", { taskID: "design", status: "needsYou" }),
        run("external", { kind: "request", taskID: "missing" }),
      ],
    }, "one");
    expect(entries.map((e) => e.key)).toEqual(["task:design", "task:done", "run:external"]);
    expect(entries[0]?.runs.map((r) => r.id)).toEqual(["images"]);
    expect(entries[0]?.needsYou).toBe(true);
  });
  it("groups only matching parallel parts under the lead, even when a part arrives first", () => {
    const part = { parentID: "lead", squadID: "s", squadPart: true as const };
    const entries = projectThread({ tasks: [], runs: [
      run("review", { ...part, status: "needsYou" }),
      run("elsewhere", { ...part, projectID: "two" }), run("wrong team", { ...part, squadID: "q" }),
      run("lead", { squadID: "s", result: "Draft", startedAt: 4 }), run("other device", { ...part, deviceID: "laptop" }),
      run("research", { ...part, startedAt: 2 }), run("reply", { parentID: "lead", squadID: "s", via: "project-reply" }),
    ] }, "one");
    expect(entries[0]).toMatchObject({ key: "run:lead", status: "needsYou", needsYou: true });
    expect(entries[0]?.runs.map(r => r.id)).toEqual(["lead", "review", "research"]);
    expect(entries.slice(1).map(e => e.key).sort()).toEqual(["run:other device", "run:reply", "run:wrong team"]);
    expect(projectFollowUp(entries, "one")).toBeUndefined();
  });

  it("preserves the position of a lead through a decision and a late completion", () => {
    const current = run("new", { startedAt: 5, result: "Current" });
    for (const status of ["running", "needsYou", "done"] as const) {
      const earlier = { ...run("old", { status }), updatedAt: 12 };
      const entries = projectThread({ tasks: [], runs: [earlier, current] }, "one");
      expect(entries.map(entry => entry.key)).toEqual(["run:new", "run:old"]);
    }
  });

  it("selects only a completed project turn by its start, never by a delayed update or an ambiguous tie", () => {
    const late = { ...run("old", { result: "Older" }), updatedAt: 20 };
    const fresh = run("new", { startedAt: 5, result: "Current", squadID: "s" });
    const target = (...runs: Run[]) => projectFollowUp(projectThread({ tasks: [], runs: [late, fresh, ...runs] }, "one"), "one");
    expect(target(run("other", { projectID: "two", startedAt: 6 }))).toEqual({ replyTo: "new", title: "new", agentID: "a", squadID: "s" });
    expect(target(run("same time", { startedAt: 5, result: "Also current" }))).toBeUndefined();
    expect(target(run("pending", { startedAt: 6, status: "running" }))).toBeUndefined();
    const request = task("request", "one");
    Object.assign(request.data, { answer: "Ready", runID: "mirror" });
    const entries = projectThread({ tasks: [request], runs: [] }, "one");
    expect(projectFollowUp(entries, "one")).toEqual({ replyTo: "mirror", agentID: MAIN_AGENT_ID, title: "request" });
    expect(projectFollowUp(entries, "two")).toBeUndefined();
  });

  it("keeps own, pinned and current conversations visible while reducing run transcript clutter", () => {
    const chats = [chat("own"), chat("pinned", true), chat("current"), chat("transcript")];
    const runs = chats.map(({ id }) => run(id, { chatID: id, kind: id === "own" ? "chat" : "subagent" }));
    const groups = groupChats(chats, runs, "current");
    expect(groups.recent.map((c) => c.id)).toEqual(["own", "current"]);
    expect(groups.pinned.map((c) => c.id)).toEqual(["pinned"]);
    expect(groups.agent.map((c) => c.id)).toEqual(["transcript"]);
  });
  it("shows answers of the main agent only in their conversation, never as separate chats", () => {
    const groups = groupChats([chat("own"), chat("answer"), chat("old answer", true)], [run("answer", { chatID: "answer", kind: "chat", conversation: "main" })], undefined, ["answer", "old answer"]);
    expect([groups.recent, groups.pinned, groups.agent].map((g) => g.map((c) => c.id))).toEqual([["own"], [], []]);
    expect(["main", "answer", "own", undefined].map((id) => isTalk(id, ["answer"]))).toEqual([true, true, false, false]);
  });
});
