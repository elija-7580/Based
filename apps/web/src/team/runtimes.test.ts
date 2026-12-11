// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fromMs, MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { describe, expect, it } from "vitest";
import type { ModelChoice } from "../chat/aiConfig.js";
import { runtimeRows } from "./runtimes.js";

const now = 1_800_000_000_000;
const models: ModelChoice[] = [
  { ref: "anthropic/claude-x", kind: "anthropic", model: "claude-x", usable: true },
  { ref: "ollama/llama", kind: "ollama", model: "llama", usable: false },
];
const run = (id: string, model: string, status: string, agoMs: number) => ({ id, name: id, createdAt: 0, updatedAt: 0, data: { agentID: MAIN_AGENT_ID, status, model, startedAt: fromMs(now - agoMs) } });
const snap = {
  main: { model: "anthropic/claude-x" }, tasks: [], projects: [], schedules: [], spentEUR: 0,
  agents: [{ id: "a1", name: "Scout", createdAt: 0, updatedAt: 0, data: { model: "ollama/llama" } }, { id: "a2", name: "Writer", createdAt: 0, updatedAt: 0, data: {} }],
  runs: [run("r1", "anthropic/claude-x", "done", 3_600_000), run("r2", "claude-x", "failed", 7_200_000), run("r3", "claude-x", "done", 9 * 86_400_000)],
} as unknown as AgentSnapshot;

describe("runtimeRows", () => {
  it("je Anbieter: bereit oder einzurichten, Modelle, Agenten, Läufe der letzten sieben Tage", () => {
    const rows = runtimeRows(models, snap, now);
    const a = rows.find((r) => r.kind === "anthropic")!;
    expect(a).toMatchObject({ state: "ready", where: "Your API key", models: ["claude-x"], agents: ["Main agent", "Writer"], runs: 2, failed: 1, lastMs: now - 3_600_000 });
    expect(rows.find((r) => r.kind === "ollama")).toMatchObject({ state: "setup", where: "This computer", agents: ["Scout"], runs: 0 });
    expect(rows.find((r) => r.kind === "claude")).toMatchObject({ where: "Your server", state: "setup", models: [] });
    expect(rows.some((r) => r.kind === "openai")).toBe(false);
    expect(rows[0]!.kind).toBe("anthropic");
  });
});
