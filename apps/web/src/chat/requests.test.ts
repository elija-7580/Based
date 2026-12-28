// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { RequestState, Review } from "../inbox/approval.js";
import { NO_TICKS, nextTicks, placeOf, requestGroups, summaryOf } from "./requests.js";

const open = (id: string, tool = "trash_page", input: unknown = { id: "p" + id }): RequestState =>
  ({ id, title: "Move to Trash: “" + id + "”", status: "needsYou", review: { id, tool, input, revision: "r" } as unknown as Review, ...(tool === "trash_page" ? { page: { title: id, place: "", state: "open" as const } } : {}) });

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

  it("sammelt keine Seite, die fehlt oder schon im Papierkorb liegt, und sagt es", () => {
    const gone = (id: string, state: "missing" | "trashed") => ({ ...open(id), page: { title: "", place: "", state } });
    expect(requestGroups([open("a"), open("b"), gone("c", "missing"), gone("d", "trashed")]).single.map((r) => r.id)).toEqual(["c", "d"]);
    expect(placeOf(gone("c", "missing").page)).toBe("This page no longer exists.");
    expect(placeOf({ title: "Row", place: "Customers", state: "open" })).toBe("In Customers");
    expect(placeOf({ title: "Customers", place: "", state: "open", rows: 1 }, 2)).toBe("Top level · Database with 1 row · 2 pages inside");
  });

  it("ein Haken gilt nur der Fassung, die da stand", () => {
    const row = (id: string, revision = "1") => ({ id, revision });
    const first = nextTicks(NO_TICKS, [row("a"), row("b")]);
    expect([...first.on]).toEqual(["a", "b"]);
    expect(nextTicks(first, [row("a"), row("b")])).toBe(first);
    expect([...nextTicks(first, [row("a", "2"), row("b"), row("c")]).on], "geändert: ohne, neu: mit").toEqual(["b", "c"]);
    const chosen = { ...first, on: new Set(["a"]), touched: true };
    expect([...nextTicks(chosen, [row("b"), row("c")]).on], "nach einer Wahl bleibt Abgewähltes ab und Neues beginnt ohne").toEqual([]);
  });

  it("E4-026: zwei Anträge für dieselbe Seite sind nicht zwei Seiten", () => {
    const row = (id: string, page: string): RequestState => ({ id, title: "Move to Trash: “" + page + "”", status: "done" });
    expect(summaryOf([row("a", "Plan"), row("b", "Plan")])[0]!.text).toBe("2 requests to move pages to the Trash");
    expect(summaryOf([row("a", "Plan"), row("b", "Notes")])[0]!.text).toBe("Move 2 pages to the Trash");
  });

  it("sagt je Ergebnis einmal, was daraus wurde", () => {
    const row = (id: string, status: string, result?: string): RequestState => ({ id, title: "Move to Trash: “" + id + "”", status, ...(result ? { result } : {}) });
    expect(summaryOf([row("a", "done"), row("b", "done"), row("c", "queued"), row("d", "running"), row("e", "failed", "Page is locked")])).toEqual([
      { status: "done", text: "Move 2 pages to the Trash" }, { status: "queued", text: "Move 2 pages to the Trash" },
      { status: "failed", text: "Move to Trash: “e”", reason: "Page is locked" },
    ]);
  });
});
