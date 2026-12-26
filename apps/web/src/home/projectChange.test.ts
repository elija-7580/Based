// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { ProjectData, Rec } from "@based/brain";
import { describe, expect, it, vi } from "vitest";
import { lastStep } from "../shell/pageUndo.js";
import type { StoreClient } from "../worker/client.js";
import { changeProject, projectBefore } from "./projectChange.js";

const project = (data: Partial<ProjectData>) => ({ id: "p", name: "Website", data: { status: "active", ...data } }) as unknown as Rec<ProjectData>;

describe("projectBefore", () => {
  it("nennt nur die geänderten Felder mit ihrem Stand von vorher", () => {
    expect(projectBefore(project({ goal: "Ship", budgetEUR: 20 }), { status: "paused", budgetEUR: 40 })).toEqual({ status: "active", budgetEUR: 20 });
  });
  it("leert, was es vorher nicht gab", () => {
    expect(projectBefore(project({}), { name: "Site", goal: "Ship", budgetEUR: 0, autoReview: true, permissions: "ask *", contextPages: ["a"] }))
      .toEqual({ name: "Website", goal: "", budgetEUR: null, autoReview: false, permissions: "", contextPages: null });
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
