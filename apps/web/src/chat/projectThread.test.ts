// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { AgentSnapshot, ChatInfo } from "@based/brain";
import { routeFromHash, routeToHash } from "../shell/router.js";
import { groupChats, isTalk, projectThread } from "./projectThread.js";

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
