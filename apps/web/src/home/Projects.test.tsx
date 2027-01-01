// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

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
