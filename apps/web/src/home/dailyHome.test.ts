// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { readLayout } from "../shell/layoutOptions.js";
import { continuingPages } from "./dailyHome.js";

it("reads the saved arrangement without guessing", () => {
  expect(readLayout({ stage: "timeline", view: "agents" })).toMatchObject({ daily: false, stage: "timeline", view: "agents" });
  expect(readLayout({ daily: "yes" }).daily).toBe(false);
  expect(readLayout({ daily: true, calendar: false })).toMatchObject({ daily: true, calendar: false });
});
it("resumes edited, accessible pages in edit order without filling space with incidental visits", () => {
  const history = ["draft", "read", "trash", "blank", "edited", "other", "old"].map((id, i) =>
    ({ id, at: 100 - i, editedAt: [3, 0, 9, 7, 5, 2, 1][i] }));
  const pages = continuingPages(history, id => id === "trash" ? undefined : id === "blank" ? " Untitled " : id);
  expect(pages.map(r => r.id)).toEqual(["edited", "draft", "other"]);
  expect(history[0]?.id).toBe("draft");
});

describe("which Home opens", () => {
  /** The module reads the choice once per window. */
  const fresh = async () => {
    vi.resetModules();
    const [{ classicHome, chooseHome }, { currentLayout }] = [await import("./dailyHome.js"), await import("../shell/layoutOptions.js")];
    return { chooseHome, daily: () => currentLayout().daily || !classicHome.get() };
  };
  beforeEach(() => localStorage.clear());

  it("is Daily Home without a choice, also where an older build saved its default", async () => {
    expect((await fresh()).daily()).toBe(true);
    localStorage.clear();
    localStorage.setItem("based.layout.v1", JSON.stringify({ daily: false, view: "tasks" }));
    expect((await fresh()).daily()).toBe(true);
  });
  it("respects an earlier choice in both directions", async () => {
    localStorage.setItem("based.daily.someone", "{}");
    localStorage.setItem("based.layout.v1", JSON.stringify({ daily: false }));
    expect((await fresh()).daily()).toBe(false);
    localStorage.clear();
    localStorage.setItem("based.daily.someone", "{}");
    localStorage.setItem("based.layout.v1", JSON.stringify({ daily: true }));
    expect((await fresh()).daily()).toBe(true);
  });
  it("remembers the classic Home and the way back", async () => {
    const first = await fresh();
    first.chooseHome("classic");
    expect(first.daily()).toBe(false);
    const second = await fresh();
    expect(second.daily()).toBe(false);
    second.chooseHome("daily");
    // Arranging Daily Home later is not a reason to fall back.
    localStorage.setItem("based.daily.someone", "{}");
    expect((await fresh()).daily()).toBe(true);
  });
});
