// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Gemeinsame Projekt-Leseschnittstelle und additiver Migrationsvorschlag (docs/architecture/task-project-migration.md).
import { getProjectText } from "../src/tools/runs.js";
import { addRow, createTaskTracker, MemoryPersistence, pv, setValue, WorkspaceStore, type CreatedTaskTracker } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, domain, fromMs, getRecord, PROJECT_TYPE, type ProjectData } from "../src/index.js";

const { execute, linkProjectOption, listProjects, projectLink, projectList, projectProposeLinks, projectTasks, proposeProjectLinks, unlinkProjectOption } = domain;

function open(persistence = new MemoryPersistence()) {
  let t = fromMs(Date.UTC(2026, 11, 12, 8));
  const store = new WorkspaceStore({ node: "t", persistence, now: () => (t += 1) });
  return { store, agents: new AgentStore(store), persistence };
}

/** Option „Project“ im Tracker anlegen (wie das Auswahlfeld es tut) und eine Zeile damit. */
function addOption(store: WorkspaceStore, c: CreatedTaskTracker, name: string): string {
  const id = crypto.randomUUID();
  const db = store.databases.get(c.databaseID)!;
  store.transact("Option", (tx) => tx.put({ kind: "database", data: { ...db, properties: db.properties.map((p) => (p.id === c.properties.project ? { ...p, options: [...(p.options ?? []), { id, name, color: "default" }] } : p)) } }), { undoable: false });
  return id;
}

function row(store: WorkspaceStore, c: CreatedTaskTracker, title: string, optionID?: string, status?: string) {
  const r = addRow(store, c.databaseID)!;
  store.setText(r, title);
  if (optionID) setValue(store, r, c.properties.project, pv("select", optionID));
  if (status) {
    const o = store.databases.get(c.databaseID)!.properties.find((p) => p.id === c.properties.status)!.options!.find((x) => x.name === status)!.id;
    setValue(store, r, c.properties.status, pv("status", o));
  }
  return r;
}

describe("Projekte beider Arten nebeneinander", () => {
  it("zählt Zeilen je Option, Läufe/Requests je Agenten-Projekt; anderer Name: keine Vermischung", () => {
    const s = open();
    const c = createTaskTracker(s.store, { parent: "w" });
    const launch = addOption(s.store, c, "Launch");
    row(s.store, c, "Write copy", launch);
    row(s.store, c, "Ship", launch, "Completed");
    const p = s.agents.createProject("Launch plan");
    s.agents.assign({ agentID: "00000000-0000-4000-8000-0000000a6e17" }, "Research", { projectID: p.id });
    const all = listProjects(s.store);
    const opt = all.find((x) => x.ref.kind === "option")!;
    const ag = all.find((x) => x.ref.kind === "agent")!;
    expect(opt.counts).toMatchObject({ tasks: 2, openTasks: 1 });
    expect(ag.counts).toMatchObject({ tasks: 0, runs: 1 });
    expect(opt.linked).toEqual([]);
  });
});

describe("Migrationsvorschlag", () => {
  it("gleicher Name ist nur ein Vorschlag; mehrdeutige werden gekennzeichnet; nichts wird geschrieben", () => {
    const s = open();
    const c1 = createTaskTracker(s.store, { parent: "w" });
    const c2 = createTaskTracker(s.store, { parent: "w" });
    addOption(s.store, c1, "Launch");
    addOption(s.store, c1, "Website");
    addOption(s.store, c2, "Website");
    addOption(s.store, c1, "Hiring");
    addOption(s.store, c1, "Ops");
    s.agents.createProject("launch ");
    s.agents.createProject("Website");
    s.agents.createProject("Ops");
    s.agents.createProject("ops");
    const rev = s.store.revision;
    const props = proposeProjectLinks(s.store);
    const state = (name: string) => props.filter((x) => x.option.name === name).map((x) => x.state);
    expect(state("Launch")).toEqual(["suggested"]);
    expect(state("Website")).toEqual(["ambiguous", "ambiguous"]);
    expect(state("Ops")).toEqual(["ambiguous"]);
    expect(state("Hiring")).toEqual(["unmatched"]);
    expect(s.store.revision).toBe(rev);
  });

  it("ausdrücklich verbinden: additiv, idempotent, eine Option gehört höchstens einem Projekt; lösen geht", () => {
    const s = open();
    const c = createTaskTracker(s.store, { parent: "w" });
    const launch = addOption(s.store, c, "Launch");
    row(s.store, c, "Write copy", launch);
    const p = s.agents.createProject("Product launch");
    const q = s.agents.createProject("Other");
    const ctx: domain.CommandContext = { store: s.store, agents: s.agents, actor: { kind: "user" }, permissions: new Set(["tasks.read", "tasks.write"]) };
    expect(execute(projectLink, ctx, { projectID: p.id, databaseID: c.databaseID, optionID: launch })).toMatchObject({ ok: true, changed: true });
    expect(execute(projectLink, ctx, { projectID: p.id, databaseID: c.databaseID, optionID: launch })).toMatchObject({ ok: true, changed: false });
    expect(execute(projectLink, ctx, { projectID: q.id, databaseID: c.databaseID, optionID: launch })).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(execute(projectLink, ctx, { projectID: p.id, databaseID: c.databaseID, optionID: "nope" })).toMatchObject({ ok: false, error: { code: "not-found" } });
    const d = getRecord<ProjectData>(s.store, PROJECT_TYPE, p.id)!.data;
    expect(d).toMatchObject({ v: 1, status: "active", trackerOptions: [{ databaseID: c.databaseID, optionID: launch }] });
    const view = listProjects(s.store).find((x) => x.ref.kind === "agent" && x.ref.id === p.id)!;
    expect(view.counts.tasks).toBe(1);
    expect(listProjects(s.store).find((x) => x.ref.kind === "option")!.linked).toEqual([{ kind: "agent", id: p.id }]);
    expect(proposeProjectLinks(s.store)[0]!.state).toBe("linked");
    expect(unlinkProjectOption(s.store, p.id, { databaseID: c.databaseID, optionID: launch })).toBe(true);
    expect(getRecord<ProjectData>(s.store, PROJECT_TYPE, p.id)!.data.trackerOptions).toBeUndefined();
  });

  it("kaputte oder verwaiste Einträge in trackerOptions stören nicht; schreibgeschützt geht Lesen, Verbinden nicht", () => {
    const s = open();
    const c = createTaskTracker(s.store, { parent: "w" });
    const launch = addOption(s.store, c, "Launch");
    const p = s.agents.createProject("Launch");
    s.store.transact("Old", (tx) => tx.update(p.id, (b) => { (b.props as Record<string, Record<string, unknown>>).project!.trackerOptions = [{ databaseID: "gone", optionID: "x" }, "junk", null] as never; }), { undoable: false });
    // die kaputten Einträge zählen nicht; die gleichnamige Option gehört über den Namen dazu (22.12.2026)
    expect(listProjects(s.store).find((x) => x.ref.kind === "agent")!.linked).toEqual([{ kind: "option", databaseID: c.databaseID, optionID: launch }]);
    Object.defineProperty(s.store, "isReadOnly", { get: () => true });
    const ctx: domain.CommandContext = { store: s.store, agents: s.agents, actor: { kind: "user" }, permissions: new Set(["tasks.read", "tasks.write"]) };
    expect(execute(projectList, ctx, {})).toMatchObject({ ok: true });
    expect(execute(projectProposeLinks, ctx, {})).toMatchObject({ ok: true });
    expect(execute(projectLink, ctx, { projectID: p.id, databaseID: c.databaseID, optionID: launch })).toMatchObject({ ok: false, error: { code: "read-only" } });
    expect(() => linkProjectOption(s.store, p.id, { databaseID: c.databaseID, optionID: launch })).toThrow(/read-only/);
  });
});

describe("Aufgaben eines Agenten-Projekts (Projektseite)", () => {
  it("gleicher Name genügt (kein „Connect“); Offenes nach Fälligkeit zuerst, Abgeschlossenes danach", () => {
    const s = open();
    const c = createTaskTracker(s.store, { parent: "w" });
    const launch = addOption(s.store, c, "Launch");
    const other = addOption(s.store, c, "Website");
    const late = row(s.store, c, "Pricing page", launch);
    const soon = row(s.store, c, "Write copy", launch);
    row(s.store, c, "Ship", launch, "Completed");
    row(s.store, c, "No date yet", launch);
    row(s.store, c, "Unrelated", other);
    const day = (d: number) => pv("date", { start: fromMs(Date.UTC(2027, 0, d)), includeTime: false });
    setValue(s.store, late, c.properties.due, day(20));
    setValue(s.store, soon, c.properties.due, day(5));
    const p = s.agents.createProject("Launch");
    const before = projectTasks(s.store, p.id)!;
    expect(before.tasks.map((x) => x.title)).toEqual(["Write copy", "Pricing page", "No date yet", "Ship"]);
    expect(before.linked).toMatchObject([{ databaseID: c.databaseID, optionID: launch, name: "Launch", via: "name" }]);
    expect(before.candidates).toEqual([]);
    expect(projectTasks(s.store, "gone")).toBeUndefined();
    // 24.12.2026: dasselbe sieht der Agent in get_project – „what is done?“ braucht keine Suche durch Datenbanken.
    const text = getProjectText(s.store, p.id);
    expect(text).toContain("Tasks: 1 of 4 done, 3 open.");
    expect(text).toContain(`(database id: ${c.databaseID}), project option “Launch”`);
    expect(text).toMatch(/- \[x\] Ship \(/);
    expect(text).toMatch(/- \[ \] Write copy \(.*due 2027-01-05/);
    expect(text).not.toContain("Unrelated");

    linkProjectOption(s.store, p.id, { databaseID: c.databaseID, optionID: launch });
    const t = projectTasks(s.store, p.id)!;
    expect(t.linked).toMatchObject([{ databaseID: c.databaseID, optionID: launch, name: "Launch", via: "explicit" }]);
    expect(t.tasks.map((x) => x.title)).toEqual(["Write copy", "Pricing page", "No date yet", "Ship"]);
    expect(t.tasks.map((x) => x.phase)).toEqual(["open", "open", "open", "done"]);
    expect(t.tasks[0]).toMatchObject({ status: "Not started", dueMs: Date.UTC(2027, 0, 5), dueDay: "2027-01-05" });
    expect([t.open, t.done]).toEqual([3, 1]);
  });
});
