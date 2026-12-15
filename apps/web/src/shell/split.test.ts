// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Geteilte Ansicht (Aufbau wie Macro, Elija 11.12.2026): zwei Tabs nebeneinander, je eigener Verlauf.
import { describe, expect, it } from "vitest";
import { History, type Route, type SavedTabs, type TabsStorage } from "./router.js";

// Passing undefined selects browserTabsStorage(), shared between tests on Node 26.

function fakeWindow(hash = "") {
  const win = {
    location: { hash },
    history: {
      state: null as unknown,
      pushState(s: unknown, _t: string, url: string) { this.state = s; win.location.hash = url; },
      replaceState(s: unknown, _t: string, url: string) { this.state = s; win.location.hash = url; },
    },
    addEventListener: () => undefined,
  };
  return win as unknown as Pick<Window, "location" | "history" | "addEventListener">;
}
const page = (id: string): Route => ({ name: "page", id });

// Passing undefined selects browserTabsStorage(), shared across tests on Node with Web Storage.
const isolatedTabs: TabsStorage = { load: () => undefined, save: () => undefined };

describe("geteilte Ansicht", () => {
  it("docks Home and Tasks on either side, retaining histories and active tab", () => {
    const h = new History(fakeWindow("#home"), isolatedTabs);
    const home = h.activeID;
    h.dock({ route: { name: "tasks" } }, "right");
    expect(h.split).toMatchObject({ left: { id: home }, right: { route: { name: "tasks" } }, active: "left" });
    const tasks = h.split!.right.id;
    h.activate(tasks);
    h.navigate(page("task-1"));
    h.closeSplit();
    h.dock({ tab: home }, "right");
    expect(h.split).toMatchObject({ left: { id: tasks, canBack: true }, right: { id: home } });
    h.back();
    expect(h.route).toEqual({ name: "tasks" });
    h.dock({ tab: tasks }, "right");
    expect(h.split).toMatchObject({ right: { id: tasks, canForward: true }, active: "right" });
    h.closeSplit();
    h.dock({ route: { name: "home" } }, "left");
    expect(h.tabs).toHaveLength(2);
    expect(h.split?.left.id).toBe(home);
  });

  it("replaces only the drop side and keeps the displaced tab and its history", async () => {
    const h = new History(fakeWindow("#home"), isolatedTabs);
    h.navigate(page("draft"));
    const draft = h.activeID;
    h.dock({ route: { name: "tasks" } }, "right");
    const tasks = h.split!.right.id;
    h.setLeaveGuard({ needs: () => true, ask: async () => false });
    h.dock({ route: { name: "library" } }, "left");
    await Promise.resolve();
    expect(h.tabs).toHaveLength(2);
    expect(h.activeID).toBe(draft);
    h.setLeaveGuard(undefined);
    h.dock({ route: { name: "library" } }, "left");
    expect(h.split).toMatchObject({ left: { route: { name: "library" } }, right: { id: tasks }, active: "left" });
    expect(h.tabs.find((t) => t.id === draft)?.canBack).toBe(true);
    h.dock({ tab: draft }, "right");
    expect(h.split).toMatchObject({ left: { route: { name: "library" } }, right: { id: draft }, active: "left" });
    h.dock({ route: page("draft") }, "left");
    expect(h.split).toMatchObject({ left: { id: draft }, right: { route: { name: "library" } }, active: "right" });
  });

  it("ignores stale tabs and duplicate views", () => {
    const h = new History(fakeWindow("#home"), isolatedTabs);
    h.dock({ tab: "gone" }, "right");
    h.dock({ tab: h.activeID }, "left");
    h.dock({ route: h.route }, "right");
    expect(h.split).toBeUndefined();
    expect(h.tabs).toHaveLength(1);
  });
  it("openBeside legt einen Tab rechts daneben an; der Fokus bleibt links", () => {
    const h = new History(fakeWindow("#page-a"), isolatedTabs);
    h.openBeside(page("b"));
    expect(h.tabs.map((t) => t.route)).toEqual([page("a"), page("b")]);
    expect(h.route).toEqual(page("a"));
    expect(h.split).toMatchObject({ left: { route: page("a") }, right: { route: page("b") }, active: "left" });
  });

  it("ein zweites openBeside ersetzt die andere Hälfte und behält deren Verlauf", () => {
    const h = new History(fakeWindow("#page-a"), isolatedTabs);
    h.openBeside(page("b"));
    h.openBeside(page("c"));
    expect(h.tabs).toHaveLength(2);
    expect(h.split?.right).toMatchObject({ route: page("c"), canBack: true });
    // aus der rechten Hälfte heraus ersetzt es die linke
    h.activate(h.split!.right.id);
    expect(h.split?.active).toBe("right");
    h.openBeside({ name: "library" });
    expect(h.split?.left.route).toEqual({ name: "library" });
    expect(h.route).toEqual(page("c"));
  });

  it("dieselbe Route gibt es nicht zweimal nebeneinander", () => {
    const h = new History(fakeWindow("#page-a"), isolatedTabs);
    h.openBeside(page("a"));
    expect(h.split).toBeUndefined();
    expect(h.tabs).toHaveLength(1);
    h.openBeside(page("b"));
    h.navigate(page("b")); // links dieselbe Seite wie rechts: nur eine Fläche
    expect(h.split).toBeUndefined();
    h.back();
    expect(h.split).toBeDefined();
  });

  it("Navigieren trifft nur die aktive Hälfte; jede hat ihren Verlauf", () => {
    const h = new History(fakeWindow("#page-a"), isolatedTabs);
    h.openBeside(page("b"));
    h.navigate({ name: "tasks" });
    expect(h.split).toMatchObject({ left: { route: { name: "tasks" }, canBack: true }, right: { route: page("b"), canBack: false } });
    const right = h.pane(h.split!.right.id);
    expect(right.canBack).toBe(false);
    const left = h.pane(h.split!.left.id);
    h.activate(h.split!.right.id);
    left.back(); // aktiviert die linke Hälfte und geht dort zurück
    expect(h.split).toMatchObject({ active: "left", left: { route: page("a"), canForward: true } });
  });

  it("ein dritter Tab blendet die geteilte Ansicht aus, zurück blendet sie wieder ein; Schließen löst sie auf", () => {
    const h = new History(fakeWindow("#page-a"), isolatedTabs);
    h.openBeside(page("b"));
    const third = h.openTab({ name: "trash" });
    expect(h.split).toBeUndefined();
    h.activate(h.tabs[0]!.id);
    expect(h.split).toBeDefined();
    h.closeSplit();
    expect(h.split).toBeUndefined();
    expect(h.tabs).toHaveLength(3);
    h.openBeside(page("c"));
    h.close(h.split!.right.id);
    expect(h.split).toBeUndefined();
    expect(h.tabs.map((t) => t.id)).toContain(third);
  });

  it("bleibt nach Neuladen; ein gespeichertes Paar mit fehlendem Tab wird ignoriert", () => {
    let saved: SavedTabs | undefined;
    const storage: TabsStorage = { load: () => saved, save: (s) => { saved = s; } };
    const h = new History(fakeWindow("#page-a"), storage);
    h.openBeside(page("b"));
    expect(saved?.split).toHaveLength(2);
    const again = new History(fakeWindow(), storage);
    expect(again.split).toMatchObject({ left: { route: page("a") }, right: { route: page("b") } });
    saved = { ...saved!, split: [saved!.tabs[0]!.id, "gone"] };
    expect(new History(fakeWindow(), storage).split).toBeUndefined();
    again.closeSplit();
    expect(saved && "split" in saved).toBe(false);
  });
});
