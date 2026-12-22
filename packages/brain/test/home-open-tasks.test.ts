// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Polish 12.12.2026: Offene Aufgaben ohne Datum aus Tasks stehen auf Home unter „No date“.
import { addRow, createPage, ensureWorkspaceTasks, makeBlock, MemoryPersistence, pv, rowsOf, setValue, trashPages, WORKSPACE_TASKS_DATABASE_ID, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { homeItemTime, homeList, openTasks, openTodos } from "../src/home/index.js";
import { checkTodo, domain, todoToTask } from "../src/index.js";

describe("openTasks", () => {
  it("liefert offene Aufgaben ohne Datum aus dem Tracker, neueste zuerst; mit Datum oder erledigt nicht", () => {
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
    const t = ensureWorkspaceTasks(store)!;
    const db = store.databases.get(t.databaseID)!;
    const status = db.properties.find((p) => p.type === "status")!;
    const due = db.properties.find((p) => p.type === "date" && /due/i.test(p.name))!;
    const doneOption = status.statusGroups!.at(-1)!.optionIDs[0]!;
    addRow(store, t.databaseID, { title: "First" });
    const dated = addRow(store, t.databaseID, { title: "Dated" })!;
    setValue(store, dated, due.id, pv("date", { start: 0, includeTime: false }));
    const finished = addRow(store, t.databaseID, { title: "Finished" })!;
    setValue(store, finished, status.id, pv("status", doneOption));
    addRow(store, t.databaseID, { title: "Second" });
    const open = openTasks(store);
    expect(open.map((o) => o.title)).toEqual(["Second", "First"]);
    expect(open.every((o) => o.undated)).toBe(true);

    const l = homeList({ nowMs: Date.now(), open });
    expect(l.groups.map((g) => [g.id, g.label])).toEqual([["open", "No date"]]);
    expect(l.items.map((i) => i.title)).toEqual(["Second", "First"]);
    expect(l.items[0]).toMatchObject({ kind: "due", canDone: true });
    expect(homeItemTime(l.items[0]!, Date.now())).toBe("");
  });
});

// BSD-686: jedes nicht abgehakte Kästchen aus den Seiten steht auf Home, abhakbar oder als Aufgabe.
describe("openTodos", () => {
  function setup() {
    let t = 1000;
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
    const page = createPage(store, { title: "Trip to Vienna" });
    const other = createPage(store, { title: "Old plan" });
    const todo = (id: string, pageID: string, text: string, checked = false, sk = "a" + id) =>
      store.transact("t", (tx) => tx.put({ kind: "block", data: makeBlock({ id, type: "todo", parent: "b:" + pageID, sk, text, ...(checked ? { props: { checked: true } } : {}) }, store.now()) }));
    todo("t1", page, "Book the train");
    todo("t2", page, "Pack", true);
    todo("t3", page, "  ");
    todo("t4", other, "Cancel the old booking");
    todo("t5", page, "Print tickets");
    // die Anleitung eines neuen Workspaces zählt nicht
    todo("t6", createPage(store, { title: "Welcome to Based" }), "Press ⌘K to find any page");
    return { store, page, other };
  }

  it("liefert offene Kästchen mit Text samt Seite, neueste zuerst; abgehakt, leer oder im Papierkorb nicht", () => {
    const { store, page, other } = setup();
    const all = openTodos(store);
    expect(all.items.map((x) => [x.title, x.databaseTitle, x.rowID, x.todoID])).toEqual([
      ["Print tickets", "Trip to Vienna", page, "t5"], ["Cancel the old booking", "Old plan", other, "t4"], ["Book the train", "Trip to Vienna", page, "t1"],
    ]);
    expect(all.total).toBe(3);
    expect(openTodos(store, 1)).toMatchObject({ items: [{ todoID: "t5" }], total: 3 });
    trashPages(store, [other]);
    expect(openTodos(store).items.map((x) => x.todoID)).toEqual(["t5", "t1"]);

    const l = homeList({ nowMs: Date.now(), todos: openTodos(store).items });
    expect(l.groups.map((g) => [g.id, g.label])).toEqual([["todos", "To-dos in pages"]]);
    expect(l.items.map((i) => [i.key, i.title, i.context, i.pageID, i.canDone])).toEqual([
      ["todo:t5", "Print tickets", "Trip to Vienna", page, true], ["todo:t1", "Book the train", "Trip to Vienna", page, true],
    ]);
  });

  it("abhaken ist ein Undo-Schritt; als Aufgabe: Zeile im Tracker, mit der Seite verbunden, Kästchen abgehakt, ein Undo holt alles zurück", () => {
    const { store, page } = setup();
    ensureWorkspaceTasks(store);
    expect(checkTodo(store, "t1")).toBe(true);
    expect(checkTodo(store, "t1")).toBe(false);
    expect(openTodos(store).items.map((x) => x.todoID)).not.toContain("t1");
    store.undo();
    expect(openTodos(store).items.map((x) => x.todoID)).toContain("t1");

    const made = todoToTask(store, "t5");
    expect(made.ok).toBe(true);
    const rows = rowsOf(store, WORKSPACE_TASKS_DATABASE_ID);
    expect(rows.map((r) => r.text)).toEqual(["Print tickets"]);
    expect(store.blocks.get("t5")!.props?.checked).toBe(true);
    expect(domain.objectLinks(store).map((l) => [l.data.a.id, l.data.b.id].sort())).toEqual([[page, rows[0]!.id].sort()]);
    store.undo();
    expect(rowsOf(store, WORKSPACE_TASKS_DATABASE_ID)).toEqual([]);
    expect(store.blocks.get("t5")!.props?.checked).not.toBe(true);
    expect(domain.objectLinks(store)).toEqual([]);
    expect(todoToTask(store, "t2-gone").ok).toBe(false);
  });
});
