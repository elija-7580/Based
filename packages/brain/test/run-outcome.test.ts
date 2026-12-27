// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { lacksResult, onlyAnnounces, runPages, type StoredChatEvent } from "../src/index.js";

const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222", C = "33333333-3333-4333-8333-333333333333";
const use = (id: string, name: string, input: unknown = {}): StoredChatEvent => ({ type: "toolUse", id, name, input } as StoredChatEvent);
const result = (id: string, output: string, isError = false): StoredChatEvent => ({ type: "toolResult", id, output, isError } as StoredChatEvent);

describe("runPages: was ein Lauf geschrieben hat", () => {
  it("angelegte Seite, Zeile und ergänzte Seite; jede einmal, in der Reihenfolge des Schreibens", () => {
    const events = [
      use("1", "create_page", { title: "Briefing 22 December" }), { type: "permissionRequest", id: "1", name: "create_page" } as StoredChatEvent,
      use("2", "create_page", { title: "Briefing 22 December" }), result("2", `Created page “Briefing 22 December” (id: ${A})`),
      use("3", "add_row"), result("3", `Added row “Call Lena” (id: ${B}) to “Tasks”`),
      use("4", "append_markdown", { id: C, markdown: "x" }), result("4", "Appended 1 block."),
      use("5", "append_markdown", { id: A, markdown: "y" }), result("5", "Appended 1 block."),
    ];
    expect(runPages(events)).toEqual([{ pageID: A, label: "Briefing 22 December", created: true, text: "y" }, { pageID: B, label: "Call Lena" }, { pageID: C, label: "", text: "x" }]);
  });

  it("gescheiterte, abgelehnte und lesende Aufrufe zählen nicht", () => {
    expect(runPages([
      use("1", "create_page"), result("1", "Outside this agent's write scope. Nothing was written.", true),
      use("2", "create_page"), result("2", "The user declined this action.", true),
      use("3", "read_page", { id: A }), result("3", `Created page “Quoted in a page text” (id: ${A})`),
      use("4", "append_markdown", { id: "not-an-id" }), result("4", "Appended."),
      result("9", `Created page “No matching call” (id: ${B})`),
    ])).toEqual([]);
    expect(runPages([])).toEqual([]);
  });

  // 26.12.2026: Abo-Agenten nennen dieselben Werkzeuge anders; die Seite des Briefings war deshalb nirgends verlinkt.
  it("Claude Code, Codex und run_tool: dieselbe Seite", () => {
    const made = result("1", `Created page “Daily plan” (id: ${A})`), page = { pageID: A, label: "Daily plan", created: true, text: "# Plan" };
    for (const [name, input] of [
      ["based: create_page", { kind: "other", rawInput: { markdown: "# Plan" } }],
      ["mcp__based__create_page", { kind: "other", rawInput: { markdown: "# Plan" } }],
      ["based: create_page", { kind: "execute", rawInput: { server: "based", arguments: { markdown: "# Plan" } } }],
      ["mcp__based__run_tool", { kind: "other", rawInput: { name: "create_page", args: { markdown: "# Plan" } } }],
    ] as const) expect(runPages([use("1", name, input), made]), name).toEqual([page]);
  });
});

describe("lacksResult: Ankündigung oder Ergebnis", () => {
  it.each([
    "I've created the “Daily plan” page and I'm now summarizing what's on it for you.",
    "I’ve read the mails. Now I'll write the page.",
    "Let me check the calendar first.",
    "I'm going to write the summary.",
    "Die Seite ist angelegt, jetzt fasse ich sie zusammen.",
  ])("%s", (text) => expect(onlyAnnounces(text)).toBe(true));
  it.each([
    "Two meetings today, nothing overdue.",
    "The report is ready. Let me know if you need changes.",
    "Skipped: condition not met.",
    "The server is now running and reachable.",
    "I'm now done: three rows updated.",
    "Lumen is cheapest.\n\n- 9 € per seat\n- I'll check the discount next week",
  ])("%s", (text) => expect(onlyAnnounces(text)).toBe(false));
  it("kein Text ist kein Ergebnis", () => expect(lacksResult(" \n")).toBe(true));
});
