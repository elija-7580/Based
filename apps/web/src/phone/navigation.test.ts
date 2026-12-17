// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { currentArea, phoneNavigation } from "./navigation.js";

describe("phone destinations", () => {
  it("keeps the primary rail stable and gives projects and communication their own destinations", () => {
    const { tabs, more } = phoneNavigation({ advanced: false, ai: true, channel: "dev" });
    expect(tabs).toEqual(["home", "notifications", "tasks", "search"]);
    const items = more.flatMap(group => group.items);
    expect(items).toEqual(expect.arrayContaining(["team", "projects", "chat", "mail", "calendar", "calls", "customers", "library"]));
    expect(items).not.toContain("coding");
    expect(new Set([...tabs, ...items]).size).toBe(tabs.length + items.length);
  });

  it("respects AI and channel availability without duplicate or empty groups", () => {
    for (const channel of ["beta", "dev"] as const) {
      const { tabs, more } = phoneNavigation({ advanced: true, ai: false, channel });
      expect(tabs.filter(id => id === "search")).toHaveLength(1);
      expect(more.every(group => group.items.length > 0)).toBe(true);
      const items = more.flatMap(group => group.items);
      for (const id of ["team", "projects", "chat", "coding", ...tabs]) expect(items).not.toContain(id);
      if (channel === "beta") expect(tabs).toEqual(["home", "library", "search"]);
    }
  });

  it("keeps nested records under their parent and honors a custom home page", () => {
    expect(currentArea({ name: "page", id: "p" }, "p")).toBe("home");
    expect(currentArea({ name: "page", id: "q" }, "p")).toBe("library");
    expect(currentArea({ name: "team", tab: "projects" })).toBe("projects");
    expect(currentArea({ name: "project", id: "p" })).toBe("projects");
    expect(currentArea({ name: "customer", id: "c" })).toBe("customers");
    expect(currentArea({ name: "call", id: "m" })).toBe("calls");
    expect(currentArea({ name: "agent", id: "a" })).toBe("team");
  });
});
