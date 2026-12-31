// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { historyForModel, type StoredChatEvent } from "../src/index.js";

it("keeps earlier results, interruptions and different inputs even when the tool reuses the same ID", () => {
  const call = (title: string) => ({ type: "toolUse" as const, id: "c", name: "create_page", input: { title } });
  const resume = { type: "userMessage", agentPrompt: true, text: "Continue" };
  const events: StoredChatEvent[] = [
    call("Done"), { type: "toolResult", id: "c", output: "Created" },
    call("Draft"), { type: "failed", message: "Stopped" }, resume,
    call("Changed"), resume,
    call("Draft"),
  ];
  const history = historyForModel(events, { callID: "c", name: "create_page", arguments: { title: "Draft" } });
  expect(history.flatMap(m => m.toolCalls ?? []).map(c => c.arguments)).toEqual([
    { title: "Done" }, { title: "Draft" }, { title: "Changed" },
  ]);
  expect(history.filter(m => m.role === "tool").map(m => m.content)).toEqual([
    "Created", "(interrupted – no result)", "(interrupted – no result)",
  ]);
  expect(events.at(-1)).toEqual(call("Draft"));
});

it("preserves a different GitHub target or comment when comparing a short reference with a resolved URL", () => {
  const pending = { callID: "c", name: "github_comment", arguments: { issue: "https://github.com/studio/site/issues/1", body: "Reviewed." } };
  const history = (issue: string, body: string) => historyForModel([
    { type: "toolUse", id: pending.callID, name: pending.name, input: { issue, body } },
  ], pending);
  expect(history("studio/site#1", "Reviewed.")).toEqual([]);
  expect(history("studio/site#2", "Reviewed.")).toHaveLength(2);
  expect(history("studio/site#1", "Different.")).toHaveLength(2);
});

it("accepts a resolved default account but preserves a change to any explicit sender or recipient", () => {
  const draft = { to: "team@example.invalid", text: "Hello" };
  const pending = { callID: "m", name: "mail_send", arguments: { ...draft, account: "work@example.invalid" } };
  const history = (input: Record<string, string>) => historyForModel([
    { type: "toolUse", id: pending.callID, name: pending.name, input },
  ], pending);
  expect(history(draft)).toEqual([]);
  expect(history({ ...draft, account: "other@example.invalid" })).toHaveLength(2);
  expect(history({ ...draft, to: "other@example.invalid" })).toHaveLength(2);
});
