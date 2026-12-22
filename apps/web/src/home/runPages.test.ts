// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { StoredChatEvent } from "@based/brain";
import { describe, expect, it } from "vitest";
import { runPages } from "./runPages.js";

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
    expect(runPages(events)).toEqual([{ pageID: A, label: "Briefing 22 December" }, { pageID: B, label: "Call Lena" }, { pageID: C, label: "" }]);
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
});
