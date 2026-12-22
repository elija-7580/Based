// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Gemeinsame Befehle task.* (docs/architecture/domain-commands.md): Berechtigung, Eingabe, Schreibschutz,
// Mehrfachausführung, Wiederverwendung der bestehenden Logik, Neustart.
import { addRow, agentPerson, createTaskTracker, MemoryPersistence, squadPerson, valueCase, WorkspaceStore, type CreatedTaskTracker } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, domain, fromMs, MAIN_AGENT_ID, TaskRowAgents, saveWorkflow, taskComments } from "../src/index.js";

const { DOMAIN_COMMANDS, describeCommand, execute, runCommand, taskAddComment, taskAssign, taskChangeStatus, taskComplete, taskGet, taskList, taskReopen } = domain;
type Permission = domain.Permission;

const ALL: ReadonlySet<Permission> = new Set(["tasks.read", "tasks.write", "agents.assign"]);

function open(persistence = new MemoryPersistence()) {
  let t = fromMs(Date.UTC(2026, 11, 12, 8));
  const store = new WorkspaceStore({ node: "t", persistence, now: () => (t += 1) });
  const agents = new AgentStore(store);
  return { store, agents, persistence };
}

function setup() {
  const s = open();
  const tracker = createTaskTracker(s.store, { parent: "w" });
  const ctx = (permissions: ReadonlySet<Permission> = ALL, actor: domain.Actor = { kind: "user" }): domain.CommandContext => ({ store: s.store, agents: s.agents, actor, permissions });
  const row = (title = "Write release notes") => {
    const id = addRow(s.store, tracker.databaseID)!;
    s.store.setText(id, title);
    return id;
  };
  return { ...s, tracker, ctx, row };
}

const statusName = (store: WorkspaceStore, c: CreatedTaskTracker, row: string) => {
  const id = valueCase(store.blocks.get(row)!.values?.[c.properties.status])?.[1];
  return store.databases.get(c.databaseID)!.properties.find((p) => p.id === c.properties.status)!.options!.find((o) => o.id === id)?.name;
};

const readOnly = (store: WorkspaceStore) => Object.defineProperty(store, "isReadOnly", { get: () => true });

describe("Befehle beschreiben sich selbst", () => {
  it("jeder Befehl hat Name, Berechtigung, Außenwirkung, Wiederholungsregel und ein JSON-Schema", () => {
    const names = [...DOMAIN_COMMANDS.keys()].sort();
    expect(names).toEqual(["project.link", "project.list", "project.milestone.add", "project.milestone.remove", "project.milestone.update", "project.proposeLinks", "project.roadmap", "project.unlink", "task.addComment", "task.assign", "task.changeStatus", "task.complete", "task.get", "task.list", "task.reopen"]);
    for (const c of DOMAIN_COMMANDS.values()) {
      const info = describeCommand(c);
      expect(info.inputSchema).toMatchObject({ type: "object" });
      expect(["none", "workspace", "agentRun", "external"]).toContain(info.effect);
    }
    expect(describeCommand(taskAssign)).toMatchObject({ permission: "agents.assign", effect: "agentRun", repeat: "deduplicated" });
    expect(describeCommand(taskGet)).toMatchObject({ permission: "tasks.read", effect: "none", repeat: "safe" });
  });

  it("unbekannter Befehl, fehlende Berechtigung und ungültige Eingabe ändern nichts", () => {
    const s = setup();
    const row = s.row();
    const before = s.store.revision;
    expect(runCommand(s.ctx(), "task.delete", {})).toMatchObject({ ok: false, error: { code: "not-found" } });
    expect(execute(taskComplete, s.ctx(new Set(["tasks.read"])), { taskID: row })).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(execute(taskComplete, s.ctx(), { taskID: "" })).toMatchObject({ ok: false, error: { code: "invalid-input", field: "taskID" } });
    expect(execute(taskComplete, s.ctx(), { taskID: row, extra: 1 })).toMatchObject({ ok: false, error: { code: "invalid-input" } });
    expect(execute(taskChangeStatus, s.ctx(), { taskID: row })).toMatchObject({ ok: false, error: { code: "invalid-input", field: "statusID" } });
    expect(s.store.revision).toBe(before);
  });
});

describe("Status", () => {
  it("complete, reopen und changeStatus sind idempotent", () => {
    const s = setup();
    const row = s.row();
    const a = execute(taskComplete, s.ctx(), { taskID: row });
    expect(a).toMatchObject({ ok: true, changed: true, value: { phase: "done", status: { name: "Completed" } } });
    const rev = s.store.revision;
    expect(execute(taskComplete, s.ctx(), { taskID: row })).toMatchObject({ ok: true, changed: false });
    expect(s.store.revision).toBe(rev);
    expect(execute(taskReopen, s.ctx(), { taskID: row })).toMatchObject({ ok: true, changed: true, value: { phase: "open", status: { name: "Not started" } } });
    expect(execute(taskReopen, s.ctx(), { taskID: row })).toMatchObject({ ok: true, changed: false });
    expect(execute(taskChangeStatus, s.ctx(), { taskID: row, statusName: "in review" })).toMatchObject({ ok: true, changed: true, value: { phase: "review" } });
    expect(execute(taskChangeStatus, s.ctx(), { taskID: row, statusName: "In review" })).toMatchObject({ ok: true, changed: false });
    expect(execute(taskChangeStatus, s.ctx(), { taskID: row, statusName: "Blocked" })).toMatchObject({ ok: false, error: { code: "unknown-status", field: "statusName" } });
  });

  it("eine abgebrochene Aufgabe gilt als geschlossen: complete ändert sie nicht, reopen öffnet sie", () => {
    const s = setup();
    const row = s.row();
    execute(taskChangeStatus, s.ctx(), { taskID: row, statusName: "Canceled" });
    expect(execute(taskComplete, s.ctx(), { taskID: row })).toMatchObject({ ok: true, changed: false, value: { phase: "cancelled" } });
    expect(statusName(s.store, s.tracker, row)).toBe("Canceled");
    expect(execute(taskReopen, s.ctx(), { taskID: row })).toMatchObject({ ok: true, value: { phase: "open" } });
  });

  it("Zeilen anderer Datenbanken, Vorlagen und gelöschte Zeilen sind keine Aufgaben", () => {
    const s = setup();
    const row = s.row();
    s.store.transact("Trash", (tx) => tx.update(row, (b) => { b.trashedAt = s.store.now(); }));
    expect(execute(taskComplete, s.ctx(), { taskID: row })).toMatchObject({ ok: false, error: { code: "not-a-task" } });
    expect(execute(taskGet, s.ctx(), { taskID: row })).toMatchObject({ ok: false, error: { code: "not-found" } });
  });

  it("schreibgeschützter Workspace: Lesen geht, Schreiben antwortet read-only ohne Änderung", () => {
    const s = setup();
    const row = s.row();
    readOnly(s.store);
    const rev = s.store.revision;
    expect(execute(taskGet, s.ctx(), { taskID: row })).toMatchObject({ ok: true });
    for (const [c, input] of [[taskComplete, { taskID: row }], [taskReopen, { taskID: row }], [taskAssign, { taskID: row, assignee: agentPerson(MAIN_AGENT_ID) }], [taskAddComment, { taskID: row, body: "Hi" }]] as const)
      expect(execute(c as domain.AnyCommand, s.ctx(), input)).toMatchObject({ ok: false, error: { code: "read-only" } });
    expect(s.store.revision).toBe(rev);
  });

  it("ein Status-Wechsel über den Befehl löst wie in der Tabelle den Workflow-Schritt aus", async () => {
    const s = setup();
    const reviewer = s.agents.createAgent({ name: "Reviewer" });
    const inReview = s.store.databases.get(s.tracker.databaseID)!.properties.find((p) => p.id === s.tracker.properties.status)!.options!.find((o) => o.name === "In review")!.id;
    saveWorkflow(s.store, s.tracker.databaseID, [{ statusID: inReview, handler: agentPerson(reviewer.id) }]);
    const link = new TaskRowAgents(s.store, s.agents, { remoteDelayMs: () => 0 });
    s.store.observe((c) => link.noteChange(c));
    const row = s.row();
    await new Promise((r) => setTimeout(r, 0));
    execute(taskChangeStatus, s.ctx(), { taskID: row, statusID: inReview });
    await new Promise((r) => setTimeout(r, 0));
    const runs = s.agents.runs().filter((r) => r.data.taskRowID === row);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.data.agentID).toBe(reviewer.id);
  });
});

describe("task.assign verwendet assignTask", () => {
  it("einmal je Aufgabe und Zuständigem, auch nach Neustart; die Zeile bleibt unverändert", () => {
    const persistence = new MemoryPersistence();
    let s = open(persistence);
    const tracker = createTaskTracker(s.store, { parent: "w" });
    const a = s.agents.createAgent({ name: "Researcher" });
    const row = addRow(s.store, tracker.databaseID)!;
    s.store.setText(row, "Compare calendar APIs");
    const ctx = (): domain.CommandContext => ({ store: s.store, agents: s.agents, actor: { kind: "mcp", id: "claude" }, permissions: ALL });
    const before = JSON.stringify(s.store.blocks.get(row));
    const first = execute(taskAssign, ctx(), { taskID: row, assignee: agentPerson(a.id), note: "Focus on CalDAV." });
    expect(first).toMatchObject({ ok: true, changed: true, value: { duplicate: false } });
    if (!first.ok) return;
    expect(JSON.stringify(s.store.blocks.get(row))).toBe(before);
    expect(s.agents.run(first.value.runID)!.data.instructions).toContain("Focus on CalDAV.");
    expect(first.value.task.executions).toHaveLength(1);
    s = open(persistence);
    const again = execute(taskAssign, ctx(), { taskID: row, assignee: agentPerson(a.id) });
    expect(again).toMatchObject({ ok: true, changed: false, value: { duplicate: true, runID: first.value.runID } });
    expect(s.agents.runs().filter((r) => r.data.taskRowID === row)).toHaveLength(1);
  });

  it("Gründe bleiben die von assignTask, mit Feld", () => {
    const s = setup();
    const row = s.row();
    expect(execute(taskAssign, s.ctx(), { taskID: row, assignee: "me" })).toMatchObject({ ok: false, error: { code: "invalid-assignee", field: "assignee" } });
    expect(execute(taskAssign, s.ctx(), { taskID: row, assignee: squadPerson("00000000-0000-4000-8000-000000000999") })).toMatchObject({ ok: false, error: { code: "unknown-squad" } });
    expect(execute(taskAssign, s.ctx(), { taskID: s.row(""), assignee: agentPerson(MAIN_AGENT_ID) })).toMatchObject({ ok: false, error: { code: "untitled" } });
    execute(taskComplete, s.ctx(), { taskID: row });
    expect(execute(taskAssign, s.ctx(), { taskID: row, assignee: agentPerson(MAIN_AGENT_ID) })).toMatchObject({ ok: false, error: { code: "task-closed" } });
    expect(execute(taskAssign, s.ctx(new Set(["tasks.read", "tasks.write"])), { taskID: row, assignee: agentPerson(MAIN_AGENT_ID) })).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
});

describe("task.addComment verwendet addTaskComment", () => {
  it("mit commentID wiederholbar; ohne agents.assign starten Erwähnungen keine Läufe", () => {
    const s = setup();
    s.agents.createAgent({ name: "Researcher" });
    const row = s.row();
    const id = "0b8f8c3e-1d2a-4c55-9a77-2f1e0c9d4a11";
    const r1 = execute(taskAddComment, s.ctx(new Set(["tasks.write"]), { kind: "agent", id: "a1" }), { taskID: row, body: "@Researcher please check", commentID: id });
    expect(r1).toMatchObject({ ok: true, changed: true, value: { commentID: id, runIDs: [], mentionsSkipped: true } });
    const r2 = execute(taskAddComment, s.ctx(new Set(["tasks.write"]), { kind: "agent", id: "a1" }), { taskID: row, body: "@Researcher please check", commentID: id });
    expect(r2).toMatchObject({ ok: true, changed: false, value: { commentID: id } });
    expect(taskComments(s.store, row)).toHaveLength(1);
    expect(taskComments(s.store, row)[0]!.data.author).toBe("agent:a1");
    expect(s.agents.runs()).toHaveLength(0);
    const r3 = execute(taskAddComment, s.ctx(), { taskID: row, body: "@Researcher go" });
    expect(r3).toMatchObject({ ok: true, value: { mentionsSkipped: false } });
    if (r3.ok) expect(r3.value.runIDs).toHaveLength(1);
    expect(taskComments(s.store, row)[1]!.data.author).toBe("me");
  });

  it("dieselbe commentID an einer anderen Aufgabe ist ein Konflikt; leerer Text wird abgelehnt", () => {
    const s = setup();
    const a = s.row("A"), b = s.row("B");
    const id = "0b8f8c3e-1d2a-4c55-9a77-2f1e0c9d4a12";
    execute(taskAddComment, s.ctx(), { taskID: a, body: "x", commentID: id });
    expect(execute(taskAddComment, s.ctx(), { taskID: b, body: "x", commentID: id })).toMatchObject({ ok: false, error: { code: "conflict", field: "commentID" } });
    expect(execute(taskAddComment, s.ctx(), { taskID: b, body: "   " })).toMatchObject({ ok: false, error: { code: "empty" } });
  });
});

describe("task.get / task.list", () => {
  it("liest Zeilen und Aufträge nebeneinander, ohne sie über den Titel zu verbinden", () => {
    const s = setup();
    const row = s.row("Plan the offsite");
    s.agents.createTask("Plan the offsite");
    const all = execute(taskList, s.ctx(), {});
    expect(all.ok && all.value.items.map((x) => x.ref.kind).sort()).toEqual(["request", "row"]);
    const rows = execute(taskList, s.ctx(), { kinds: ["row"], phases: ["open"] });
    expect(rows.ok && rows.value.items.map((x) => x.ref.id)).toEqual([row]);
    const mine = execute(taskList, s.ctx(), { assignee: agentPerson(MAIN_AGENT_ID) });
    expect(mine.ok && mine.value.items.map((x) => x.ref.kind)).toEqual(["request"]);
  });
});
