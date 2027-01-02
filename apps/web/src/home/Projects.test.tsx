// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { projectHomeHidden, projectHomePins, savedProjectViews } from "../shell/storage.js";
import { mount, settle } from "../shell/testDom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { Projects } from "./Projects.js";

vi.mock("../tasks/runtime.js", () => {
  const ui = { active: undefined, approvals: [] };
  return { tasksRuntime: () => ({ getState: () => ui, subscribe: () => () => {} }) };
});

it.each(["board", "grouped"])("sorts by name within each status in %s", layout => {
  const snap = { tasks: [], schedules: [], runs: [], main: {}, spentEUR: 0,
    projects: ["Website", "Client", "Garden"].map((name, i) => ({ id: name, name, createdAt: 0, updatedAt: i,
      data: { v: 1, createdAt: 0, status: i === 2 ? "paused" : "active" } })),
  };
  sessionStorage.setItem("based:list:projects.layout", layout);
  sessionStorage.setItem("based:list:projects.sort", "name");
  const state = { ready: true, status: { state: "ready" }, agents: snap } as unknown as ShellState;
  const client = { agents: async () => ({}) } as unknown as StoreClient;
  const view = mount(<Projects client={client} state={state} onNavigate={vi.fn()} />);
  try {
    expect(view.host.querySelectorAll("[data-testid=project-row]")).toHaveLength(3);
    expect(view.host.querySelectorAll("section[aria-label]")).toHaveLength(layout === "board" ? 3 : 2);
    const active = view.host.querySelector('section[aria-label="Active"]');
    expect(active?.querySelector("li")?.textContent).toContain("Client");
    expect(view.host.querySelector('section[aria-label="Paused"]')?.textContent).toContain("Garden");
  } finally { view.unmount(); sessionStorage.clear(); }
});

it("orders equal projects by the second choice, from the Sort menu, not from Views", async () => {
  const project = (name: string, updatedAt: number) => ({ id: name, name, createdAt: 0, updatedAt, data: { v: 1, createdAt: 0, status: "active" } });
  const snap = { tasks: [], schedules: [], runs: [], main: {}, spentEUR: 0, projects: [project("Bakery", 2), project("Atelier", 1)] };
  const state = { ready: true, status: { state: "ready" }, agents: snap } as unknown as ShellState;
  const view = mount(<Projects client={{ agents: async () => ({}) } as unknown as StoreClient} state={state} onNavigate={vi.fn()} />);
  const names = () => [...view.host.querySelectorAll("[data-testid=project-row]")].map((r) => r.textContent);
  const item = (label: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].filter((el) => el.textContent?.trim() === label).at(-1)!;
  try {
    expect(names()).toEqual(["Bakery", "Atelier"]);
    view.press("Sort");
    // Das Häkchen steht an der zweiten Stufe, nicht das Wort „Selected“.
    const checked = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].filter((el) => el.textContent?.startsWith("Then by") && el.querySelector("svg")).map((el) => el.textContent?.trim());
    expect(checked()).toEqual(["Then by Needs you first"]);
    flushSync(() => item("Then by Name A–Z").click());
    expect(names()).toEqual(["Atelier", "Bakery"]);
    view.press("Sort");
    expect(checked()).toEqual(["Then by Name A–Z"]);
    expect(view.host.querySelector(".portfolio-views")?.textContent).not.toContain("Then by");
  } finally { view.unmount(); sessionStorage.clear(); }
});

it("a project row names only what it has: no sentence, no fillers, a status only when it is not active", () => {
  const project = (name: string, data: object) => ({ id: name, name, createdAt: 0, updatedAt: 0, data: { v: 1, createdAt: 0, status: "active", ...data } });
  const snap = { tasks: [], schedules: [], runs: [], main: {}, spentEUR: 0, projects: [project("Website", {}), project("Garden", { status: "paused" })] };
  const state = { ready: true, status: { state: "ready" }, agents: snap } as unknown as ShellState;
  const view = mount(<Projects client={{ agents: async () => ({}) } as unknown as StoreClient} state={state} onNavigate={vi.fn()} />);
  try {
    const row = (name: string) => [...view.host.querySelectorAll("[data-testid=project-row]")].find((r) => r.textContent?.includes(name))!;
    expect(row("Website").textContent).toBe("Website");
    expect(row("Garden").textContent).toBe("GardenPaused");
    expect(view.host.textContent).not.toMatch(/No next step|No tasks|Track goals|Start with the projects/);
    // Die seltenen Aktionen bleiben erreichbar
    expect(row("Website").querySelector('button[aria-label^="More for"], button[aria-label*="Website"]')).not.toBeNull();
  } finally { view.unmount(); sessionStorage.clear(); }
});

describe("the overview as a working list (#825)", () => {
  afterEach(() => {
    savedProjectViews.set([]); projectHomePins.set([]); projectHomeHidden.set([]);
    sessionStorage.clear(); localStorage.clear();
  });
  const project = (name: string, data: object = {}) => ({ id: name, name, createdAt: 0, updatedAt: 0, data: { v: 1, createdAt: 0, status: "active", ...data } });
  const open = (projects: object[], client: object = {}) => {
    const snap = { tasks: [], schedules: [], runs: [], main: {}, spentEUR: 0, projects };
    const state = { ready: true, status: { state: "ready" }, agents: snap } as unknown as ShellState;
    return mount(<Projects client={{ agents: async () => ({}), showNotice: vi.fn(), ...client } as unknown as StoreClient} state={state} onNavigate={vi.fn()} />);
  };
  const entries = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
  /** Mit `project` der Eintrag aus dem Menü genau dieser Zeile: Die Menüs aller Zeilen liegen zugleich im Dokument, nicht in ihrer Zeile. */
  const pick = (label: string, project?: string) => {
    const owner = project ? document.querySelector(`button[aria-label="More for ${project}"]`)?.getAttribute("aria-controls") : undefined;
    const among = project ? [...document.getElementById(owner ?? "")?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []] : entries();
    const found = among.filter((el) => el.textContent?.trim() === label).at(-1);
    if (!found) throw new Error(`No menu item “${label}”${project ? ` for ${project}` : ""}`);
    flushSync(() => found.click());
  };
  const rows = (host: HTMLElement) => [...host.querySelectorAll("[data-testid=project-row]")].map((row) => row.textContent);
  const view = (name: string, filter: string) => ({ name, filter, search: "", layout: "table", sort: "name", secondary: "updated", people: true });
  /** Ein Häkchen unter Views › Properties…, wie von Hand. */
  const toggle = (page: ReturnType<typeof open>, label: string) => {
    if (!page.field(label)) { page.press("Views"); pick("Properties…"); }
    flushSync(() => page.field(label)!.click());
  };
  /** Ein anderes Fenster schreibt; sein „storage“-Ereignis kommt erst später oder gar nicht. */
  const otherWindow = (views: object[], event = false) => {
    localStorage.setItem("based.projects.views", JSON.stringify(views));
    if (event) flushSync(() => window.dispatchEvent(new StorageEvent("storage", { key: "based.projects.views" })));
  };
  const notice = () => document.querySelector("p[role=alert]")?.textContent;

  it("marks the view that is showing, and stops once a filter changes", () => {
    savedProjectViews.set([view("Clients", "active"), view("On hold", "paused")]);
    const page = open([project("Website"), project("Garden", { status: "paused" })]);
    const marked = () => { page.press("Views"); return entries().filter((el) => el.querySelector("svg") && savedProjectViews.get().some((v) => v.name === el.textContent?.trim())).map((el) => el.textContent?.trim()); };
    try {
      expect(marked()).toEqual([]);
      pick("On hold");
      expect(rows(page.host)).toEqual(["GardenPaused"]);
      expect(marked()).toEqual(["On hold"]);
      pick("Properties…");
      toggle(page, "People");
      expect(marked()).toEqual([]);
    } finally { page.unmount(); }
  });

  it("keeps one view per name, whatever its capitals, and replaces it in place", () => {
    savedProjectViews.set([view("Clients", "active"), view("On hold", "paused")]);
    const page = open([project("Website")]);
    try {
      page.press("Views");
      pick("Save view…");
      page.type("View name", "clients");
      page.press("Update view");
      expect(savedProjectViews.get().map((v) => [v.name, v.filter])).toEqual([["clients", "all"], ["On hold", "paused"]]);
      page.press("Views");
      pick("Save view…");
      page.type("View name", "CLIENTS");
      page.press("Delete view");
      expect(savedProjectViews.get().map((v) => v.name)).toEqual(["On hold"]);
    } finally { page.unmount(); }
  });

  it("keeps the visible properties with each view; a view from before shows them all", () => {
    savedProjectViews.set([view("Before", "all")]);
    const page = open([project("Website", { goal: "Launch in spring", priority: "high", targetDay: "2999-01-31" })]);
    try {
      expect(rows(page.host)).toEqual(["WebsiteLaunch in springHigh priorityTarget Jan 31, 2999"]);
      toggle(page, "Goal");
      toggle(page, "Target date");
      expect(rows(page.host)).toEqual(["WebsiteHigh priority"]);
      page.press("Close");
      expect(page.field("Goal")).toBeUndefined();
      page.press("Views");
      pick("Save view…");
      page.type("View name", "Short");
      page.press("Save view");
      expect(savedProjectViews.get().map((v) => v.hidden)).toEqual([undefined, ["goal", "target"]]);
      page.press("Views");
      pick("Before");
      expect(rows(page.host)).toEqual(["WebsiteLaunch in springHigh priorityTarget Jan 31, 2999"]);
      page.press("Views");
      pick("Short");
      expect(rows(page.host)).toEqual(["WebsiteHigh priority"]);
    } finally { page.unmount(); }
  });

  it("drops the columns nobody wants to see, and their headings with them", () => {
    const page = open([project("Website", { priority: "high" })]);
    const heads = () => [...page.host.querySelectorAll(".portfolio-cols > span")].map((el) => el.textContent);
    try {
      expect(heads()).toEqual(["Project", "Next", "Progress"]);
      toggle(page, "Next step");
      toggle(page, "Progress");
      expect(heads()).toEqual(["Project", "Details"]);
      for (const label of ["Status", "Priority", "Target date", "Monthly budget"]) toggle(page, label);
      expect(rows(page.host)).toEqual(["Website"]);
      expect(page.host.querySelector('[data-portfolio="table"][data-next="hide"][data-details="hide"]')).not.toBeNull();
    } finally { page.unmount(); }
  });

  it.each([false, true])("does not replace a view that another window changed until asked again (storage event: %s)", (event) => {
    savedProjectViews.set([view("Clients", "active")]);
    const page = open([project("Website")]);
    try {
      page.press("Views");
      pick("Clients");
      toggle(page, "Goal");
      page.press("Views");
      pick("Save view…");
      otherWindow([view("Clients", "done"), view("On hold", "paused")], event);
      page.press("Update view");
      expect(notice()).toBe("“Clients” was changed in another window, so it was kept. Choose Update view again to replace it.");
      expect(savedProjectViews.get().map((v) => v.filter)).toEqual(["done", "paused"]);
      page.press("Update view");
      // Die zweite Ansicht des anderen Fensters bleibt in jedem Fall stehen.
      expect(savedProjectViews.get().map((v) => [v.name, v.filter, v.hidden])).toEqual([["Clients", "active", ["goal"]], ["On hold", "paused", undefined]]);
      expect(notice()).toBeUndefined();
    } finally { page.unmount(); }
  });

  it("does not delete a view of the same name that another window made in the meantime", () => {
    savedProjectViews.set([view("Clients", "active")]);
    const page = open([project("Website")]);
    try {
      page.press("Views");
      pick("Clients");
      page.press("Views");
      pick("Save view…");
      otherWindow([view("Clients", "paused")]);
      page.press("Delete view");
      expect(notice()).toBe("“Clients” was changed in another window, so it was kept. Choose Delete view again to delete it.");
      expect(savedProjectViews.get().map((v) => v.filter)).toEqual(["paused"]);
      page.press("Delete view");
      expect(savedProjectViews.get()).toEqual([]);
    } finally { page.unmount(); }
  });

  it("asks again when the view changes once more after the notice", () => {
    savedProjectViews.set([view("Clients", "active")]);
    const page = open([project("Website")]);
    try {
      page.press("Views");
      pick("Save view…");
      page.type("View name", "Clients");
      otherWindow([view("Clients", "done")]);
      page.press("Delete view");
      otherWindow([view("Clients", "paused")]);
      page.press("Delete view");
      expect(notice()).toContain("so it was kept");
      expect(savedProjectViews.get().map((v) => v.filter)).toEqual(["paused"]);
    } finally { page.unmount(); }
  });

  it("a paused pin takes no place on Home, and a pin that has to go is named", () => {
    projectHomePins.set(["Garden", "Website", "Bakery"]);
    const showNotice = vi.fn();
    const page = open([project("Garden", { status: "paused" }), project("Website"), project("Bakery"), project("Client"), project("Studio")], { showNotice });
    try {
      page.press("More for Client");
      pick("Pin to Home", "Client");
      expect(projectHomePins.get()).toEqual(["Client", "Garden", "Website", "Bakery"]);
      expect(showNotice).not.toHaveBeenCalled();
      page.press("More for Studio");
      pick("Pin to Home", "Studio");
      expect(projectHomePins.get()).toEqual(["Studio", "Client", "Garden", "Website"]);
      expect(showNotice).toHaveBeenCalledExactlyOnceWith("Home keeps three pinned projects. Unpinned “Bakery”.");
    } finally { page.unmount(); }
  });

  it("says why a move was refused when someone else changed the status first", async () => {
    sessionStorage.setItem("based:list:projects.layout", "board");
    const showNotice = vi.fn();
    const refused = "The status changed elsewhere in the meantime. Try again to replace it with yours.";
    const agents = async (q: { op: string }) => { if (q.op === "updateProject") throw new Error(refused); return {}; };
    const page = open([project("Website")], { agents, showNotice });
    try {
      page.press("More for Website");
      pick("Move to Done");
      await settle();
      expect(showNotice).toHaveBeenCalledExactlyOnceWith(refused);
    } finally { page.unmount(); }
  });

  it("shows priority and target date where they are set and sorts by them", () => {
    const page = open([
      project("Atelier"), project("Bakery", { priority: "low", targetDay: "2020-01-31" }),
      project("Client", { priority: "high", targetDay: "2999-01-31" }), project("Garden", { priority: "urgent" }),
    ]);
    try {
      expect(rows(page.host)).toEqual(["ClientHigh priorityTarget Jan 31, 2999", "BakeryLow priorityOverdue since Jan 31, 2020", "Atelier", "Garden"]);
      page.press("Sort");
      pick("Target date");
      expect(rows(page.host).map((text) => text?.slice(0, 6))).toEqual(["Bakery", "Client", "Atelie", "Garden"]);
    } finally { page.unmount(); }
  });
});
