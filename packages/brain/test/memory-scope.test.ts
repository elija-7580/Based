// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it, vi } from "vitest";
import { approvalText } from "../src/agents/approvalText.js";
import { readMemories } from "../src/memory/reading.js";
import { chatMemories, settled, standingContext, worthReading } from "../src/memory/decisions.js";

it("does not automatically replace a scoped decision or choose among namesakes", async () => {
  const keep = vi.fn();
  const user = "Ab jetzt immer montags liefern.";
  const prior = { id: "a", title: "Atlas", body: "Freitag", kind: "Decision" as const, own: true };
  for (const existing of [[{ ...prior, about: ["project-a"] }], [prior, { ...prior, id: "b", title: "ATLAS!" }], [{ ...prior, by: "agent" }]]) {
    const events = await readMemories({ user, decide: true, existing: async () => existing, keep,
      complete: async () => JSON.stringify([{ type: "Decision", title: "Atlas", body: "Montag", existing: "m1", change: "replaces", quote: user, clear: true }]) });
    expect(events).toMatchObject([{ type: "memorySuggestion", suggestion: { replaces: "a" } }]);
  }
  expect(keep).not.toHaveBeenCalled();
});

it("does not treat a forwarded decision as the user's own even after a personal introduction", () => {
  const quote = "Ab jetzt immer montags liefern.";
  for (const prefix of ["WG: Atlas", "---------- Forwarded message ---------", "Am Dienstag schrieb Anna:", "On Friday Anna wrote:"]) {
    const tail = prefix + "\n" + quote;
    expect(worthReading(tail)).toBe(false);
    expect(settled({ quote, title: "Atlas", kind: "Decision", body: quote, sensitive: false, clear: true }, "Ich mag Atlas.\n" + tail)).toBe(false);
  }
});

it("asks to record a past send with the next due time and keeps internal keys private", () => {
  const sent = "2027-01-05T11:00:00+01:00", due = "2027-01-08T11:00:00+01:00";
  expect(approvalText("manage_commitment", { op: "confirm_sent", sent, due, key: "private" })).toBe(
    "Wants to record that you sent the message at " + new Date(sent).toLocaleString() + " and schedule the next follow-up for " + new Date(due).toLocaleString());
});

it("drops the entire extraction if an active source changes during completion", async () => {
  const keep = vi.fn();
  const user = "Ab jetzt immer montags liefern.";
  const prior = { id: "a", title: "Atlas", body: "Freitag", kind: "Decision" as const, own: true };
  for (const next of [[], [{ ...prior, body: "Dienstag" }], [{ ...prior, status: "Superseded" as const }]]) {
    const existing = vi.fn().mockResolvedValueOnce([prior, { ...prior, id: "b", title: "Hidden", status: "To review" }]).mockResolvedValue(next);
    const events = await readMemories({ user, decide: true, existing, keep, complete: async (_, prompt) => {
      expect(prompt).not.toContain("Hidden");
      return JSON.stringify([{ type: "Decision", title: "Atlas", body: "Montag", quote: user, clear: true, existing: "m1", change: "replaces" }]);
    } });
    expect(events).toEqual([]);
  }
  expect(keep).not.toHaveBeenCalled();
});

it("keeps conflicting namesakes out of actionable context and asks only for relevant cases", () => {
  const prior = { id: "a", title: "Atlas", body: "Friday", kind: "Decision" as const, own: true, about: ["project-a"] };
  const memories = [prior, { ...prior, id: "b", title: "ATLAS!", body: "Monday", about: ["project-b"] }];
  for (const text of [chatMemories({ memories, query: "Atlas" }), standingContext({ memories, agent: true, query: "", ranked: ["b"] })]) {
    expect(text.match(/\?/g)).toHaveLength(1);
    expect(text).toContain("Friday (about project-a)");
    expect(text).toContain("Monday (about project-b)");
    expect(text).not.toContain("use_decision");
  }
  expect(standingContext({ memories, query: "weather" })).toBe("");
  expect(standingContext({ memories: [prior], query: "Atlas" })).toContain("Friday (id: a)");
});
