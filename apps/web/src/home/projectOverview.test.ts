// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { ProjectData, Rec } from "@based/brain";
import { describe, expect, it } from "vitest";
import type { SavedProjectView } from "../shell/storage.js";
import {
  changedElsewhere, columnsIn, comparePriority, compareProjects, compareTarget, DEFAULT_SECONDARY, DEFAULT_SORT, hiddenIn, knownPriority, pinToHome,
  sameView, targetMissed, viewNamed, viewVersion, withView, type SortableProject,
} from "./projectOverview.js";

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

describe("sorting by two levels", () => {
  const entry = (name: string, rank: number, priority?: string): SortableProject =>
    ({ p: { id: name, name, updatedAt: 0, data: { status: "active", ...(priority ? { priority } : {}) } } as unknown as Rec<ProjectData>, rank });
  const order = (sort: string, secondary: string, entries: SortableProject[], open: Record<string, number> = {}) =>
    [...entries].sort(compareProjects(sort, secondary, (id) => open[id] ?? 0)).map((each) => each.p.name);

  it("follows the chosen second level when the priority is equal, whatever is waiting or running", () => {
    const entries = [entry("Website", 0, "high"), entry("Client", 6, "high"), entry("Atelier", 1, "low")];
    expect(order("level", "name", entries)).toEqual(["Client", "Website", "Atelier"]);
    expect(order("level", "tasks", entries, { Client: 3, Website: 1 })).toEqual(["Client", "Website", "Atelier"]);
    expect(order("level", "priority", entries)).toEqual(["Website", "Client", "Atelier"]);
  });
  it("keeps what an older view meant by “priority”, and reads an unknown order the same way", () => {
    const entries = [entry("Website", 6, "high"), entry("Client", 0), entry("Atelier", 3, "low")];
    for (const id of ["priority", "from-a-newer-version"]) expect(order(id, "updated", entries)).toEqual(["Client", "Atelier", "Website"]);
  });
  it("keeps the order people know while no project has a priority", () => {
    expect(order(DEFAULT_SORT, DEFAULT_SECONDARY, [entry("Atelier", 6), entry("Website", 0), entry("Client", 3)])).toEqual(["Website", "Client", "Atelier"]);
  });
});

describe("visible properties of a view", () => {
  it("shows everything in a view from before the choice existed", () => {
    expect(hiddenIn(view("Old"))).toEqual([]);
    expect(sameView(view("Old"), view("Old", { hidden: [] }))).toBe(true);
  });
  it("tolerates what it cannot read and keeps names from a newer version", () => {
    for (const hidden of ["goal", 7, null, { goal: true }]) expect(hiddenIn({ hidden })).toEqual([]);
    expect(hiddenIn({ hidden: ["target", 7, "goal", "goal", "people", "sources"] })).toEqual(["goal", "sources", "target"]);
  });
  it("tells views apart by their hidden properties, not by the order they were hidden in", () => {
    expect(sameView(view("A", { hidden: ["goal", "next"] }), view("A", { hidden: ["next", "goal"] }))).toBe(true);
    expect(sameView(view("A", { hidden: ["goal"] }), view("A"))).toBe(false);
  });
  it("offers only what the layout can show", () => {
    const ids = (layout: string) => columnsIn(layout).map((column) => column.id);
    expect(ids("table")).toEqual(["goal", "next", "people", "tasks", "status", "priority", "target", "budget"]);
    expect(ids("board")).toEqual(["goal", "next", "people", "tasks", "priority", "target", "budget"]);
    expect(ids("list")).toEqual(["tasks", "status", "priority", "target", "budget"]);
    expect(ids("grouped")).toEqual(["tasks", "priority", "target", "budget"]);
  });
});

describe("a view changed in another window", () => {
  const before = view("Clients"), after = view("Clients", { filter: "done" });
  const none = { name: "", version: "" };
  it("is noticed against the state this window applied, and otherwise against the one it opened the form with", () => {
    expect(changedElsewhere(before, [before], none)).toBe(false);
    expect(changedElsewhere(after, [before], none)).toBe(true);
    // Das Formular kennt den neuen Stand schon, angewendet ist aber noch der alte.
    expect(changedElsewhere(after, [after], { name: "Clients", version: viewVersion(before) })).toBe(true);
    expect(changedElsewhere(after, [after], { name: "On hold", version: viewVersion(view("On hold")) })).toBe(false);
  });
  it("is noticed when the name is new, or the view was deleted and made again", () => {
    expect(changedElsewhere(after, [], none)).toBe(true);
    expect(changedElsewhere(after, [before], { name: "Clients", version: viewVersion(before) })).toBe(true);
    expect(changedElsewhere(view("Clients", { hidden: ["goal"] }), [before], none)).toBe(true);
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
