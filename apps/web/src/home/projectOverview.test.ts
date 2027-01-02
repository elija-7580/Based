// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { ProjectData, Rec } from "@based/brain";
import { describe, expect, it } from "vitest";
import type { SavedProjectView } from "../shell/storage.js";
import { comparePriority, compareTarget, knownPriority, pinToHome, sameView, targetMissed, viewNamed, withView } from "./projectOverview.js";

const view = (name: string, patch: Partial<SavedProjectView> = {}): SavedProjectView => ({ name, filter: "all", search: "", layout: "table", sort: "name", secondary: "updated", people: true, ...patch });
const due = (targetDay: string, status = "active") => ({ id: "p", name: "P", data: { status, targetDay } }) as unknown as Rec<ProjectData>;

describe("priority and target date", () => {
  it("reads a level from a newer version as not set", () => {
    expect(knownPriority("urgent")).toBeUndefined();
    expect(["low", "urgent", "high", undefined, "medium"].sort(comparePriority)).toEqual(["high", "medium", "low", "urgent", undefined]);
  });
  it("sorts the nearest target first and projects without one last", () => {
    expect([undefined, "2027-02-01", "2026-12-31"].map((day) => ({ day })).sort((a, b) => compareTarget(a.day, b.day)).map((x) => x.day)).toEqual(["2026-12-31", "2027-02-01", undefined]);
  });
  it("is not overdue on the day itself, nor once the project is done", () => {
    const evening = new Date(2027, 0, 31, 23, 59);
    expect(targetMissed(due("2027-01-31"), evening)).toBe(false);
    expect(targetMissed(due("2027-01-31"), new Date(2027, 1, 1, 0, 0))).toBe(true);
    expect(targetMissed(due("2027-01-30", "done"), evening)).toBe(false);
  });
});

describe("saved views", () => {
  it("compares what a view shows, not its name", () => {
    expect(sameView(view("A"), view("B"))).toBe(true);
    for (const patch of [{ filter: "done" }, { search: "x" }, { layout: "board" }, { sort: "tasks" }, { secondary: "name" }, { people: false }]) expect(sameView(view("A"), view("A", patch))).toBe(false);
  });
  it("prefers the exact spelling when older views differ only in capitals", () => {
    const views = [view("clients", { filter: "done" }), view("Clients")];
    expect(viewNamed(views, " Clients ")).toBe(views[1]);
    expect(withView(views, view("Clients", { filter: "paused" }))).toEqual([views[0], view("Clients", { filter: "paused" })]);
    expect(viewNamed(views, "")).toBeUndefined();
  });
  it("adds a new name at the end", () => {
    expect(withView([view("A")], view("B")).map((v) => v.name)).toEqual(["A", "B"]);
  });
});

describe("pins on Home", () => {
  it("replaces the oldest of three visible pins only", () => {
    expect(pinToHome(["a", "b", "c"], "d", new Set(["a", "b", "c", "d"]))).toEqual({ pins: ["d", "a", "b"], replaced: ["c"] });
    expect(pinToHome(["paused", "a", "b"], "d", new Set(["a", "b", "d"]))).toEqual({ pins: ["d", "paused", "a", "b"], replaced: [] });
    expect(pinToHome(["a", "b"], "a", new Set(["a", "b"]))).toEqual({ pins: ["a", "b"], replaced: [] });
  });
});
