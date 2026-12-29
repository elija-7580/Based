// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { parseChatEvents, type StoredChatEvent } from "@based/brain";
import { contextReading } from "./contextReading.js";

const usage = { type: "usage", model: "local/v1", inputTokens: 56, outputTokens: 4 } as const;
const sample = { ...usage, context: { used: 60, size: 100, source: "budget" } } as const;

describe("Context ring", () => {
  it("shows one snapshot after reopening, independently of accumulated usage and long tool outputs", () => {
    const events = parseChatEvents([sample, { type: "toolResult", id: "a", output: "x".repeat(60000), isError: false },
      { ...usage, context: { used: 300, size: 1000, source: "acp" } }, { type: "result", text: "Done", isError: false }]);
    expect(contextReading(events)).toEqual({ part: 0.3, label: "Context · 30% used", detail: "local/v1 · 300 of 1,000 tokens · Last reported by the agent" });
    expect(contextReading([sample], "local/v1")?.label).toBe("Estimated context · 60% used");
    expect(contextReading([sample], "local/v2")).toBeUndefined();
  });
  it("does not resurrect a reading after a reset, missing measurement or bad data", () => {
    const ends: StoredChatEvent[] = [usage, { type: "started" }, { type: "userMessage", text: "hello" },
      { type: "failed", message: "offline" }, { type: "compacted", summary: "smaller", turns: 3 }];
    for (const end of ends) expect(contextReading([sample, end])).toBeUndefined();
    expect(contextReading([])).toBeUndefined();
    expect(contextReading(parseChatEvents([{ ...sample, context: { ...sample.context, size: 0 } }]))).toBeUndefined();
    expect(contextReading([{ ...sample, context: { ...sample.context, used: 110 } }])?.part).toBe(1);
  });
});
