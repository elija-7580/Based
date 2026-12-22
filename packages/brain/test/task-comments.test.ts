// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Kommentare an Aufgaben (Elija 11.12.2026, Multica-Abgleich): @Agent startet einen Lauf, die Antwort kommt als Kommentar.
import { addRow, createTaskTracker, MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { addTaskComment, AgentStore, changeTaskComment, fromMs, MAIN_AGENT_ID, mentions, replyCommentID, taskActivity, taskComments, TaskRowAgents } from "../src/index.js";

function setup() {
  let t = fromMs(Date.UTC(2026, 11, 11, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  const agents = new AgentStore(store);
  const link = new TaskRowAgents(store, agents, { remoteDelayMs: () => 0 });
  store.observe((c) => link.noteChange(c));
  const tracker = createTaskTracker(store, { parent: "w" });
  const row = addRow(store, tracker.databaseID)!;
  store.setText(row, "Draft the launch post");
  return { store, agents, tracker, row };
}
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe("Kommentare an Aufgaben", () => {
  it("@Erwähnungen: eigene Agenten, Squads, @main; längere Namen zuerst, E-Mail-Adressen zählen nicht", () => {
    const { agents } = setup();
    const w = agents.createAgent({ name: "Writer" });
    agents.createAgent({ name: "Writer Pro" });
    const q = agents.createSquad({ name: "Launch team", leaderID: MAIN_AGENT_ID, memberIDs: [w.id] });
    expect(mentions("hey @writer pro and @Launch team, also @main", agents).map((m) => m.name)).toEqual(["Launch team", "Writer Pro", "Main agent"]);
    expect(mentions("mail me at x@writer.com", agents)).toEqual([]);
    expect(mentions("@Writer, please", agents)).toEqual([expect.objectContaining({ value: `agent:${w.id}` })]);
    expect(q.id).toBeTruthy();
  });

  it("Kommentar ohne Erwähnung startet nichts; mit @Agent ein Lauf, der als Kommentar antwortet (einmal), Aufgabe unverändert", async () => {
    const { store, agents, row } = setup();
    const w = agents.createAgent({ name: "Writer" });
    addTaskComment(agents, row, "Looks good so far");
    expect(agents.runs().filter((r) => r.data.taskRowID === row)).toEqual([]);
    const { comment, runs } = addTaskComment(agents, row, "@Writer can you shorten the intro?");
    expect(runs).toHaveLength(1);
    expect(runs[0]!.data).toMatchObject({ agentID: w.id, taskRowID: row, assignee: `comment:agent:${w.id}` });
    expect(runs[0]!.data.instructions).toContain("shorten the intro");
    expect(comment.data.runIDs).toEqual([runs[0]!.id]);
    const before = store.children("b:" + row).length;
    agents.updateRun(runs[0]!.id, { status: "done", result: "Shortened to two sentences." });
    await tick();
    const all = taskComments(store, row);
    expect(all.map((c) => [c.data.author, c.data.body])).toEqual([["me", "Looks good so far"], ["me", "@Writer can you shorten the intro?"], [`agent:${w.id}`, "Shortened to two sentences."]]);
    expect(all[2]!.id).toBe(replyCommentID(runs[0]!.id));
    expect(store.children("b:" + row).length).toBe(before);
    const act = taskActivity(agents, row)!;
    expect(act.map((a) => a.kind)).toEqual(["comment", "comment", "run", "comment"]);
    expect(act[2]).toMatchObject({ who: "Writer", status: "done", viaComment: true });
    expect(act[3]).toMatchObject({ who: "Writer", body: "Shortened to two sentences." });
  });

  it("eigenen Kommentar bearbeiten und löschen; kein neuer Lauf, Antworten von Agenten bleiben", async () => {
    const { store, agents, row } = setup();
    agents.createAgent({ name: "Writer" });
    const plain = addTaskComment(agents, row, "Frist Entwurf").comment;
    const { runs } = addTaskComment(agents, row, "@Writer shorten it");
    agents.updateRun(runs[0]!.id, { status: "done", result: "Done so." });
    await tick();
    changeTaskComment(store, plain.id, " First draft, @Writer ");
    expect(taskActivity(agents, row)![0]).toMatchObject({ body: "First draft, @Writer", edited: true, own: true });
    expect(agents.runs()).toHaveLength(1);
    expect(() => changeTaskComment(store, plain.id, "  ")).toThrow();
    const answer = taskComments(store, row)[2]!;
    expect(() => changeTaskComment(store, answer.id)).toThrow(/your own/);
    changeTaskComment(store, plain.id);
    expect(taskComments(store, row).map((c) => c.data.body)).toEqual(["@Writer shorten it", "Done so."]);
    expect(() => changeTaskComment(store, plain.id, "again")).toThrow(/no longer/);
  });

  it("leerer Kommentar und gelöschte Aufgabe werden abgelehnt", () => {
    const { store, agents, row } = setup();
    expect(() => addTaskComment(agents, row, "   ")).toThrow();
    expect(() => addTaskComment(agents, "nope", "hi")).toThrow();
    expect(taskComments(store, row)).toEqual([]);
  });
});
