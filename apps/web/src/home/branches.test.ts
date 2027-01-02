// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import { MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { homeList, homeModel } from "@based/brain/home";
import { projectFlow } from "./branches.js";

test("Home groups by project ID, prioritizes decisions and keeps the original request selectable", () => {
  const nowMs = Date.now();
  const snap: AgentSnapshot = {
    tasks: [], schedules: [], spentEUR: 0, main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" } },
    projects: ["site", "app", "done", "paused", "new"].map((id) => ({
      id, name: "Same name", createdAt: 0, updatedAt: 0,
      data: { v: 1, status: id === "done" ? "done" : id === "paused" ? "paused" : "active", createdAt: 0 },
    })),
    runs: ["work", "ask", "build", "check"].map((id) => ({
      id, name: id, createdAt: 0, updatedAt: 0,
      data: { v: 1, kind: "subagent", agentID: MAIN_AGENT_ID, status: id === "ask" ? "needsYou" : id === "check" ? "queued" : "running",
        title: id, startedAt: 0, costEUR: 0, usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 },
        projectID: id === "work" || id === "ask" ? "site" : "app" },
    })),
  };
  const model = homeModel({ snapshot: snap, nowMs, frame: "today", approvals: [{ runID: "ask", name: "read_file", callID: "permission" }] });
  const list = homeList({ nowMs, model });
  const flow = projectFlow(snap, list);
  expect(flow.map((p) => p.id)).toEqual(["site", "app", "new", "paused"]);
  expect(flow[0]).toMatchObject({ status: "Needs you", direction: "in", steps: [{ key: "approval:ask:permission", detail: "Wants to read file · ask" }, { key: "running:work" }] });
  expect(flow[1]).toMatchObject({ status: "Running", direction: "out", steps: [{ key: "running:build" }, { key: "queued:check" }] });
  expect(list.items.filter((it) => it.group === "queued")).toHaveLength(1);
});
