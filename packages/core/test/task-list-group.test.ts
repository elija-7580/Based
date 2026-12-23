// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { ensureWorkspaceTasks, MemoryPersistence, QueryEngine, setGroupBy, taskListGroup, WORKSPACE_TASKS_DATABASE_ID, WORKSPACE_TASKS_LIST_ID, viewsForBlock, WorkspaceStore } from "../src/index.js";

// „All tasks“ im Bereich Tasks ist nach Status gruppiert, ohne dass der Workspace dafür umgeschrieben wird (v13, 22.12.2026).
describe("taskListGroup", () => {
  const open = () => {
    const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "workspace" });
    const { blockID } = ensureWorkspaceTasks(store)!;
    return { store, blockID, db: () => store.databases.get(WORKSPACE_TASKS_DATABASE_ID)!, view: () => store.views.get(WORKSPACE_TASKS_LIST_ID)! };
  };

  it("gilt nur für „All tasks“, nennt zuerst, was wartet und läuft, und schreibt nichts", () => {
    const { store, blockID, db, view } = open();
    expect(view().name).toBe("All tasks");
    const before = JSON.stringify(view());
    const rule = taskListGroup(view(), db())!;
    const status = db().properties.find((p) => p.type === "status")!;
    expect(rule.propertyID).toBe(status.id);
    expect(rule.groupOrder!.map((id) => status.options!.find((o) => o.id === id)?.name ?? "")).toEqual(["In review", "In progress", "Not started", "Completed", "Canceled", ""]);
    expect(viewsForBlock(store, blockID).filter((v) => taskListGroup(v, db())).map((v) => v.name)).toEqual(["All tasks"]);
    expect(JSON.stringify(view())).toBe(before);
    expect(view().groupBy).toBeUndefined();
  });

  it("eine eigene Regel geht vor; „None“ bleibt gespeichert und gruppiert nicht", () => {
    const { store, db, view } = open();
    const project = db().properties.find((p) => p.name === "Project")!;
    setGroupBy(store, view().id, { propertyID: project.id });
    expect(taskListGroup(view(), db())).toBeUndefined();
    setGroupBy(store, view().id, undefined);
    expect(view().groupBy).toEqual({ propertyID: "" });
    expect(taskListGroup(view(), db())).toBeUndefined();
    expect(new QueryEngine(store).run(view()).groups).toBeUndefined();
    store.undo();
    expect(view().groupBy).toEqual({ propertyID: project.id });
  });
});
