// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { AgentSnapshot } from "@based/brain";
import { inWindow, lineSteps, onAxis, projectMap, type MapStep } from "./mapSteps.js";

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
  const row = (id: string, more = {}) => ({ id, title: id, phase: "open", status: "Not started", assignees: ["Ada"], updatedAtMs: NOW - 60_000, runIDs: [], ...more });
  it("offene Aufgaben des Projekts sind Schritte, erledigte zählen im Fortschritt; das Projekt wird dadurch nicht „Queued“", () => {
    const work = { p: { open: [row("write", { dueMs: NOW + 86_400_000 }), row("ship", { status: "In progress" })], doneIDs: ["d1", "d2"] }, gone: { open: [row("x")], doneIDs: [] } };
    const [p, ...rest] = projectMap(snap([run("a", "done", 9, { projectID: "p" })]), NOW, undefined, work as never);
    expect(rest).toEqual([]);
    expect(p).toMatchObject({ status: "ready", done: 3, total: 5 });
    expect(p!.steps.filter((s) => s.rowID).map((s) => [s.id, s.state, s.label, s.people, !!s.span])).toEqual([
      ["row:write", "queued", "Not started", ["Ada"], true], ["row:ship", "queued", "In progress", ["Ada"], false],
    ]);
  });
  it("eine Aufgabe mit Lauf ist ein Schritt, nicht zwei: offen trägt sie den Stand des Laufs, erledigt bleibt der Lauf", () => {
    const work = { p: { open: [row("write")], doneIDs: ["shipped"] } };
    const runs = [
      run("r-old", "done", 9000, { projectID: "p", taskRowID: "write" }), run("r-now", "needsYou", 3000, { taskRowID: "write" }),
      run("r-shipped", "done", 5000, { projectID: "p", taskRowID: "shipped" }),
    ];
    const [p, ...rest] = projectMap(snap(runs), NOW, undefined, work as never);
    expect(rest).toEqual([]);
    expect(p!.steps.map((s) => [s.id, s.state, s.runID])).toEqual([["run:r-shipped", "done", "r-shipped"], ["row:write", "needs", "r-now"]]);
    expect(p).toMatchObject({ status: "needs", done: 1, total: 2 });
    expect(p!.steps[1]!.label).toBeUndefined();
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

it("onAxis: eine Aufgabe ohne Lauf steht nur mit Termin im Fenster auf der Achse, von Beginn bis Ende des Fälligkeitstags", () => {
  const D = 86_400_000, from = NOW - 2 * D, to = NOW + 6 * D;
  const t = (id: string, span?: { fromMs: number; toMs: number }): MapStep => ({ id, rowID: id, state: "queued", atMs: NOW, title: id, who: "", ...(span ? { span } : {}) });
  const rows = onAxis([t("none"), t("far", { fromMs: NOW + 20 * D, toMs: NOW + 21 * D }), t("past", { fromMs: NOW - 9 * D, toMs: NOW - 8 * D }), t("soon", { fromMs: NOW + 2 * D, toMs: NOW + 4 * D })], from, to, NOW);
  expect(rows.map((r) => r.step.id)).toEqual(["soon"]);
  expect([rows[0]!.from, rows[0]!.to]).toEqual([50, 75]);
});

it("E1-031, E1-022: der Zeitraum entscheidet zuerst: heute Fertiges fehlt in der Vorwoche, Überlappendes bleibt", () => {
  const D = 86_400_000, s = (state: MapStep["state"], startMs: number, atMs: number): MapStep => ({ id: "x", runID: "x", title: "x", who: "", state, startMs, atMs });
  const from = NOW - 9 * D, to = NOW - D;
  expect(inWindow(s("done", NOW - 60_000, NOW), from, to, NOW)).toBe(false);
  expect(inWindow(s("running", NOW - 60_000, NOW), from, to, NOW)).toBe(false);
  expect(inWindow(s("done", NOW - 2 * D, NOW), from, to, NOW)).toBe(true);
  expect(inWindow(s("queued", NOW - 5 * D, NOW), from, to, NOW)).toBe(false);
  const task = (id: string, day: number): MapStep => ({ id, rowID: id, state: "queued", atMs: NOW - 10 + day, title: id, who: "", span: { fromMs: NOW + day * D, toMs: NOW + (day + 1) * D } });
  const steps = [...[31, 32, 33, 34, 35, 36].map((d) => task("m" + d, d)), task("today", 0)];
  expect(lineSteps(steps.filter((x) => inWindow(x, NOW - 2 * D, NOW + 6 * D, NOW)), 6).map((x) => x.id)).toEqual(["today"]);
});
