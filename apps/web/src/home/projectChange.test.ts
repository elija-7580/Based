// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { ProjectData, Rec } from "@based/brain";
import { describe, expect, it, vi } from "vitest";
import { lastStep } from "../shell/pageUndo.js";
import type { StoreClient } from "../worker/client.js";
import { changeProject, projectBefore } from "./projectChange.js";
import { projectConflict } from "./projectFields.js";

const project = (data: Partial<ProjectData>) => ({ id: "p", name: "Website", data: { status: "active", ...data } }) as unknown as Rec<ProjectData>;

describe("projectBefore", () => {
  it("nennt nur die geänderten Felder mit ihrem Stand von vorher", () => {
    expect(projectBefore(project({ goal: "Ship", budgetEUR: 20 }), { status: "paused", budgetEUR: 40 })).toEqual({ status: "active", budgetEUR: 20 });
  });
  it("leert, was es vorher nicht gab", () => {
    expect(projectBefore(project({}), { name: "Site", goal: "Ship", budgetEUR: 0, autoReview: true, permissions: "ask *", contextPages: ["a"] }))
      .toEqual({ name: "Website", goal: "", budgetEUR: null, autoReview: false, permissions: "", contextPages: null });
    expect(projectBefore(project({ priority: "low" }), { priority: "high", targetDay: "2027-01-31" })).toEqual({ priority: "low", targetDay: null });
  });
});

describe("changeProject", () => {
  it("⌘Z nach einer abgelehnten Änderung schreibt nichts, auch wenn es schon vor der Antwort kam", async () => {
    let refuse = () => {};
    const agents = vi.fn(() => new Promise((_, rej) => { refuse = () => rej(new Error("read-only")); }));
    const job = changeProject({ agents } as unknown as StoreClient, project({ goal: "Old" }), { goal: "New" });
    const step = lastStep();
    const early = (step!.undo as () => Promise<unknown>)();
    refuse();
    await expect(job).rejects.toThrow("read-only");
    await early;
    expect(agents).toHaveBeenCalledOnce();
    expect(lastStep()).toBeUndefined();
  });
  it("⌘Z nach einer angenommenen Änderung stellt den alten Wert her", async () => {
    const agents = vi.fn(async (_: unknown) => undefined);
    await changeProject({ agents } as unknown as StoreClient, project({ goal: "Old" }), { goal: "New" });
    await (lastStep()!.undo as () => Promise<unknown>)();
    expect(agents).toHaveBeenLastCalledWith({ op: "updateProject", id: "p", patch: { goal: "Old" } });
  });
  it("⌘Z und ⇧⌘Z lassen stehen, was seither jemand anders eintrug", async () => {
    let now = project({ goal: "Old", budgetEUR: 20 });
    const agents = vi.fn(async (q: { op: string; patch?: object }) => {
      if (q.op === "projects") return [now];
      now = { ...now, data: { ...now.data, ...q.patch } };
      return undefined;
    });
    await changeProject({ agents } as unknown as StoreClient, now, { goal: "New", budgetEUR: 40 });
    now = project({ goal: "From the phone", budgetEUR: 40 });
    const step = lastStep()!;
    await (step.undo as () => Promise<unknown>)();
    expect(now.data).toMatchObject({ goal: "From the phone", budgetEUR: 20 });
    await step.redo!();
    expect(now.data).toMatchObject({ goal: "From the phone", budgetEUR: 40 });
    now = project({ goal: "Again", budgetEUR: 1 });
    await expect((step.undo as () => Promise<unknown>)()).rejects.toThrow("changed since");
    expect(now.data).toMatchObject({ goal: "Again", budgetEUR: 1 });
  });
});

it("E1-012: ⇧⌘Z setzt nur wieder, was ⌘Z zurücknahm", async () => {
  let now = { ...project({ budgetEUR: 0 }), name: "Alt" };
  const agents = vi.fn(async (q: { op: string; patch?: { name?: string; budgetEUR?: number } }) => {
    if (q.op === "projects") return [now];
    const { name, ...data } = q.patch!;
    now = { ...now, name: name ?? now.name, data: { ...now.data, ...data } as ProjectData };
    return undefined;
  });
  await changeProject({ agents } as unknown as StoreClient, now, { name: "Neu", budgetEUR: 30 });
  now = { ...now, data: { ...now.data, budgetEUR: 0 } };
  const step = lastStep()!;
  await (step.undo as () => Promise<unknown>)();
  await step.redo!();
  expect(agents).toHaveBeenLastCalledWith({ op: "updateProject", id: "p", patch: { name: "Neu" } });
  expect([now.name, now.data.budgetEUR]).toEqual(["Neu", 0]);
});

it("E1-011: ein Feld, das inzwischen jemand anders änderte, ist ein Widerspruch; derselbe neue Wert nicht", () => {
  expect(projectConflict(project({ budgetEUR: 0 }), { budgetEUR: 20 }, { budgetEUR: 30 })).toContain("budget changed elsewhere");
  expect(projectConflict(project({ budgetEUR: 30 }), { budgetEUR: 20 }, { budgetEUR: 30 })).toBeUndefined();
  expect(projectConflict(project({ budgetEUR: 20, goal: "x" }), { budgetEUR: 20 }, { budgetEUR: 30 })).toBeUndefined();
});
