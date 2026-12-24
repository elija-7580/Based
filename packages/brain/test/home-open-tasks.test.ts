// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Polish 12.12.2026: Offene Aufgaben ohne Datum aus Tasks stehen auf Home unter „No date“.
import { addRow, createPage, ensureWorkspaceTasks, makeBlock, MemoryPersistence, pv, rowsOf, setPageFormat, setValue, trashPages, WORKSPACE_TASKS_DATABASE_ID, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { dueItems, HOME_MORE_TODOS, homeItemTime, homeList, homeListSummary, openTasks, OpenTodoIndex, openTodos } from "../src/home/index.js";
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

  // Elija 24.12.2026: „Woher kommen die ganzen Overdue-Sachen?“ – je Datenbank abschaltbar.
  it("eine Datenbank mit „Show on Home“ aus zählt weder als fällig noch unter „No date“; wieder an zählt sie wieder", () => {
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
    const t = ensureWorkspaceTasks(store)!;
    const db = store.databases.get(t.databaseID)!;
    const due = db.properties.find((p) => p.type === "date" && /due/i.test(p.name))!;
    addRow(store, t.databaseID, { title: "Undated" });
    const dated = addRow(store, t.databaseID, { title: "Dated" })!;
    setValue(store, dated, due.id, pv("date", { start: 0, includeTime: false }));
    const all = () => dueItems(store, 0, Date.now()).map((d) => d.title);
    expect(all()).toEqual(["Dated"]);
    setPageFormat(store, db.blockID, { hideOnHome: true });
    expect(store.blocks.get(db.blockID)?.props?.format?.hideOnHome).toBe(true);
    expect(all()).toEqual([]);
    expect(openTasks(store)).toEqual([]);
    setPageFormat(store, db.blockID, { hideOnHome: false });
    // „an“ ist der Standard und steht nicht im Record
    expect(store.blocks.get(db.blockID)?.props?.format?.hideOnHome).toBeUndefined();
    expect(all()).toEqual(["Dated"]);
    expect(openTasks(store).map((o) => o.title)).toEqual(["Undated"]);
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

  // ADR 0017 Stufe B (Fast start): Home fragt die Kästchen beim Start – das darf nicht den ganzen Workspace laden.
  it("mit Laden nach Bedarf: gleiche Kästchen wie voll geladen, ohne den Workspace oder die Kästchen in den Speicher zu holen", () => {
    const persistence = new MemoryPersistence();
    let t = 1000;
    const eager = new WorkspaceStore({ node: "t", persistence, now: () => (t += 1), lazy: false });
    const page = createPage(eager, { title: "Trip to Vienna" });
    const gone = createPage(eager, { title: "Old plan" });
    const template = createPage(eager, { title: "Template" });
    const put = (id: string, type: string, parent: string, text: string, props?: Record<string, unknown>) =>
      eager.transact("t", (tx) => tx.put({ kind: "block", data: makeBlock({ id, type, parent: "b:" + parent, sk: "a" + id, text, ...(props ? { props } : {}) }, eager.now()) }));
    put("t1", "todo", page, "Book the train");
    put("t2", "todo", page, "Pack", { checked: true });
    put("tg", "toggle", page, "Later");
    put("t3", "todo", "tg", "Print tickets"); // in einem Toggle: Seite über die Elternkette
    put("p1", "text", page, "a todo in plain text is not a todo");
    put("t4", "todo", gone, "Cancel the old booking");
    put("t5", "todo", template, "Template step");
    eager.transact("t", (tx) => tx.put({ kind: "block", data: { ...eager.blocks.get(template)!, props: { ...eager.blocks.get(template)!.props, isTemplate: true } } }));
    trashPages(eager, [gone]);

    const lazy = new WorkspaceStore({ node: "t2", persistence, lazy: true });
    expect(lazy.isPartial).toBe(true);
    const loaded = lazy.blocks.loadedSize;
    const got = openTodos(lazy);
    expect(got).toEqual(openTodos(eager));
    expect(got.items.map((x) => [x.todoID, x.rowID, x.databaseTitle])).toEqual([["t3", page, "Trip to Vienna"], ["t1", page, "Trip to Vienna"]]);
    expect(got.total).toBe(2);
    expect(lazy.fullLoads).toBe(0);
    expect(lazy.isPartial).toBe(true);
    // nachgeladen ist nur der Toggle (Elternkette), kein Kästchen und kein Absatz
    expect(lazy.blocks.loadedSize).toBe(loaded + 1);
    expect(lazy.blocks.peek("t1")).toBeUndefined();
    // abhaken über den gemeinsamen Weg: die nächste Abfrage sieht es, weiter ohne Voll-Laden
    expect(checkTodo(lazy, "t1")).toBe(true);
    expect(openTodos(lazy).items.map((x) => x.todoID)).toEqual(["t3"]);
    expect(lazy.fullLoads).toBe(0);
  });

  // Die App sucht einmal und führt den Index mit den Änderungen des Stores nach (apps/web worker/host.ts `todoIndex`).
  it.each([false, true])("der nachgeführte Index liefert nach jeder Änderung dasselbe wie eine neue Suche (lazy: %s)", (lazy) => {
    const seeded = setup();
    const persistence = seeded.store.persistence as MemoryPersistence;
    const store = new WorkspaceStore({ node: "t2", persistence, lazy });
    expect(store.isPartial).toBe(lazy);
    const index = OpenTodoIndex.fromStore(store);
    store.observe((c) => index.apply(store, c.keys));
    const same = () => { expect(index.list(store)).toEqual(openTodos(store)); return index.list(store).items.map((x) => x.todoID); };
    expect(same()).toEqual(["t5", "t4", "t1"]);
    expect(index.list(store, 1)).toMatchObject({ items: [{ todoID: "t5" }], total: 3 });

    const put = (id: string, parent: string, text: string) => store.transact("t", (tx) => tx.put({ kind: "block", data: makeBlock({ id, type: "todo", parent: "b:" + parent, sk: "z" + id, text }, store.now()) }));
    put("n1", seeded.page, "Buy a map"); // neu
    expect(same()).toContain("n1");
    checkTodo(store, "t1"); // abgehakt
    expect(same()).not.toContain("t1");
    store.undo(); // wieder offen
    expect(same()).toContain("t1");
    store.transact("t", (tx) => tx.update("t2", (x) => { x.props = { ...x.props, checked: false }; })); // Haken entfernt
    expect(same()).toContain("t2");
    store.transact("t", (tx) => tx.update("t3", (x) => { x.text = "Now with text"; })); // bekommt Text
    expect(same()).toContain("t3");
    store.transact("t", (tx) => tx.update("t5", (x) => { x.text = ""; })); // Text entfernt
    expect(same()).not.toContain("t5");
    store.transact("t", (tx) => tx.remove("block:n1")); // gelöscht
    expect(same()).not.toContain("n1");
    store.transact("t", (tx) => tx.update("t4", (x) => { x.parent = "b:" + seeded.page; })); // auf eine andere Seite verschoben
    expect(index.list(store).items.find((x) => x.todoID === "t4")?.rowID).toBe(seeded.page);
    trashPages(store, [seeded.page]); // Seite im Papierkorb: gilt zum Zeitpunkt der Abfrage
    expect(same()).toEqual([]);
    store.undo();
    expect(same().sort()).toEqual(["t1", "t2", "t3", "t4"]);
    if (lazy) expect(store.fullLoads).toBe(0);
  });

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

    // 24.12.2026: Kästchen stehen bei den Aufgaben ohne Datum, keine eigene Gruppe mehr
    const todos = openTodos(store).items;
    const nowMs = Math.max(...todos.map((x) => x.changedMs ?? 0)) + 60_000;
    const l = homeList({ nowMs, todos });
    expect(l.groups.map((g) => [g.id, g.label])).toEqual([["open", "No date"]]);
    expect(l.items.map((i) => [i.key, i.title, i.context, i.pageID, i.canDone])).toEqual([
      ["todo:t5", "Print tickets", "Trip to Vienna", page, true], ["todo:t1", "Book the train", "Trip to Vienna", page, true],
    ]);
  });

  it("eine Liste: ältere Kästchen sind eine Zeile, die aufklappt; frische stehen offen, höchstens acht", () => {
    const day = 86_400_000, nowMs = 400 * day;
    const todo = (n: number, ageDays: number) => ({ rowID: "p", title: "Step " + n, databaseID: "", databaseTitle: "Plan", dueMs: 0, allDay: true, undated: true, todoID: "t" + n, changedMs: nowMs - ageDays * day });
    const task = { rowID: "r1", title: "Call Ana", databaseID: "d", databaseTitle: "Tasks", dueMs: 0, allDay: true, undated: true };
    const todos = [todo(1, 1), todo(2, 13), todo(3, 15), todo(4, 200)];
    const closed = homeList({ nowMs, open: [task], todos, todosTotal: 40 });
    expect(closed.groups.map((g) => g.id)).toEqual(["open"]);
    expect(closed.items.map((i) => [i.key, i.kind, i.title])).toEqual([
      ["open:r1", "due", "Call Ana"], ["todo:t1", "due", "Step 1"], ["todo:t2", "due", "Step 2"], [HOME_MORE_TODOS, "more", "38 more to-dos in pages"],
    ]);
    expect(homeListSummary(closed)).toBe("3 in your list");
    const open = homeList({ nowMs, open: [task], todos, todosTotal: 40, todosOpen: true });
    expect(open.items.map((i) => i.key)).toEqual(["open:r1", "todo:t1", "todo:t2", "todo:t3", "todo:t4", HOME_MORE_TODOS]);
    expect(open.items.at(-1)).toMatchObject({ title: "Show fewer to-dos", context: "Showing 4 of 40", expanded: true, canDone: false });
    // nichts Älteres: keine Zeile zum Aufklappen
    expect(homeList({ nowMs, todos: todos.slice(0, 2) }).items.map((i) => i.key)).toEqual(["todo:t1", "todo:t2"]);
    // ein frischer Import flutet die Liste nicht
    const many = Array.from({ length: 30 }, (_, n) => todo(n, 0));
    const flood = homeList({ nowMs, todos: many, todosTotal: 300 });
    expect(flood.items.length).toBe(9);
    expect(flood.items.at(-1)?.title).toBe("292 more to-dos in pages");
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
