// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// #825: Priorität und Zieltag am Projekt. Additiv zum Format: fehlen beide, ist das Projekt wie bisher.
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { AgentStore, getProjectText } from "../src/index.js";

function setup() {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const id = agents.createProject("Website").id;
  return { store, agents, id, data: () => agents.projects().find((p) => p.id === id)!.data };
}

it("sets, keeps and removes both fields", () => {
  const { agents, id, data, store } = setup();
  expect(data()).not.toHaveProperty("priority");
  agents.updateProject(id, { priority: "high", targetDay: "2027-01-31" });
  agents.updateProject(id, { goal: "Ship" });
  expect(data()).toMatchObject({ priority: "high", targetDay: "2027-01-31", goal: "Ship" });
  expect(getProjectText(store, id)).toContain("Priority: high\nTarget date: 2027-01-31");
  agents.updateProject(id, { priority: null, targetDay: null });
  expect(data()).not.toHaveProperty("priority");
  expect(data()).not.toHaveProperty("targetDay");
});

it("refuses a level or day that does not exist and writes nothing of the change", () => {
  const { agents, id, data } = setup();
  expect(() => agents.updateProject(id, { name: "Shop", priority: "urgent" as never })).toThrow("Choose high, medium or low priority.");
  expect(() => agents.updateProject(id, { name: "Shop", targetDay: "2027-02-30" })).toThrow("Choose a valid target date.");
  expect(agents.projects().find((p) => p.id === id)!.name).toBe("Website");
  expect(data()).not.toHaveProperty("targetDay");
});
