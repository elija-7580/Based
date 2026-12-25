// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Beziehungen zwischen Objekten (docs/architecture/object-relations.md): Verweis, Auslöser, Ergebnis; nur lesen;
// kein Neuaufbau beim Tippen.
import { addRow, agentPerson, createPage, createTaskTracker, trashPages, keyOf, LinkIndex, MemoryPersistence, pv, setValue, WorkspaceStore, makeBlock, sortKeys } from "@based/core";
import { describe, expect, it } from "vitest";
import { addTaskComment, AgentStore, ChatStore, delegateTask, domain, mentions, fromMs, MAIN_AGENT_ID, replyFromRun, TaskRowAgents } from "../src/index.js";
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
    const routine = s.agents.createSchedule("Daily", "", "Brief me", { trigger: { kind: "event", event: "row.changed" } });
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

it("reads saved user posts only and invalidates edits, deletions and late targets", () => {
  const { agents, store } = open();
  const ix = new RelationIndex(store);
  ix.attach();
  const page = createPage(store, { title: "Project" });
  const target = { type: "page" as const, id: page };
  const from = () => relationsOf(ix, target).incoming.filter(r => r.postID);
  const address = "based://page/" + page;
  const link = "[Review @Main agent](" + address + ")";
  const db = createTaskTracker(store, { parent: "w" });
  const row = addRow(store, db.databaseID)!;
  const { comment, runs } = addTaskComment(agents, row, link + " " + address);
  expect(runs).toEqual([]);
  expect(mentions("[a [b] @Main agent](https://example.org/x) based://page/@main", agents)).toEqual([]);
  expect(mentions(link + " @main", agents)).toHaveLength(1);
  expect(mentions("[Ask @main now][p]\n\n[p]:" + address, agents)).toEqual([]);
  expect(mentions("[Ask @main now](https://example.org/a(b(c)))", agents)).toEqual([]);
  expect(mentions("[todo]: please ask @main now", agents)).toHaveLength(1);
  expect(mentions('[Ask @main](' + address + ' "review (later")', agents)).toEqual([]);
  expect(mentions("[Ask @main][p]\n\n[p]: " + address, agents)).toEqual([]);
  expect(from()).toEqual([{ kind: "reference", label: "post", from: { type: "task", id: row }, to: target, postID: comment.id }]);
  const chats = new ChatStore(store);
  const chat = chats.create();
  const automatic = chats.create();
  const auto = agents.createRun({ kind: "schedule", agentID: MAIN_AGENT_ID, title: "Auto", status: "done", chatID: automatic.id });
  chats.append(automatic.id, [{ type: "userMessage", text: address }]);
  chats.append(chat.id, [{ type: "text", text: address }, { type: "userMessage", text: "based://mail/" + page }]);
  addTaskComment(agents, row, address, undefined, { author: "agent:other" });
  expect(from()).toHaveLength(1);
  store.transact("Delete run", tx => tx.remove(keyOf("block", auto.id)));
  expect(from()).toHaveLength(1);
  const ask = agents.createTask("Review " + address);
  expect(from().map(r => r.postID)).toContain(ask.id);
  store.transact("Edit", tx => tx.update(comment.id, b => { (b.props as { comment: { body: string } }).comment.body = "Changed"; }));
  expect(from().map(r => r.postID)).toEqual([ask.id]);
  store.transact("Remove", tx => tx.remove(keyOf("block", ask.id)));
  expect(from()).toHaveLength(0);
  chats.append(chat.id, [{ type: "userMessage", text: link, at: 10 }]);
  expect(from()).toMatchObject([{ from: { type: "chat", id: chat.id }, ordinal: 2 }]);
  chats.save(chat.id, 2, [{ type: "userMessage", text: "Clean", at: 10 }]);
  expect(from()).toHaveLength(0);
  chats.save(chat.id, 0, [{ type: "userMessage", text: address }]);
  expect(from()).toHaveLength(1);
  chats.delete(chat.id);
  expect(from()).toHaveLength(0);
  const late = { type: "page" as const, id: "late" };
  addTaskComment(agents, row, "TODO [ see based://page/late");
  expect(relationsOf(ix, late).incoming).toHaveLength(0);
  createPage(store, { id: late.id, title: "Late" });
  expect(relationsOf(ix, late).incoming).toHaveLength(1);
  trashPages(store, [row]);
  expect(relationsOf(ix, late).incoming).toHaveLength(0);
  expect(relationsOf(ix, { type: "task", id: row }).outgoing.filter(r => r.postID)).toHaveLength(0);
  const orphan = chats.create();
  chats.append(orphan.id, [{ type: "userMessage", text: address, agentPrompt: true }]);
  expect(from()).toHaveLength(0);
});

it("keeps references in explicit delegation separate from generated task context", () => {
  const { agents, store } = open();
  const id = createPage(store, { title: "Referenced" });
  const address = "based://page/" + id;
  const ix = new RelationIndex(store);
  ix.attach();
  const hits = () => relationsOf(ix, { type: "page", id }).incoming.filter(r => r.postID);
  const to = { agentID: MAIN_AGENT_ID };
  const first = delegateTask(store, agents, { to, text: "Order\nRead " + address });
  if (first.status !== "assigned") throw new Error("expected order");
  expect(hits()).toMatchObject([{ from: { type: "task", id: first.rowID }, postID: first.run.id }]);
  const block = store.children("b:" + first.rowID)[0]!;
  store.setText(block, "Edited");
  expect(hits()).toHaveLength(0);
  const rowID = addRow(store, createTaskTracker(store, { parent: "w" }).databaseID)!;
  store.setText(rowID, "Follow up");
  const extra = delegateTask(store, agents, { to, text: address, rowID });
  if (extra.status !== "assigned") throw new Error("expected follow-up");
  expect(hits()).toMatchObject([{ from: { type: "task", id: rowID }, postID: extra.run.id }]);
  const edit = (text: string) => store.transact("Edit note", tx => tx.update(extra.run.id, b => {
    const run = (b.props as { run: { instructions: string } }).run;
    run.instructions = run.instructions.split("\n\nAlso:\n")[0] + "\n\nAlso:\n" + text;
  }));
  edit(address + " after rewriting a much longer order");
  expect(hits()).toHaveLength(1);
  edit("OK");
  expect(hits()).toHaveLength(0);
});

describe("Kommentar an einer Seite (Abnahme G-3)", () => {
  it("was der Kommentar nennt, zeigt die Seite als Rückverweis; nach Bearbeiten und Löschen stimmt es wieder", async () => {
    const { postPageComment, changePageComment, commentOwner } = await import("../src/agents/pageComments.js");
    const s = open();
    const source = createPage(s.store, { title: "Offer" });
    const target = createPage(s.store, { title: "Price list" });
    const tracker = createTaskTracker(s.store, { parent: "w" });
    const task = addRow(s.store, tracker.databaseID)!;
    s.store.setText(task, "Check prices");
    const ix = new RelationIndex(s.store);
    ix.attach();
    expect(relationsOf(ix, { type: "page", id: target }).incoming).toEqual([]);
    const c = postPageComment(s.store, source, commentOwner(), `See [Price list](based://page/${target}) and [Check prices](based://task/${task}), not [x](https://example.com)`)!;
    const post = { kind: "reference", label: "post", from: { type: "page", id: source }, postID: c.id };
    expect(relationsOf(ix, { type: "page", id: target }).incoming).toEqual([{ ...post, to: { type: "page", id: target } }]);
    expect(relationsOf(ix, { type: "task", id: task }).incoming).toEqual([{ ...post, to: { type: "task", id: task } }]);
    expect(labels(relationsOf(ix, { type: "page", id: source }).outgoing)).toEqual(["reference:post:page->page", "reference:post:page->task"]);
    expect(changePageComment(s.store, source, c.id, commentOwner(), { body: `Only [Check prices](based://task/${task})` })).toBe("ok");
    expect(relationsOf(ix, { type: "page", id: target }).incoming).toEqual([]);
    expect(relationsOf(ix, { type: "task", id: task }).incoming).toHaveLength(1);
    expect(changePageComment(s.store, source, c.id, commentOwner(), { remove: true })).toBe("ok");
    expect(relationsOf(ix, { type: "task", id: task }).incoming).toEqual([]);
  });
});
