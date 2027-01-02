// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { mount } from "../shell/testDom.js";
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
    expect(checked()).toEqual(["Then by Recently changed"]);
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
