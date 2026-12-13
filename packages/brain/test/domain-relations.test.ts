// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Beziehungen zwischen Objekten (docs/architecture/object-relations.md): Verweis, Auslöser, Ergebnis; nur lesen;
// kein Neuaufbau beim Tippen.
import { addRow, agentPerson, createPage, createTaskTracker, keyOf, LinkIndex, MemoryPersistence, pv, setValue, WorkspaceStore, makeBlock, sortKeys } from "@based/core";
import { describe, expect, it } from "vitest";
import { addTaskComment, AgentStore, domain, fromMs, MAIN_AGENT_ID, replyFromRun, TaskRowAgents } from "../src/index.js";
import { createCompany, createContact, ensureSpace } from "../src/crm/customers.js";

const { objectRefOf, RelationIndex, relationsOf } = domain;
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

function open() {
  let t = fromMs(Date.UTC(2026, 11, 12, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  const agents = new AgentStore(store);
  return { store, agents };
}

const labels = (rs: readonly domain.Relation[]) => rs.map((r) => `${r.kind}:${r.label}:${r.from.type}->${r.to.type}`).sort();

describe("Aufgabe, Lauf, Kommentar, Ergebnis", () => {
  it("Zuständiger ist Verweis, Lauf ist Auslöser, Ergebnis und Antwort sind Ergebnisse", async () => {
    const s = open();
    const link = new TaskRowAgents(s.store, s.agents, { remoteDelayMs: () => 0 });
    s.store.observe((c) => link.noteChange(c));
    const a = s.agents.createAgent({ name: "Researcher" });
    const c = createTaskTracker(s.store, { parent: "w" });
    const row = addRow(s.store, c.databaseID)!;
    s.store.setText(row, "Compare calendar APIs");
    setValue(s.store, row, c.properties.assignee, pv("person", [agentPerson(a.id)]));
    await tick();
    const run = s.agents.runs()[0]!;
    s.agents.updateRun(run.id, { status: "done", result: "CalDAV." });
    await tick();
    link.flush();
    const { comment, runs } = addTaskComment(s.agents, row, "@Researcher why?");
    s.agents.updateRun(runs[0]!.id, { status: "done", result: "Open standard." });
    replyFromRun(s.agents, s.agents.run(runs[0]!.id)!);

    const ix = new RelationIndex(s.store);
    expect(objectRefOf(s.store, row)).toEqual({ type: "task", id: row });
    const task = relationsOf(ix, { type: "task", id: row });
    expect(labels(task.outgoing)).toEqual(["reference:assignee:task->agent", "trigger:task:task->run", "trigger:task:task->run"]);
    // Kommentar des Menschen und Antwort des Agenten
    expect(labels(task.incoming)).toEqual(["reference:comment on:comment->task", "reference:comment on:comment->task", "result:result in task:run->task"]);
    const r = relationsOf(ix, { type: "run", id: run.id });
    expect(labels(r.outgoing)).toEqual(["reference:agent:run->agent", "result:result in task:run->task"]);
    const m = relationsOf(ix, { type: "comment", id: comment.id });
    expect(labels(m.outgoing)).toEqual(["reference:comment on:comment->task", "trigger:mention:comment->run"]);
    expect(labels(relationsOf(ix, { type: "run", id: runs[0]!.id }).outgoing)).toContain("result:reply:run->comment");
    // „row“ für eine Aufgabe liefert dasselbe
    expect(labels(relationsOf(ix, { type: "row", id: row }).incoming)).toEqual(labels(task.incoming));
    expect(labels(relationsOf(ix, { type: "agent", id: a.id }).incoming)).toEqual(["reference:agent:run->agent", "reference:agent:run->agent", "reference:assignee:task->agent"]);
  });
});

describe("Projekte, Routinen, Nachfragen", () => {
  it("Projekt mit Seiten, Lauf im Projekt, Routine löst Lauf aus, Ereignis-Routine nennt die Zeile, Nachfrage hängt am Lauf", () => {
    const s = open();
    const page = createPage(s.store, { title: "Launch brief" });
    const p = s.agents.createProject("Launch");
    s.agents.updateProject(p.id, { contextPages: [page] });
    const root = s.agents.assign({ agentID: MAIN_AGENT_ID }, "Research", { projectID: p.id });
    s.agents.updateRun(root.id, { status: "done" });
    const f = s.agents.followUp(root.id, "More");
    const routine = s.agents.createSchedule("Daily", "daily 07:00", "Brief me");
    const fired = s.agents.fireRoutine(routine.id, { kind: "event", event: "row.changed", subjectID: page, key: "k1" })!;
    const ix = new RelationIndex(s.store);
    expect(labels(relationsOf(ix, { type: "project", id: p.id }).outgoing)).toEqual(["reference:context:project->page"]);
    expect(labels(relationsOf(ix, { type: "project", id: p.id }).incoming)).toEqual(["reference:project:run->project", "reference:project:run->project"]);
    expect(labels(relationsOf(ix, { type: "run", id: f.id }).incoming)).toEqual(["trigger:follow-up:run->run"]);
    expect(labels(relationsOf(ix, { type: "run", id: fired.id }).incoming)).toEqual(["trigger:event:page->run", "trigger:routine:routine->run"]);
    expect(labels(relationsOf(ix, { type: "page", id: page }).outgoing)).toEqual(["trigger:event:page->run"]);
  });
});

describe("Personen, Firmen, Seiten-Erwähnungen", () => {
  it("Relationen einer Zeile werden am Objekt gelesen; Erwähnungen nur mit LinkIndex", () => {
    const s = open();
    ensureSpace(s.store);
    const co = createCompany(s.store, { name: "Acme", domain: "acme.example" });
    const pe = createContact(s.store, { name: "Ada", email: "ada@acme.example", companyID: co.id });
    const ix = new RelationIndex(s.store);
    expect(objectRefOf(s.store, pe.id)!.type).toBe("person");
    expect(relationsOf(ix, { type: "person", id: pe.id }).outgoing.map((r) => [r.to.type, r.to.id])).toContainEqual(["company", co.id]);
    // Seite erwähnt die Person
    const [sk] = sortKeys(s.store, "w", { kind: "end" }, 1);
    s.store.transact("Page", (tx) => tx.put({ kind: "block", data: makeBlock({ id: "00000000-0000-4000-8000-00000000aa01", type: "page", parent: "w", sk: sk!, text: [{ t: "@", mention: { page: { _0: pe.id } } }] as never }, s.store.now()) }));
    expect(relationsOf(ix, { type: "person", id: pe.id }).incoming).toEqual([]);
    const links = LinkIndex.fromStore(s.store);
    expect(relationsOf(ix, { type: "person", id: pe.id }, { links }).incoming.map((r) => [r.label, r.from.id])).toEqual([["mention", "00000000-0000-4000-8000-00000000aa01"]]);
  });
});

describe("Kosten", () => {
  it("Tippen in einer Seite baut den Index nicht neu; ein neuer Lauf schon; gelöschte Objekte fallen weg", () => {
    const s = open();
    const ix = new RelationIndex(s.store);
    ix.attach();
    const p = s.agents.createProject("Launch");
    const r = s.agents.assign({ agentID: MAIN_AGENT_ID }, "Research", { projectID: p.id });
    relationsOf(ix, { type: "project", id: p.id });
    expect(ix.builds).toBe(1);
    const page = createPage(s.store, { title: "Notes" });
    relationsOf(ix, { type: "project", id: p.id });
    for (let i = 0; i < 5; i++) s.store.setText(page, "Notes " + i);
    relationsOf(ix, { type: "project", id: p.id });
    expect(ix.builds).toBe(1);
    s.agents.assign({ agentID: MAIN_AGENT_ID }, "Second", { projectID: p.id });
    expect(relationsOf(ix, { type: "project", id: p.id }).incoming).toHaveLength(2);
    expect(ix.builds).toBe(2);
    s.store.transact("Delete", (tx) => tx.remove(keyOf("block", r.id)), { undoable: false });
    expect(relationsOf(ix, { type: "project", id: p.id }).incoming).toHaveLength(1);
  });
});

describe("Etappe 4: Connected für jede Art", () => {
  it("a call is its own kind and a mention of it via based:// shows up as incoming", async () => {
    const { MemoryPersistence, WorkspaceStore, createPage, makeBlock, LinkIndex } = await import("@based/core");
    const { domain } = await import("../src/index.js");
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
    const notes = createPage(store, { title: "Call notes" });
    const prep = createPage(store, { title: "Prep" });
    store.transact("x", (tx) => {
      tx.put({ kind: "block", data: makeBlock({ id: "call1", type: "meeting", parent: "b:" + notes, sk: "a0", text: [{ t: "Weekly" }] as never }, store.now()) });
      tx.put({ kind: "block", data: makeBlock({ id: "m1", type: "text", parent: "b:" + prep, sk: "a0", text: [{ t: "Weekly", mention: { link: { _0: "based://call/call1" } } }] as never }, store.now()) });
    });
    const ref = domain.objectRefOf(store, "call1");
    expect(ref).toEqual({ type: "call", id: "call1" });
    const c = domain.relationsOf(new domain.RelationIndex(store), ref!, { links: LinkIndex.fromStore(store) });
    expect(c.incoming.map((r) => [r.label, r.from.id])).toEqual([["mention", prep]]);
    expect(domain.objectTitle(store, ref!)).toBe("Weekly");
  });
});
