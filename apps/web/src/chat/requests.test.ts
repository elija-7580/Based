// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { RequestState, Review } from "../inbox/approval.js";
import { requestGroups, summaryOf } from "./requests.js";

const open = (id: string, tool = "trash_page", input: unknown = { id: "p" + id }): RequestState =>
  ({ id, title: "Move to Trash: “" + id + "”", status: "needsYou", review: { id, tool, input, revision: "r" } as unknown as Review });

describe("Rückfragen unter einer Antwort", () => {
  it("sammelt nur Seiten für den Papierkorb, alles andere bleibt einzeln", () => {
    const g = requestGroups([open("a"), open("b"), open("c", "delete_forever"), open("d", "mail_send", { to: "kim@outside.example" }), { id: "e", title: "x", status: "done" }]);
    expect(g.pages.map((r) => r.id)).toEqual(["a", "b"]);
    expect(g.single.map((r) => r.id)).toEqual(["c", "d"]);
    expect(g.answered.map((r) => r.id)).toEqual(["e"]);
    expect(requestGroups([open("a")]).single).toHaveLength(1);
    // Eine weitere Angabe im Aufruf sähe man in der Liste nicht.
    expect(requestGroups([open("a"), open("b"), open("f", "trash_page", { id: "pf", forever: true })]).single.map((r) => r.id)).toEqual(["f"]);
  });

  it("sagt je Ergebnis einmal, was daraus wurde", () => {
    const row = (id: string, status: string, result?: string): RequestState => ({ id, title: "Move to Trash: “" + id + "”", status, ...(result ? { result } : {}) });
    expect(summaryOf([row("a", "done"), row("b", "done"), row("c", "queued"), row("d", "running"), row("e", "failed", "Page is locked")])).toEqual([
      { status: "done", text: "Move 2 pages to the Trash" }, { status: "queued", text: "Move 2 pages to the Trash" },
      { status: "failed", text: "Move to Trash: “e”", reason: "Page is locked" },
    ]);
  });
});
