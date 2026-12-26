// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Ein Projekt, beim Lesen zusammengeführt (22.12.2026): Agenten-Projekt und Tracker-Option gleichen Namens sind eine
// Sache, ohne dass etwas geschrieben wird (packages/brain/src/domain/projects.ts, `resolveProjectLinks`).
import { addRow, createTaskTracker, ensureWorkspaceTasks, MemoryPersistence, pv, setValue, valueCase, WorkspaceStore, type CreatedTaskTracker } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, createTask, domain, fromMs, getRecord, mirrorIssueTask, PROJECT_TYPE, type ProjectData } from "../src/index.js";

const { linkProjectOption, listProjects, projectOfOption, projectsWork, projectTasks, resolveProjectLinks } = domain;

function open() {
  let t = fromMs(Date.UTC(2026, 11, 22, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  return { store, agents: new AgentStore(store) };
}

function addOption(store: WorkspaceStore, c: { databaseID: string; properties: { project: string } }, name: string): string {
  const id = crypto.randomUUID();
  const db = store.databases.get(c.databaseID)!;
  store.transact("Option", (tx) => tx.put({ kind: "database", data: { ...db, properties: db.properties.map((p) => (p.id === c.properties.project ? { ...p, options: [...(p.options ?? []), { id, name, color: "default" }] } : p)) } }), { undoable: false });
  return id;
}

function renameOption(store: WorkspaceStore, c: CreatedTaskTracker, optionID: string, name: string) {
  const db = store.databases.get(c.databaseID)!;
  store.transact("Rename", (tx) => tx.put({ kind: "database", data: { ...db, properties: db.properties.map((p) => (p.id === c.properties.project ? { ...p, options: p.options!.map((o) => (o.id === optionID ? { ...o, name } : o)) } : p)) } }), { undoable: false });
}

function row(store: WorkspaceStore, c: CreatedTaskTracker, title: string, optionID: string, status?: string) {
  const r = addRow(store, c.databaseID)!;
  store.setText(r, title);
  setValue(store, r, c.properties.project, pv("select", optionID));
  if (status) {
    const o = store.databases.get(c.databaseID)!.properties.find((p) => p.id === c.properties.status)!.options!.find((x) => x.name === status)!.id;
    setValue(store, r, c.properties.status, pv("status", o));
  }
  return r;
}

describe("ein Projekt: beim Lesen zusammengeführt", () => {
  it("gleicher Name (normalisiert): Aufgaben, Zähler und Rückrichtung stimmen – und nichts wird geschrieben", () => {
    const s = open();
    const c = createTaskTracker(s.store, { parent: "w" });
    const launch = addOption(s.store, c, "  Launch  Plan");
    row(s.store, c, "Write copy", launch);
    row(s.store, c, "Ship", launch, "Completed");
    const p = s.agents.createProject("launch plan");
    const stamp = s.store.blocks.get(p.id)!.updatedAt;
    const rev = s.store.revision;

    expect(projectTasks(s.store, p.id)!.tasks.map((t) => t.title)).toEqual(["Write copy", "Ship"]);
    const views = listProjects(s.store);
    expect(views.find((v) => v.ref.kind === "agent")).toMatchObject({ counts: { tasks: 2, openTasks: 1 }, linked: [{ kind: "option", databaseID: c.databaseID, optionID: launch }] });
    expect(views.find((v) => v.ref.kind === "option")!.linked).toEqual([{ kind: "agent", id: p.id }]);
    expect(projectOfOption(s.store, { databaseID: c.databaseID, optionID: launch })).toEqual({ id: p.id, name: "launch plan" });
    expect(resolveProjectLinks(s.store).all()).toMatchObject([{ projectID: p.id, optionID: launch, via: "name" }]);
    expect(projectsWork(s.store)[p.id]).toMatchObject({ open: [{ title: "Write copy" }], doneIDs: [expect.any(String)] });

    // Lesen schreibt nichts: weder Revision noch Stempel noch das Feld im Record
    expect(s.store.revision).toBe(rev);
    expect(s.store.blocks.get(p.id)!.updatedAt).toBe(stamp);
    expect(getRecord<ProjectData>(s.store, PROJECT_TYPE, p.id)!.data.trackerOptions).toBeUndefined();
  });

  it("liest auch aus einem schreibgeschützten Workspace", () => {
    const s = open();
    const c = createTaskTracker(s.store, { parent: "w" });
    const launch = addOption(s.store, c, "Launch");
    row(s.store, c, "Write copy", launch);
    const p = s.agents.createProject("Launch");
    Object.defineProperty(s.store, "isReadOnly", { get: () => true });
    s.store.transact = (() => { throw new Error("read must not write"); }) as typeof s.store.transact;
    expect(projectTasks(s.store, p.id)!.open).toBe(1);
    expect(listProjects(s.store).find((v) => v.ref.kind === "agent")!.counts.tasks).toBe(1);
    expect(projectOfOption(s.store, { databaseID: c.databaseID, optionID: launch })?.id).toBe(p.id);
  });

  it("zwei gleichnamige Optionen werden nicht zusammengeführt; der Mensch wählt, danach gilt die Wahl", () => {
    const s = open();
    const c1 = createTaskTracker(s.store, { parent: "w" });
    const c2 = createTaskTracker(s.store, { parent: "w" });
    const a = addOption(s.store, c1, "Website");
    const b = addOption(s.store, c2, "website");
    row(s.store, c1, "In tracker one", a);
    row(s.store, c2, "In tracker two", b);
    const p = s.agents.createProject("Website");
    const t = projectTasks(s.store, p.id)!;
    expect(t.tasks).toEqual([]);
    expect(t.linked).toEqual([]);
    expect(t.candidates.map((x) => x.optionID).sort()).toEqual([a, b].sort());
    expect(projectOfOption(s.store, { databaseID: c1.databaseID, optionID: a })).toBeUndefined();
    expect(listProjects(s.store).find((v) => v.ref.kind === "agent")!.counts.tasks).toBe(0);

    linkProjectOption(s.store, p.id, { databaseID: c2.databaseID, optionID: b });
    const after = projectTasks(s.store, p.id)!;
    expect(after.tasks.map((x) => x.title)).toEqual(["In tracker two"]);
    // die andere ist jetzt die einzige freie Option dieses Namens und gehört damit eindeutig dazu
    expect(after.linked.map((x) => [x.optionID, x.via])).toEqual([[b, "explicit"]]);
    expect(after.candidates.map((x) => x.optionID)).toEqual([a]);
  });

  it("zwei gleichnamige Agenten-Projekte: keins bekommt die Option von selbst", () => {
    const s = open();
    const c = createTaskTracker(s.store, { parent: "w" });
    const ops = addOption(s.store, c, "Ops");
    row(s.store, c, "Rotate keys", ops);
    const p = s.agents.createProject("Ops");
    const q = s.agents.createProject("ops");
    for (const x of [p, q]) {
      expect(projectTasks(s.store, x.id)!.tasks).toEqual([]);
      expect(projectTasks(s.store, x.id)!.candidates.map((o) => o.optionID)).toEqual([ops]);
    }
    expect(projectOfOption(s.store, { databaseID: c.databaseID, optionID: ops })).toBeUndefined();
    expect(projectsWork(s.store)).toEqual({});
  });

  it("die ausdrückliche Verbindung gewinnt gegen den Namen und hält ein Umbenennen aus", () => {
    const s = open();
    const c = createTaskTracker(s.store, { parent: "w" });
    const launch = addOption(s.store, c, "Launch");
    row(s.store, c, "Write copy", launch);
    const named = s.agents.createProject("Launch");
    const owner = s.agents.createProject("Spring release");
    linkProjectOption(s.store, owner.id, { databaseID: c.databaseID, optionID: launch });
    // gleicher Name, aber die Option gehört ausdrücklich dem anderen Projekt
    expect(projectTasks(s.store, named.id)!.tasks).toEqual([]);
    expect(projectTasks(s.store, named.id)!.candidates).toEqual([]);
    expect(projectTasks(s.store, owner.id)!.tasks.map((x) => x.title)).toEqual(["Write copy"]);
    expect(projectOfOption(s.store, { databaseID: c.databaseID, optionID: launch })?.id).toBe(owner.id);

    renameOption(s.store, c, launch, "Something else entirely");
    expect(projectTasks(s.store, owner.id)!.tasks.map((x) => x.title)).toEqual(["Write copy"]);
    expect(projectTasks(s.store, owner.id)!.linked).toMatchObject([{ name: "Something else entirely", via: "explicit" }]);
    expect(projectOfOption(s.store, { databaseID: c.databaseID, optionID: launch })?.id).toBe(owner.id);
  });

  it("umbenannte Option ohne ausdrückliche Verbindung gehört nicht mehr dazu (nur der Name trug sie)", () => {
    const s = open();
    const c = createTaskTracker(s.store, { parent: "w" });
    const launch = addOption(s.store, c, "Launch");
    row(s.store, c, "Write copy", launch);
    const p = s.agents.createProject("Launch");
    expect(projectTasks(s.store, p.id)!.open).toBe(1);
    renameOption(s.store, c, launch, "Old launch");
    expect(projectTasks(s.store, p.id)!.tasks).toEqual([]);
  });

  it("Aufgabe für ein Projekt anlegen nimmt die gleichnamige Option und schreibt dabei die ausdrückliche Verbindung", () => {
    const s = open();
    const tracker = ensureWorkspaceTasks(s.store)!;
    const db = s.store.databases.get(tracker.databaseID)!;
    const prop = db.properties.find((x) => x.type === "select" && x.name === "Project")!;
    const launch = addOption(s.store, { databaseID: db.id, properties: { project: prop.id } }, "Launch");
    const p = s.agents.createProject("Launch");
    expect(getRecord<ProjectData>(s.store, PROJECT_TYPE, p.id)!.data.trackerOptions).toBeUndefined();
    const made = createTask(s.store, { title: "Write copy", projectID: p.id });
    if (!made.ok) throw new Error(made.message);
    expect(valueCase(s.store.blocks.get(made.rowID)!.values?.[prop.id])).toEqual(["select", launch]);
    expect(s.store.databases.get(db.id)!.properties.find((x) => x.id === prop.id)!.options!.filter((o) => o.name === "Launch")).toHaveLength(1);
    expect(getRecord<ProjectData>(s.store, PROJECT_TYPE, p.id)!.data.trackerOptions).toEqual([{ databaseID: db.id, optionID: launch }]);
    expect(projectTasks(s.store, p.id)!.linked).toMatchObject([{ optionID: launch, via: "explicit" }]);
  });
});

describe("Aufgabe aus GitHub", () => {
  it("behält ihr Projekt, wenn die App den Tracker im selben Moment anlegt", () => {
    const server = open(), app = open();
    const p = server.agents.createProject("site");
    mirrorIssueTask(server.store, { projectID: p.id, repo: "studio/site", number: 1, title: "Gallery does not load", state: "open" });
    ensureWorkspaceTasks(app.store);
    const [a, b] = [server.store.exportRecords(), app.store.exportRecords()];
    server.store.applyRemote(b);
    app.store.applyRemote(a);
    for (const s of [server.store, app.store]) expect(projectTasks(s, p.id)?.tasks.map((t) => t.title)).toEqual(["#1 Gallery does not load"]);
  });
});
