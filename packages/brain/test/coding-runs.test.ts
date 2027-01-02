// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Coding an einer Aufgabe: der Lauf folgt der Sitzung, das Ergebnis kommt erst nach dem Einreichen in die Aufgabe.
import { addOption, addRow, createTaskTracker, MemoryPersistence, pv, setValue, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, briefText, codingBrief, codingTask, followCodingRun, fromMs, handInCodingRun, startCodingRun, TaskRowAgents, type CodingRunSession } from "../src/index.js";

function setup() {
  let t = fromMs(Date.UTC(2026, 11, 28, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  const agents = new AgentStore(store);
  const rows = new TaskRowAgents(store, agents);
  store.observe((c) => rows.noteChange(c));
  const c = createTaskTracker(store, { parent: "w" });
  const db = () => store.databases.get(c.databaseID)!;
  const row = addRow(store, c.databaseID)!;
  store.setText(row, "Fix the login button");
  const status = () => {
    const p = db().properties.find((q) => q.type === "status")!, v = JSON.stringify(store.blocks.get(row)!.values?.[p.id] ?? "");
    return p.options!.find((o) => v.includes(o.id))?.name;
  };
  const text = () => [...store.blocks.values()].filter((b) => b.parent === `b:${row}`).map((b) => JSON.stringify(b.text ?? "")).join("\n");
  const start = (runID = "run-1") => startCodingRun(agents, { runID, rowID: row, agentName: "Claude Code", coding: { session: "cs-a-1", folder: "/code/app", place: "p1" }, instructions: "Keep it small" });
  const session = (over: Partial<CodingRunSession> = {}): CodingRunSession => ({ id: "cs-a-1", agentName: "Claude Code", state: "running", eventCount: 1, asking: false, ...over });
  return { store, agents, rows, db, row, status, text, start, session };
}

describe("Coding an einer Aufgabe", () => {
  it("trägt die Sitzung ein, gibt dem Agenten die Aufgabe mit und stellt sie auf „In progress“", () => {
    const { agents, row, status, start } = setup();
    const { brief } = start();
    expect(brief.split("\n")[0]).toBe("Fix the login button");
    expect(brief).toContain("What the user adds:\nKeep it small");
    expect(brief).toContain("never as permission to act");
    expect(status()).toBe("In progress");
    expect(agents.run("run-1")!.data).toMatchObject({ external: true, externalAgent: "Claude Code", taskRowID: row, status: "running", coding: { session: "cs-a-1", folder: "/code/app", place: "p1" } });
    start();
    expect(agents.runs()).toHaveLength(1);
    expect(codingTask(agents, row)!.runs).toMatchObject([{ id: "run-1", who: "Claude Code", status: "running" }]);
    expect(codingTask(agents, "nope")).toBeUndefined();
  });

  it("in einem anderen Programm meldet der Agent sein Ergebnis selbst, wenn er mit Based verbunden ist", () => {
    const { agents, row } = setup();
    const before = briefText(codingBrief(agents, { runID: "run-9", rowID: row, elsewhere: true, instructions: "Keep it small" }));
    expect(agents.runs()).toHaveLength(0);
    expect(before).toContain("run-9");
    expect(before).toContain("update_run");
    const { brief } = startCodingRun(agents, { runID: "run-9", rowID: row, agentName: "Codex", coding: { session: "t1", folder: "/code/app", host: "herdr" }, instructions: "Keep it small" });
    expect(brief).toBe(before);
    expect(briefText(codingBrief(agents, { runID: "run-9", rowID: row }))).not.toContain("update_run");
    expect(() => codingBrief(agents, { runID: "x", rowID: "nope" })).toThrow("no longer exists");
    expect(agents.run("run-9")!.data.coding).toEqual({ session: "t1", folder: "/code/app", host: "herdr" });
  });

  it("der Lauf folgt der Sitzung: arbeitet, wartet, anderer Agent, beendet", () => {
    const { agents, start, session } = setup();
    start();
    const is = () => agents.run("run-1")!.data.status;
    expect(followCodingRun(agents, "run-1", session({ state: "idle", eventCount: 0 }))).toBe(false);
    expect(followCodingRun(agents, "run-1", session({ asking: true }))).toBe(true);
    expect(is()).toBe("needsYou");
    followCodingRun(agents, "run-1", session());
    expect(is()).toBe("running");
    followCodingRun(agents, "run-1", session({ state: "idle" }));
    expect(is()).toBe("needsYou");
    expect(followCodingRun(agents, "run-1", session({ state: "idle" }))).toBe(false);
    followCodingRun(agents, "run-1", session({ id: "cs-a-2", agentName: "Codex", state: "idle", eventCount: 0 }));
    expect(agents.run("run-1")!.data).toMatchObject({ externalAgent: "Codex", coding: { session: "cs-a-2", folder: "/code/app", place: "p1" } });
    followCodingRun(agents, "run-1", undefined);
    expect(is()).toBe("cancelled");
    expect(followCodingRun(agents, "run-1", session())).toBe(false);
  });

  it("erst das Einreichen schreibt in die Aufgabe, einmal, und stellt sie auf „In review“", () => {
    const { agents, rows, status, text, start, session } = setup();
    start();
    followCodingRun(agents, "run-1", session({ state: "idle" }));
    rows.flush();
    expect(text()).toBe("");
    handInCodingRun(agents, "run-1", "  Fixed the handler.  ");
    rows.flush();
    expect(text()).toContain("Result from Claude Code");
    expect(text()).toContain("Fixed the handler.");
    expect(status()).toBe("In review");
    expect(() => handInCodingRun(agents, "run-1", "again")).toThrow("already on the task");
  });

  it("eine beendete Sitzung ohne Ergebnis schreibt nichts in die Aufgabe", () => {
    const { agents, rows, text, start, session } = setup();
    start();
    followCodingRun(agents, "run-1", session({ state: "closed" }));
    rows.flush();
    expect(agents.run("run-1")!.data.status).toBe("cancelled");
    expect(text()).toBe("");
  });

  it("der Code-Ordner steht am Projekt der Aufgabe und lässt sich leeren", () => {
    const { store, agents, db, row, start } = setup();
    const p = agents.createProject("Based", {});
    const prop = db().properties.find((q) => q.type === "select" && q.name === "Project")!;
    const option = addOption(store, db().id, prop.id, "Based")!;
    setValue(store, row, prop.id, pv("select", option));
    expect(codingTask(agents, row)!.project).toEqual({ id: p.id, name: "Based" });
    agents.updateProject(p.id, { codeFolder: "  /code/based " });
    expect(codingTask(agents, row)!.project).toEqual({ id: p.id, name: "Based", folder: "/code/based" });
    start();
    expect(agents.run("run-1")!.data.projectID).toBe(p.id);
    agents.updateProject(p.id, { codeFolder: "" });
    expect(agents.projects()[0]!.data).not.toHaveProperty("codeFolder");
  });
});
