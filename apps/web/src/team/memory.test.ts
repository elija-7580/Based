// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MAIN_AGENT_ID, type AgentSnapshot, type MemoryRecord } from "@based/brain";
import { describe, expect, it } from "vitest";
import { memoryGroups, sourceOf, matchesMemory, origins } from "./memory.js";

const snap = { agents: [{ id: "a1", name: "Researcher" }, { id: "a2", name: "Mail sorter" }] } as unknown as AgentSnapshot;
const mem = (id: string, by: string | undefined, body = ""): MemoryRecord => ({ id, title: id, kind: "Notes", body, ...(by ? { by } : {}) });

describe("memory per agent", () => {
  it("groups memories by the agent that saved them, main agent first, leaves out your own", () => {
    const g = memoryGroups([mem("m1", "a2"), mem("m2", MAIN_AGENT_ID), mem("m3", undefined), mem("m4", "a1"), mem("m5", "a2"), mem("m6", "gone")], snap);
    expect(g.map((x) => [x.name, x.rows.map((r) => r.id)])).toEqual([
      ["Main agent", ["m2"]], ["Mail sorter", ["m1", "m5"]], ["Removed agent", ["m6"]], ["Researcher", ["m4"]],
    ]);
  });

  it("shows one agent, also when it remembers nothing yet", () => {
    expect(memoryGroups([mem("m1", "a2"), mem("m4", "a1")], snap, "a1").map((x) => x.rows.length)).toEqual([1]);
    expect(memoryGroups([], snap, "a2")).toEqual([{ agentID: "a2", name: "Mail sorter", rows: [] }]);
  });

  it("groups what a connected app saved under its name", () => {
    const g = memoryGroups([{ ...mem("m1", undefined), app: "Claude" }, mem("m2", undefined), mem("m3", "a1")], snap);
    expect(g.map((x) => [x.agentID, x.name, x.rows.map((r) => r.id)])).toEqual([["app:Claude", "Claude", ["m1"]], ["a1", "Researcher", ["m3"]]]);
  });

  it("reads the source page", () => {
    expect(sourceOf("x\n\nSource: [Call notes](based://page/p1)\n\nSaved by: [A](based://agent/a1)")).toEqual({ id: "p1", title: "Call notes" });
    expect(sourceOf("About: [X](based://page/p2)")).toBeUndefined();
  });
});

it("prefers recorded runs to current squad membership, with literal search and chat links", () => {
  const team = { ...snap, squads: [{ id: "q", data: { leaderID: "a1", memberIDs: [] } }], runs: [{ id: "r", data: { squadID: "other" } }] } as unknown as AgentSnapshot;
  const m = mem("Übung@📌", "a1", "Run: [Open run](based://run/r)");
  expect(matchesMemory(m, team, "übung@", "Notes", "run", "q")).toBe(false);
  expect(matchesMemory(m, team, "übung@", "Notes", "run", "other")).toBe(true);
  expect(matchesMemory(m, team, "", "", "page", "")).toBe(false);
  expect(origins("Chat: [Open chat](based://chat/a%20b)")[0]?.id).toBe("a b");
  expect(memoryGroups([m, { ...m, id: "pin", pinned: true }], team)[0]?.rows[0]?.id).toBe("pin");
});

it("the full Memory view includes manually saved decisions and older entries without inventing their origin", () => {
  const mine = { ...mem("mine", undefined), own: true };
  const shared = mem("old", undefined);
  const entries = [mine, shared, mem("agent", "a1")];
  const rows = memoryGroups(entries, snap, undefined, true);
  expect(rows.map(g => g.name)).toEqual(["Researcher", "Workspace", "You"]);
  expect(memoryGroups(entries, snap, "a1", true).map(g => g.rows.map(r => r.title))).toEqual([["agent"]]);
});
