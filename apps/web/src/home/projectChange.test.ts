// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { ProjectData, Rec } from "@based/brain";
import { describe, expect, it } from "vitest";
import { projectBefore } from "./projectChange.js";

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
