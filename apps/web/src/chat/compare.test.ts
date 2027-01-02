// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { ScriptedEngine } from "@based/brain";
import { expect, it } from "vitest";
import { compareAnswer, metrics } from "./compare.js";

it("returns finished output, accounts for estimated usage and honours cancellation", async () => {
  const engine = new ScriptedEngine({ script: [{ text: "Übung" }] });
  const control = new AbortController();
  const answer = await compareAnswer(engine, "test", "@", control.signal);
  expect(answer.text).toBe("Übung");
  expect(metrics({ ...answer, cost: 0.02, usage: [{ type: "usage", inputTokens: 10, outputTokens: 3, estimated: true }] })).toContain("13 tokens · ≈ $0.02000");
  const call = { type: "usage" as const, inputTokens: 10, outputTokens: 3, estimated: true };
  expect(metrics({ ...answer, cost: 0.02, usage: [{ ...call, costBasis: "unknown" }] })).toContain("≈ $0.02000 · API price unknown");
  expect(metrics({ ...answer, cost: 0.02, usage: [{ ...call, costBasis: "api" }] })).toMatch(/≈ \$0\.02000$/);
  expect(metrics({ ...answer, cost: 0, usage: [{ ...call, costBasis: "local" }] })).toMatch(/13 tokens · Local$/);
  expect(metrics({ ...answer, cost: 0, usage: [{ ...call, costBasis: "subscription" }] })).toMatch(/13 tokens · Subscription$/);
  control.abort();
  await expect(compareAnswer(engine, "test", "again", control.signal)).rejects.toThrow();
});
