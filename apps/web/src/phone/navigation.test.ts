// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { capsuleNavigation, currentArea, phoneNavigation } from "./navigation.js";

describe("phone destinations", () => {
  it("keeps home, inbox, tasks and search in reach and lists every other place once", () => {
    const { tabs, places } = phoneNavigation({ advanced: false, ai: true, channel: "dev" });
    expect(tabs).toEqual(["home", "notifications", "tasks", "search"]);
    // Die ersten sechs sind die Kacheln der Suche.
    expect(places.slice(0, 6)).toEqual(["calendar", "mail", "library", "team", "projects", "settings"]);
    expect(places).toEqual(expect.arrayContaining(["chat", "calls", "customers", "connections", "trash"]));
    expect(places).not.toContain("coding");
    expect(new Set([...tabs, ...places]).size).toBe(tabs.length + places.length);
  });

  it("respects AI and channel availability", () => {
    for (const channel of ["beta", "dev"] as const) {
      const { tabs, places } = phoneNavigation({ advanced: true, ai: false, channel });
      for (const id of ["team", "projects", "chat", "coding", ...tabs]) expect(places).not.toContain(id);
      if (channel === "beta") expect(tabs).toEqual(["home", "library", "search"]);
    }
  });

  it("pins one shortcut without losing Tasks, duplicating links or exposing unavailable features", () => {
    const opts = { advanced: false, ai: true, channel: "dev" as const };
    for (const id of phoneNavigation(opts).options) {
      const { tabs, places } = phoneNavigation(opts, id);
      expect(tabs).toEqual(["home", "notifications", id, "search"]);
      const all = [...tabs, ...places];
      expect(new Set(all).size).toBe(all.length);
      for (const dest of ["tasks", "connections", "settings"]) expect(all).toContain(dest);
    }
    expect(phoneNavigation(opts, "unknown").shortcut).toBe("tasks");
    expect(phoneNavigation({ ...opts, ai: false }, "chat").shortcut).toBe("tasks");
    expect(phoneNavigation({ ...opts, channel: "beta", ai: false }, "calendar").shortcut).toBeUndefined();
  });

  it("never offers a place that already has its tab", () => {
    for (const channel of ["beta", "dev"] as const) for (const ai of [true, false]) {
      const { tabs, options } = phoneNavigation({ advanced: true, ai, channel }, "library");
      expect(new Set(tabs).size).toBe(tabs.length);
      for (const id of options) expect(tabs.filter((t) => t === id).length).toBeLessThanOrEqual(1);
    }
  });

  it("keeps nested records under their parent", () => {
    expect(currentArea({ name: "page", id: "q" })).toBe("library");
    expect(currentArea({ name: "team", tab: "projects" })).toBe("projects");
    expect(currentArea({ name: "project", id: "p" })).toBe("projects");
    expect(currentArea({ name: "customer", id: "c" })).toBe("customers");
    expect(currentArea({ name: "call", id: "m" })).toBe("calls");
    expect(currentArea({ name: "agent", id: "a" })).toBe("team");
  });

  // In der iPhone-App steht Chat schon fest oben; als Wahl für den dritten Platz bewirkte er nichts.
  it("offers only places that change the bar of the iPhone app", () => {
    const opts = { advanced: false, ai: true, channel: "dev" as const };
    const { options } = capsuleNavigation(opts);
    expect(options).not.toContain("chat");
    for (const id of options) expect(capsuleNavigation(opts, id).tabs).toEqual(["home", "notifications", id, "chat"]);
  });
});
