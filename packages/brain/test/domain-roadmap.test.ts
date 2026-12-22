// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Roadmap mit Meilensteinen (22.12.2026, packages/brain/src/domain/roadmap.ts; docs/data-format.md „Meilensteine am Projekt“).
import { addRow, createTaskTracker, MemoryPersistence, pv, setValue, WorkspaceStore, type CreatedTaskTracker } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, domain, fromMs, getRecord, PROJECT_TYPE, type ProjectData } from "../src/index.js";

const { addMilestone, execute, milestonesOf, projectMilestoneAdd, projectMilestoneRemove, projectMilestoneUpdate, projectRoadmap, projectRoadmapRead, removeMilestone, updateMilestone } = domain;

const NOW = Date.UTC(2027, 0, 15, 12);

function open() {
  let t = fromMs(Date.UTC(2026, 11, 22, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  const agents = new AgentStore(store);
  const c = createTaskTracker(store, { parent: "w" });
  const optionID = crypto.randomUUID();
  const db = store.databases.get(c.databaseID)!;
  store.transact("Option", (tx) => tx.put({ kind: "database", data: { ...db, properties: db.properties.map((p) => (p.id === c.properties.project ? { ...p, options: [{ id: optionID, name: "Launch", color: "default" }] } : p)) } }), { undoable: false });
  const p = agents.createProject("Launch");
  return { store, agents, c, optionID, p };
}

/** Aufgabe im Projekt; `day` als gespeicherter Kalendertag, `status` als Name der Option. */
function task(s: { store: WorkspaceStore; c: CreatedTaskTracker; optionID: string }, title: string, day?: string, status?: string) {
  const r = addRow(s.store, s.c.databaseID)!;
  s.store.setText(r, title);
  setValue(s.store, r, s.c.properties.project, pv("select", s.optionID));
  if (day) setValue(s.store, r, s.c.properties.due, pv("date", { start: fromMs(Date.parse(day + "T00:00:00Z")), includeTime: false, day }));
  if (status) {
    const o = s.store.databases.get(s.c.databaseID)!.properties.find((p) => p.id === s.c.properties.status)!.options!.find((x) => x.name === status)!.id;
    setValue(s.store, r, s.c.properties.status, pv("status", o));
  }
  return r;
}

const data = (s: { store: WorkspaceStore; p: { id: string } }) => getRecord<ProjectData>(s.store, PROJECT_TYPE, s.p.id)!.data;

describe("Meilensteine am Projekt-Record", () => {
  it("ohne Feld: leer; das Lesen legt nichts an", () => {
    const s = open();
    const rev = s.store.revision;
    expect(milestonesOf(data(s))).toEqual([]);
    expect(projectRoadmap(s.store, s.p.id, NOW)).toMatchObject({ today: "2027-01-15", milestones: [], later: { total: 0 }, undated: { total: 0 } });
    expect(projectRoadmap(s.store, "gone", NOW)).toBeUndefined();
    expect(s.store.revision).toBe(rev);
    expect("milestones" in data(s)).toBe(false);
  });

  it("anlegen, umbenennen, verschieben, erledigen, entfernen – jeder Schritt lässt sich zurücknehmen", () => {
    const s = open();
    const beta = addMilestone(s.store, s.p.id, { name: "  Beta   out ", day: "2027-02-01" });
    const alpha = addMilestone(s.store, s.p.id, { name: "Alpha", day: "2027-01-10" });
    expect(beta.name).toBe("Beta out");
    expect(milestonesOf(data(s)).map((m) => m.name)).toEqual(["Alpha", "Beta out"]);
    // gespeichert wird der Kalendertag, keine Zeit
    expect(data(s).milestones).toEqual([{ id: beta.id, name: "Beta out", day: "2027-02-01" }, { id: alpha.id, name: "Alpha", day: "2027-01-10" }]);

    expect(updateMilestone(s.store, s.p.id, alpha.id, { name: "Alpha build" }, NOW)).toBe(true);
    expect(updateMilestone(s.store, s.p.id, alpha.id, { name: "Alpha build" }, NOW)).toBe(false);
    expect(updateMilestone(s.store, s.p.id, alpha.id, { day: "2027-03-01" }, NOW)).toBe(true);
    expect(milestonesOf(data(s)).map((m) => m.name)).toEqual(["Beta out", "Alpha build"]);
    expect(updateMilestone(s.store, s.p.id, alpha.id, { done: true }, NOW)).toBe(true);
    expect(milestonesOf(data(s)).find((m) => m.id === alpha.id)!.doneAt).toBe(NOW);
    // noch einmal „done“ ändert den Zeitpunkt nicht
    expect(updateMilestone(s.store, s.p.id, alpha.id, { done: true }, NOW + 5)).toBe(false);
    s.store.undo();
    expect(milestonesOf(data(s)).find((m) => m.id === alpha.id)!.doneAt).toBeUndefined();
    s.store.redo();
    expect(updateMilestone(s.store, s.p.id, alpha.id, { done: false }, NOW)).toBe(true);
    expect("doneAt" in milestonesOf(data(s)).find((m) => m.id === alpha.id)!).toBe(false);

    expect(removeMilestone(s.store, s.p.id, alpha.id)).toBe(true);
    expect(removeMilestone(s.store, s.p.id, alpha.id)).toBe(false);
    expect(removeMilestone(s.store, s.p.id, beta.id)).toBe(true);
    expect("milestones" in data(s)).toBe(false);
    s.store.undo();
    expect(milestonesOf(data(s)).map((m) => m.name)).toEqual(["Beta out"]);
  });

  it("weist Ungültiges ab und schreibt dann nichts", () => {
    const s = open();
    const rev = s.store.revision;
    expect(() => addMilestone(s.store, s.p.id, { name: "  ", day: "2027-01-10" })).toThrow(/name/);
    expect(() => addMilestone(s.store, s.p.id, { name: "X", day: "2027-02-30" })).toThrow(/date/);
    expect(() => addMilestone(s.store, s.p.id, { name: "X", day: "10.01.2027" })).toThrow(/date/);
    expect(() => addMilestone(s.store, "gone", { name: "X", day: "2027-01-10" })).toThrow(/no longer exists/);
    expect(() => updateMilestone(s.store, s.p.id, "gone", { name: "Y" }, NOW)).toThrow(/no longer exists/);
    expect(s.store.revision).toBe(rev);
    const m = addMilestone(s.store, s.p.id, { name: "X", day: "2027-01-10", id: "fixed" });
    expect(addMilestone(s.store, s.p.id, { name: "Other", day: "2027-05-05", id: "fixed" })).toEqual(m);
    expect(milestonesOf(data(s))).toHaveLength(1);
  });

  it("ältere und neuere Stände: unbekannte Felder und Einträge bleiben beim Ändern stehen, kaputte stören das Lesen nicht", () => {
    const s = open();
    s.store.transact("Other app", (tx) => tx.update(s.p.id, (b) => {
      (b.props as Record<string, Record<string, unknown>>).project!.milestones = [
        { id: "a", name: "Alpha", day: "2027-01-10", color: "blue" }, "junk", null, { id: "b", name: "No day" }, { id: "c", name: "Bad day", day: "soon" }, { id: "a", name: "Twice", day: "2027-01-11" },
      ];
      (b.props as Record<string, Record<string, unknown>>).project!.fromTheFuture = { keep: true };
    }), { undoable: false });
    expect(milestonesOf(data(s))).toEqual([{ id: "a", name: "Alpha", day: "2027-01-10" }]);
    updateMilestone(s.store, s.p.id, "a", { name: "Alpha 2" }, NOW);
    addMilestone(s.store, s.p.id, { name: "Beta", day: "2027-02-01", id: "z" });
    expect(data(s).milestones).toEqual([
      { id: "a", name: "Alpha 2", day: "2027-01-10", color: "blue" }, "junk", null, { id: "b", name: "No day" }, { id: "c", name: "Bad day", day: "soon" }, { id: "a", name: "Twice", day: "2027-01-11" },
      { id: "z", name: "Beta", day: "2027-02-01" },
    ]);
    expect(data(s).fromTheFuture).toEqual({ keep: true });
    // ein Projekt-Record von vor dieser Änderung (ohne Feld) bleibt beim Bearbeiten des Projekts ohne Feld
    const old = s.agents.createProject("Old");
    s.agents.updateProject(old.id, { goal: "x" });
    expect("milestones" in getRecord<ProjectData>(s.store, PROJECT_TYPE, old.id)!.data).toBe(false);
  });
});

describe("Roadmap: Aufgaben je Meilenstein", () => {
  it("Tagesgrenzen: am Tag des Meilensteins gehört dazu, am Tag danach zum nächsten; danach „later“, ohne Datum „undated“", () => {
    const s = open();
    const m1 = addMilestone(s.store, s.p.id, { name: "Alpha", day: "2027-01-10" });
    const m2 = addMilestone(s.store, s.p.id, { name: "Beta", day: "2027-01-20" });
    task(s, "Long before", "2026-12-01");
    task(s, "On alpha day", "2027-01-10");
    task(s, "Day after alpha", "2027-01-11", "In progress");
    task(s, "On beta day", "2027-01-20", "Completed");
    task(s, "Day after beta", "2027-01-21");
    task(s, "Whenever");
    const before = s.store.revision;
    const r = projectRoadmap(s.store, s.p.id, NOW)!;
    expect(s.store.revision).toBe(before);
    expect(r.milestones.map((m) => [m.id, m.tasks.map((t) => t.title), `${m.done}/${m.total}`, m.state])).toEqual([
      [m1.id, ["Long before", "On alpha day"], "0/2", "late"],
      [m2.id, ["Day after alpha", "On beta day"], "1/2", "onTrack"],
    ]);
    expect(r.later.tasks.map((t) => t.title)).toEqual(["Day after beta"]);
    expect(r.undated.tasks.map((t) => t.title)).toEqual(["Whenever"]);
  });

  it("Stand: heute fällig ist nicht zu spät, gestern mit Offenem schon; ohne Offenes im Plan; „done“ gewinnt", () => {
    const s = open();
    const today = addMilestone(s.store, s.p.id, { name: "Today", day: "2027-01-15" });
    const yesterday = addMilestone(s.store, s.p.id, { name: "Yesterday", day: "2027-01-14" });
    const empty = addMilestone(s.store, s.p.id, { name: "Past, nothing open", day: "2027-01-05" });
    task(s, "Closed early", "2027-01-03", "Completed");
    task(s, "Open yesterday", "2027-01-14");
    task(s, "Open today", "2027-01-15");
    const state = (now: number) => Object.fromEntries(projectRoadmap(s.store, s.p.id, now)!.milestones.map((m) => [m.name, m.state]));
    expect(state(NOW)).toEqual({ "Past, nothing open": "onTrack", Yesterday: "late", Today: "onTrack" });
    // eine Sekunde vor Mitternacht noch im Plan, mit dem neuen Tag zu spät
    expect(state(Date.UTC(2027, 0, 15, 23, 59, 59))[today.name]).toBe("onTrack");
    expect(state(Date.UTC(2027, 0, 16, 0, 0, 0))[today.name]).toBe("late");
    updateMilestone(s.store, s.p.id, yesterday.id, { done: true }, NOW);
    expect(state(NOW).Yesterday).toBe("done");
    expect(empty.day).toBe("2027-01-05");
  });

  it("nimmt den gespeicherten Kalendertag der Aufgabe, nicht den Zeitpunkt (Wert aus einer anderen Zeitzone)", () => {
    const s = open();
    const m = addMilestone(s.store, s.p.id, { name: "Alpha", day: "2027-01-10" });
    // „10. Januar“ in Wien geschrieben: Mitternacht dort ist 23:00 UTC am 9.
    const r = addRow(s.store, s.c.databaseID)!;
    s.store.setText(r, "From Vienna");
    setValue(s.store, r, s.c.properties.project, pv("select", s.optionID));
    setValue(s.store, r, s.c.properties.due, pv("date", { start: fromMs(Date.UTC(2027, 0, 10, 23)), includeTime: false, day: "2027-01-11" }));
    const road = projectRoadmap(s.store, s.p.id, NOW)!;
    expect(road.milestones.find((x) => x.id === m.id)!.tasks).toEqual([]);
    expect(road.later.tasks.map((t) => [t.title, t.dueDay])).toEqual([["From Vienna", "2027-01-11"]]);
  });

  it("zwei Meilensteine am selben Tag: die Aufgaben stehen beim ersten; ein Zeitraum zählt mit seinem Ende", () => {
    const s = open();
    addMilestone(s.store, s.p.id, { name: "B", day: "2027-01-10" });
    addMilestone(s.store, s.p.id, { name: "A", day: "2027-01-10" });
    addMilestone(s.store, s.p.id, { name: "C", day: "2027-01-31" });
    task(s, "Same day", "2027-01-10");
    const r = addRow(s.store, s.c.databaseID)!;
    s.store.setText(r, "Range");
    setValue(s.store, r, s.c.properties.project, pv("select", s.optionID));
    setValue(s.store, r, s.c.properties.due, pv("date", { start: fromMs(Date.UTC(2027, 0, 5)), end: fromMs(Date.UTC(2027, 0, 25)), includeTime: false, day: "2027-01-05", endDay: "2027-01-25" }));
    const road = projectRoadmap(s.store, s.p.id, NOW)!;
    expect(road.milestones.map((m) => [m.name, m.tasks.map((t) => t.title)])).toEqual([["A", ["Same day"]], ["B", []], ["C", ["Range"]]]);
  });
});

describe("Befehle", () => {
  it("project.roadmap und project.milestone.*: Rechte, Eingaben, idempotent", () => {
    const s = open();
    const ctx: domain.CommandContext = { store: s.store, agents: s.agents, actor: { kind: "user" }, permissions: new Set(["tasks.read", "tasks.write"]) };
    const read: domain.CommandContext = { ...ctx, permissions: new Set(["tasks.read"]) };
    expect(execute(projectMilestoneAdd, read, { projectID: s.p.id, name: "Alpha", day: "2027-01-10" })).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(execute(projectMilestoneAdd, ctx, { projectID: s.p.id, name: "Alpha", day: "10 Jan" })).toMatchObject({ ok: false, error: { code: "invalid-input" } });
    expect(execute(projectMilestoneAdd, ctx, { projectID: "gone", name: "Alpha", day: "2027-01-10" })).toMatchObject({ ok: false, error: { code: "not-found" } });
    const made = execute(projectMilestoneAdd, ctx, { projectID: s.p.id, name: "Alpha", day: "2027-01-10", id: "m1" });
    expect(made).toMatchObject({ ok: true, changed: true, value: { id: "m1", name: "Alpha", day: "2027-01-10" } });
    expect(execute(projectMilestoneAdd, ctx, { projectID: s.p.id, name: "Alpha", day: "2027-01-10", id: "m1" })).toMatchObject({ ok: true, changed: false });
    expect(execute(projectMilestoneUpdate, ctx, { projectID: s.p.id, milestoneID: "m1", done: true })).toMatchObject({ ok: true, changed: true });
    expect(execute(projectMilestoneUpdate, ctx, { projectID: s.p.id, milestoneID: "m1", done: true })).toMatchObject({ ok: true, changed: false });
    expect(execute(projectRoadmapRead, read, { projectID: s.p.id })).toMatchObject({ ok: true, changed: false, value: { milestones: [{ id: "m1", state: "done" }] } });
    expect(execute(projectMilestoneRemove, ctx, { projectID: s.p.id, milestoneID: "m1" })).toMatchObject({ ok: true, changed: true });
    expect(execute(projectMilestoneRemove, ctx, { projectID: s.p.id, milestoneID: "m1" })).toMatchObject({ ok: true, changed: false });
    expect(execute(projectRoadmapRead, read, { projectID: "gone" })).toMatchObject({ ok: false, error: { code: "not-found" } });
  });
});
