// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// „Assign task“ legt immer eine Aufgabe an (Elijá 13.12.2026, Codex-Review F16/F23).
import { addRow, ensureWorkspaceTasks, MemoryPersistence, plainText, WorkspaceStore, WORKSPACE_TASKS_DATABASE_ID } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, delegateTask, fromMs, splitTaskText } from "../src/index.js";

function open() {
  let t = fromMs(Date.UTC(2026, 11, 13, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  return { store, agents: new AgentStore(store) };
}

describe("delegateTask", () => {
  it("neue Aufgabe im Tracker, Lauf mit Aufgabe und Projekt-Kennung, In progress", () => {
    const s = open();
    const a = s.agents.createAgent({ name: "Researcher" });
    // zwei Projekte mit gleichem Namen: die Kennung entscheidet, nicht der Name
    s.agents.createProject("Launch");
    const p = s.agents.createProject("Launch");
    const r = delegateTask(s.store, s.agents, { to: { agentID: a.id }, text: "Compare calendar APIs\nCalDAV and Google", projectID: p.id });
    expect(r.status).toBe("assigned");
    if (r.status !== "assigned") return;
    const row = s.store.blocks.get(r.rowID)!;
    expect(row.parent).toBe("d:" + WORKSPACE_TASKS_DATABASE_ID);
    expect(plainText(row.text)).toBe("Compare calendar APIs");
    expect([...s.store.children("b:" + r.rowID)].map((id) => plainText(s.store.blocks.get(id)!.text))).toEqual(["CalDAV and Google"]);
    expect(r.run.data.taskRowID).toBe(r.rowID);
    expect(r.run.data.projectID).toBe(p.id);
    const db = s.store.databases.get(WORKSPACE_TASKS_DATABASE_ID)!;
    const status = db.properties.find((x) => x.type === "status")!;
    const inProgress = status.options!.find((o) => o.name === "In progress")!.id;
    expect(JSON.stringify(row.values?.[status.id])).toContain(inProgress);
    // zweites Mal an denselben Agenten: kein zweiter Lauf
    const again = delegateTask(s.store, s.agents, { to: { agentID: a.id }, text: "", rowID: r.rowID });
    expect(again.status).toBe("duplicate");
  });

  it("bestehende Aufgabe: Zuständiger kommt dazu, Zusatz geht in den Auftrag", () => {
    const s = open();
    const a = s.agents.createAgent({ name: "Writer" });
    const t = ensureWorkspaceTasks(s.store)!;
    const rowID = addRow(s.store, t.databaseID, { title: "Draft the newsletter" })!;
    const r = delegateTask(s.store, s.agents, { to: { agentID: a.id }, text: "Keep it short", rowID });
    expect(r.status).toBe("assigned");
    if (r.status !== "assigned") return;
    expect(r.rowID).toBe(rowID);
    expect(r.run.data.instructions).toContain("Draft the newsletter");
    expect(r.run.data.instructions).toContain("Keep it short");
  });

  it("leerer Text wird abgelehnt; Titel wird gekürzt", () => {
    const s = open();
    expect(delegateTask(s.store, s.agents, { to: { agentID: "x" }, text: "  " }).status).toBe("rejected");
    const long = "x".repeat(200);
    const sp = splitTaskText(long);
    expect(sp.title.length).toBe(120);
    expect(sp.body).toBe(long);
  });
});
