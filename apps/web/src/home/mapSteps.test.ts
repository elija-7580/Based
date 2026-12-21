// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { AgentSnapshot } from "@based/brain";
import { lineSteps, onAxis, projectMap, type MapStep } from "./mapSteps.js";

const sec = (ms: number) => ms / 1000 - 978_307_200;
const NOW = Date.UTC(2026, 11, 21, 12);
const run = (id: string, status: string, ago: number, more = {}) => ({ id, name: id, data: { kind: "subagent", status, agentID: "a", title: id, startedAt: sec(NOW - ago), ...more } });
const snap = (runs: unknown[], projects = [{ id: "p", name: "Launch", updatedAt: sec(NOW), data: { status: "active", goal: "Ship" } }]) =>
  ({ runs, projects, tasks: [], agents: [], main: {} }) as unknown as AgentSnapshot;

describe("projectMap", () => {
  it("zählt Schritte je Projekt, eine Entscheidung geht vor laufender Arbeit", () => {
    const [p] = projectMap(snap([run("a", "done", 9, { projectID: "p" }), run("b", "running", 5, { projectID: "p" }), run("c", "needsYou", 3, { projectID: "p" })]), NOW);
    expect(p).toMatchObject({ id: "p", status: "needs", done: 1, total: 3 });
  });
  it("Arbeit ohne Projekt bleibt sichtbar, Erledigtes von gestern nicht", () => {
    const map = projectMap(snap([run("old", "done", 2 * 86_400_000), run("open", "queued", 2 * 86_400_000)]), NOW);
    expect(map.map((p) => p.id)).toEqual(["p", ""]);
    expect(map[1]!.steps.map((s) => s.title)).toEqual(["open"]);
  });
  it("lässt die Läufe der groß gezeigten Anfrage weg und führt Chats nie als Schritt", () => {
    expect(projectMap(snap([run("x", "running", 1, { projectID: "p", taskID: "t" }), run("y", "running", 1, { projectID: "p", kind: "chat" })]), NOW, "t")[0]!.total).toBe(0);
  });
});

it("lineSteps: Offenes zuerst sichern, davor das zuletzt Fertige", () => {
  const s = (id: string, state: MapStep["state"], atMs: number) => ({ id, state, atMs, title: id, who: "" });
  const all = [s("d1", "done", 1), s("d2", "done", 2), s("q", "queued", 3), s("r", "running", 4)];
  expect(lineSteps(all, 3).map((x) => x.id)).toEqual(["d2", "r", "q"]);
  expect(lineSteps(all, 1).map((x) => x.id)).toEqual(["r"]);
});

it("onAxis: Wartendes steht hinter dem, worauf es wartet, und kennt dessen Zeile", () => {
  const H = 3_600_000, s = (id: string, state: MapStep["state"], startMs: number, more = {}): MapStep => ({ id, runID: id, state, startMs, atMs: startMs, title: id, who: "", ...more });
  const rows = onAxis([s("later", "queued", NOW, { after: ["next"] }), s("old", "done", NOW - 90 * H), s("next", "queued", NOW, { after: ["now"] }), s("now", "running", NOW - H)], NOW - 24 * H, NOW + 24 * H, NOW);
  expect(rows.map((r) => [r.step.id, r.after])).toEqual([["now", []], ["next", [0]], ["later", [1]]]);
  expect(rows[1]!.from).toBeGreaterThan(rows[0]!.from);
  expect(rows[2]!.from).toBeGreaterThan(rows[1]!.from);
});
