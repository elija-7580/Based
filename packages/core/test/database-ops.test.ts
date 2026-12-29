// BSD-155: Datenbank-Operationen (portiert aus DatabaseOps.swift / RelationIntegrity.swift): je ein Undo-Schritt,
// Reparaturen an Ansichten, Spiegeln und Rollups; Dashboard-Layout; Diagrammdaten; gefilterte Beobachtung.
import { describe, expect, it } from "vitest";
import { fromJSDate } from "../src/query/value.js";
import {
  MemoryPersistence, QueryEngine, WorkspaceStore, keyOf, addDashboardWidget, addOption, addProperty, addRow, addView, calculationOptions,
  calculationText, changeAffects, changePropertyType, chartNumber, chartPoints, conversionLoss, createDatabase, createTaskTracker, dashboardInsert, dependencyProperty, ensureWorkspaceTasks, subtasksProperty, isTaskTracker, setDatabaseTitle, WORKSPACE_TASKS_BLOCK_ID, WORKSPACE_TASKS_DATABASE_ID,
  dashboardMove, dashboardRemove, dashboardSetWidth, databaseDependencies, deleteOption, deleteProperty, deleteView, duplicateProperty,
  duplicateRow, duplicateView, evenWidths, filledCellCount, formatNumber, makeRelationTwoWay, movePropertyInView, moveRowToGroup, moveView, placeProperty,
  propertyNamed, pv, removeDashboardWidget, renameProperty, renamingFormulaReferences, renamingRelatedReferences, setCalculation, setColumnWidth, setColumnWidths,
  setFilter, setPropertyVisible, setRelationTarget, setSorts, setValue, setViewType, valueCase, viewsForBlock, visiblePropertyIDs,
  completionOf, isCompleted, setCompleted, sortByHand, watchDatabase, wouldCreateRollupCycle, type StoreChange, type WireRecord,
} from "../src/index.js";

const stamp = { millis: 1, counter: 0, node: "x" };
const opt = (id: string, name: string, color = "blue") => ({ id, name, color });

function fixture() {
  const records: WireRecord[] = [
    { kind: "block", data: { id: "dbblk", type: "databasePage", parent: "w", sk: "a0", props: { databaseID: "db" }, createdAt: 0, updatedAt: 0, stamp } },
    { kind: "block", data: { id: "pblk", type: "databasePage", parent: "w", sk: "a1", props: { databaseID: "proj" }, createdAt: 0, updatedAt: 0, stamp } },
    {
      kind: "database",
      data: {
        id: "db", blockID: "dbblk", title: "Tasks", createdAt: 0, updatedAt: 0, stamp,
        properties: [
          { id: "title", name: "Name", type: "title" },
          { id: "st", name: "Status", type: "status", options: [opt("todo", "Todo", "gray"), opt("doing", "Doing"), opt("done", "Done", "green")], statusGroups: [{ id: "g", name: "To-do", color: "gray", optionIDs: ["todo", "doing", "done"] }] },
          { id: "est", name: "Estimate", type: "number" },
          { id: "tags", name: "Tags", type: "multiSelect", options: [opt("a", "A"), opt("b", "B")] },
          { id: "f", name: "Double", type: "formula", formula: 'prop("Estimate") * 2' },
          { id: "note", name: "Note", type: "text" },
          { id: "proj", name: "Project", type: "relation", relation: { databaseID: "proj" } },
        ],
      },
    },
    { kind: "database", data: { id: "proj", blockID: "pblk", title: "Projects", createdAt: 0, updatedAt: 0, stamp, properties: [{ id: "title", name: "Name", type: "title" }, { id: "cost", name: "Cost", type: "number" }] } },
    { kind: "view", data: { id: "v1", databaseID: "db", blockID: "dbblk", name: "Table", type: "table", sortKey: "a0", createdAt: 0, updatedAt: 0, stamp } },
    { kind: "view", data: { id: "v2", databaseID: "db", blockID: "dbblk", name: "Board", type: "board", sortKey: "a1", groupBy: { propertyID: "st", hiddenGroups: ["done"] }, createdAt: 0, updatedAt: 0, stamp } },
  ];
  const rows: [string, string, number, string][] = [["r1", "todo", 1, "a"], ["r2", "doing", 3, "b"], ["r3", "done", 5, "a"]];
  rows.forEach(([id, st, est, tag], i) => records.push({
    kind: "block",
    data: { id, type: "page", parent: "d:db", sk: "a" + i, text: id.toUpperCase(), values: { st: pv("status", st), est: pv("number", est), tags: pv("multiSelect", [tag]) }, createdAt: i, updatedAt: i, stamp },
  }));
  records.push({ kind: "block", data: { id: "p1", type: "page", parent: "d:proj", sk: "a0", text: "Alpha", values: { cost: pv("number", 10) }, createdAt: 0, updatedAt: 0, stamp } });
  records.push({ kind: "block", data: { id: "p2", type: "page", parent: "d:proj", sk: "a1", text: "Beta", values: { cost: pv("number", 20) }, createdAt: 0, updatedAt: 0, stamp } });
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(records), node: "n", now: () => 1000 });
  return store;
}
const val = (s: WorkspaceStore, row: string, prop: string) => valueCase(s.blocks.get(row)?.values?.[prop]);

describe("Datenbank anlegen", () => {
  it("createDatabase: Board mit Status-Gruppe ohne leere Zeilen (11.12.2026), ein Undo-Schritt", () => {
    const s = fixture();
    const c = createDatabase(s, { parent: "w", title: "Neu", viewType: "board", inline: false });
    const db = s.databases.get(c.databaseID)!;
    expect(db.properties.map((p) => p.type)).toEqual(["title", "status"]);
    expect(s.views.get(c.viewID)!.groupBy!.propertyID).toBe(db.properties[1]!.id);
    expect(s.blocks.get(c.blockID)!.props!.viewIDs).toEqual([c.viewID]);
    expect(s.children("d:" + c.databaseID)).toHaveLength(0);
    s.undo();
    expect(s.databases.has(c.databaseID)).toBe(false);
  });

  it("createTaskTracker: fünf Status, Priorität, Beginn, Fälligkeit, Projekt, Zuständige; fünf Ansichten; ein Undo-Schritt", () => {
    const s = fixture();
    const c = createTaskTracker(s, { parent: "w" });
    const db = s.databases.get(c.databaseID)!;
    expect(db.title).toBe("Tasks");
    expect(db.properties.map((p) => [p.name, p.type])).toEqual([["Name", "title"], ["Status", "status"], ["Priority", "select"], ["Due", "date"], ["Project", "select"], ["Assignee", "person"], ["Start", "date"], ["Blocked by", "relation"], ["Parent task", "relation"], ["Sub-tasks", "relation"]]);
    const status = db.properties[1]!;
    expect(status.options!.map((o) => o.name)).toEqual(["Not started", "In progress", "In review", "Completed", "Canceled"]);
    expect(status.statusGroups!.map((g) => [g.name, g.optionIDs.map((id) => status.options!.find((o) => o.id === id)!.name)])).toEqual([["To-do", ["Not started"]], ["In progress", ["In progress", "In review"]], ["Complete", ["Completed", "Canceled"]]]);
    expect(db.properties[2]!.options!.map((o) => o.name)).toEqual(["Urgent", "High", "Medium", "Low"]);
    expect(isTaskTracker(s.blocks.get(c.blockID))).toBe(true);
    const views = c.viewIDs.map((id) => s.views.get(id)!);
    expect(views.map((v) => [v.name, v.type])).toEqual([["All tasks", "table"], ["Board", "board"], ["Gantt", "timeline"], ["By project", "board"], ["Calendar", "calendar"]]);
    expect(viewsForBlock(s, c.blockID).map((v) => v.id)).toEqual(c.viewIDs);
    expect(views[0]!.sorts).toEqual([{ propertyID: c.properties.priority, ascending: true }, { propertyID: c.properties.due, ascending: true }]);
    expect(visiblePropertyIDs(views[0]!, db)).not.toContain(c.properties.start);
    expect(views[1]!.groupBy!.propertyID).toBe(c.properties.status);
    expect([views[2]!.datePropertyID, views[2]!.endDatePropertyID]).toEqual([c.properties.start, c.properties.due]);
    expect(views[3]!.groupBy!.propertyID).toBe(c.properties.project);
    expect(views[4]!.datePropertyID).toBe(c.properties.due);
    // Zeilen sortieren nach Priorität in der Reihenfolge der Optionen (Urgent zuerst), nicht nach dem Alphabet
    const [urgent, , , low] = db.properties[2]!.options!;
    const a = addRow(s, c.databaseID)!, b = addRow(s, c.databaseID)!;
    setValue(s, a, c.properties.priority, pv("select", low!.id));
    setValue(s, b, c.properties.priority, pv("select", urgent!.id));
    expect(new QueryEngine(s).run(views[0]!).rows.map((r) => r.id)).toEqual([b, a]);
    // eine neue Aufgabe ist „Not started“; eine vorgegebene Stufe (Board-Spalte) bleibt
    expect(val(s, a, status.id)).toEqual(["status", status.options![0]!.id]);
    const c2 = addRow(s, c.databaseID, { values: { [status.id]: pv("status", status.options![2]!.id) } })!;
    expect(val(s, c2, status.id)).toEqual(["status", status.options![2]!.id]);
    for (let i = 0; i < 6; i++) s.undo();
    expect(s.databases.has(c.databaseID)).toBe(false);
  });

  it("places Assignee after Status only on a new workspace table and preserves later moves", () => {
    const persistence = new MemoryPersistence();
    const open = () => new WorkspaceStore({ persistence, node: "workspace" });
    let s = open();
    const names = (blockID: string, databaseID: string) => {
      const db = s.databases.get(databaseID)!;
      const view = viewsForBlock(s, blockID).find(v => v.name === "All tasks")!;
      return visiblePropertyIDs(view, db).map(id => db.properties.find(p => p.id === id)!.name);
    };
    const local = createTaskTracker(s, { parent: "w" });
    const workspace = ensureWorkspaceTasks(s)!;
    const original = ["Name", "Status", "Priority", "Due", "Project", "Assignee"];
    expect(names(local.blockID, local.databaseID)).toEqual(original);
    expect(names(workspace.blockID, workspace.databaseID)).toEqual(["Name", "Status", "Assignee", "Priority", "Due", "Project"]);
    const view = viewsForBlock(s, workspace.blockID).find(v => v.name === "All tasks")!;
    const person = s.databases.get(workspace.databaseID)!.properties.find(p => p.name === "Assignee")!;
    const ids = s.databases.get(workspace.databaseID)!.properties.slice(0, 6).map(p => p.id);
    const saved = () => s.views.get(view.id)!.properties!.filter(p => p.visible).map(p => p.id);
    s = open();
    expect(saved()).toEqual([ids[0], ids[1], ids[5], ids[2], ids[3], ids[4]]);
    movePropertyInView(s, view.id, person.id, 5);
    s = open();
    expect(ensureWorkspaceTasks(s)?.created).toBe(false);
    expect(saved()).toEqual(ids);
    expect(names(workspace.blockID, workspace.databaseID)).toEqual(original);
  });

  it("ensureWorkspaceTasks: feste Kennungen (zwei Geräte legen dieselben Records an), bleibt beim zweiten Aufruf, wie er ist", () => {
    const a = fixture(), b = fixture();
    const ca = ensureWorkspaceTasks(a)!, cb = ensureWorkspaceTasks(b)!;
    expect(ca).toEqual({ blockID: WORKSPACE_TASKS_BLOCK_ID, databaseID: WORKSPACE_TASKS_DATABASE_ID, created: true });
    expect(cb).toEqual(ca);
    const shape = (s: WorkspaceStore) => JSON.stringify([s.databases.get(ca.databaseID)!.properties, viewsForBlock(s, ca.blockID).map((v) => [v.id, v.name, v.type, v.groupBy, v.datePropertyID, v.endDatePropertyID]), s.blocks.get(ca.blockID)!.props]);
    expect(shape(a)).toBe(shape(b));
    const ids = [...a.databases.get(ca.databaseID)!.properties.flatMap((p) => [p.id, ...(p.options ?? []).map((o) => o.id), ...(p.statusGroups ?? []).map((g) => g.id)]), ...viewsForBlock(a, ca.blockID).map((v) => v.id)].filter((id) => id !== "title");
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^00000000-0000-4000-8000-00007A5C[0-9A-F]{4}$/);
    // Abhängigkeiten: die Relation zeigt auf den Tracker selbst; ein Tracker von vorher bekommt nur diese Spalte dazu
    const dep = dependencyProperty(a.databases.get(ca.databaseID))!;
    expect([dep.name, dep.relation?.databaseID]).toEqual(["Blocked by", ca.databaseID]);
    deleteProperty(a, ca.databaseID, dep.id);
    expect(dependencyProperty(a.databases.get(ca.databaseID))).toBeUndefined();
    const before = viewsForBlock(a, ca.blockID).map((v) => JSON.stringify(v));
    expect(ensureWorkspaceTasks(a)).toEqual({ ...ca, created: false });
    expect(dependencyProperty(a.databases.get(ca.databaseID))?.id).toBe(dep.id);
    expect(viewsForBlock(a, ca.blockID).map((v) => JSON.stringify(v))).toEqual(before);
    // Unteraufgaben: zwei Spalten, aufeinander bezogen; ein Eintrag auf der einen Seite steht auch auf der anderen
    const sub = subtasksProperty(a.databases.get(ca.databaseID))!;
    const parent = a.databases.get(ca.databaseID)!.properties.find((p) => p.id === sub.relation!.syncedPropertyID)!;
    expect([parent.name, parent.relation?.syncedPropertyID]).toEqual(["Parent task", sub.id]);
    const top = addRow(a, ca.databaseID, { title: "Launch" })!;
    const child = addRow(a, ca.databaseID, { title: "Write the post", values: { [parent.id]: pv("relation", [top]) } })!;
    expect(val(a, top, sub.id)).toEqual(["relation", [child]]);
    // dependencyProperty nimmt die Zwei-Wege-Relation nicht als Abhängigkeit
    expect(dependencyProperty(a.databases.get(ca.databaseID))!.name).toBe("Blocked by");
    // Der Nutzer benennt um: ein zweiter Aufruf fasst nichts an
    setDatabaseTitle(a, ca.databaseID, "My work");
    expect(ensureWorkspaceTasks(a)).toEqual({ ...ca, created: false });
    expect(a.databases.get(ca.databaseID)!.title).toBe("My work");
    a.undo();
    a.undo();
    expect(a.blocks.has(ca.blockID)).toBe(true);
  });

  it("ensureWorkspaceTasks: ein leerer Tracker überschreibt nichts, was woanders schon dazukam", () => {
    // Der Server legt den Tracker mit einer Option an; das Gerät öffnet „Tasks“ einen Moment später zum ersten Mal.
    const server = fixture(), app = fixture();
    const { databaseID } = ensureWorkspaceTasks(server)!;
    const project = (s: WorkspaceStore) => s.databases.get(databaseID)!.properties.find((p) => p.name === "Project")!;
    const option = addOption(server, databaseID, project(server).id, "site")!;
    setDatabaseTitle(server, databaseID, "Work");
    ensureWorkspaceTasks(app);
    const [a, b] = [server.exportRecords(), app.exportRecords()];
    server.applyRemote(b);
    app.applyRemote(a);
    for (const s of [server, app]) {
      expect(project(s).options!.map((o) => o.id)).toEqual([option]);
      expect(s.databases.get(databaseID)!.title).toBe("Work");
    }
  });

  it("ensureWorkspaceTasks: nach dem Löschen für immer kommt der Tracker auf beiden Geräten wieder", () => {
    const a = fixture(), b = fixture();
    const { blockID, databaseID } = ensureWorkspaceTasks(a)!;
    b.applyRemote(a.exportRecords());
    a.transact("Delete", (tx) => { for (const r of a.exportRecords()) if (r.kind !== "workspace") tx.remove(keyOf(r.kind, r.data.id)); });
    expect(a.databases.has(databaseID)).toBe(false);
    expect(ensureWorkspaceTasks(a)?.created).toBe(true);
    b.transact("Delete", (tx) => { for (const r of b.exportRecords()) if (r.kind !== "workspace") tx.remove(keyOf(r.kind, r.data.id)); });
    const again = ensureWorkspaceTasks(b)!;
    expect(again.created).toBe(true);
    a.applyRemote(b.exportRecords());
    for (const s of [a, b]) expect([s.blocks.has(blockID), s.databases.get(databaseID)?.properties.length]).toEqual([true, 10]);
  });

  it("ensureWorkspaceTasks in einer Transaktion, die scheitert, bleibt nicht stehen", () => {
    const s = fixture();
    expect(() => s.atomic("x", () => { ensureWorkspaceTasks(s); throw new Error("stop"); })).toThrow("stop");
    expect(s.blocks.has(WORKSPACE_TASKS_BLOCK_ID)).toBe(false);
  });
});

describe("Zeilen", () => {
  it("addRow vergibt ID-Nummern und verlinkt two-way-Relationen, ein Undo-Schritt", () => {
    const s = fixture();
    addProperty(s, "db", "ID", "uniqueID");
    expect(val(s, "r1", s.databases.get("db")!.properties.at(-1)!.id)?.[1]).toBe(1);
    makeRelationTwoWay(s, "db", "proj");
    const mirror = s.databases.get("db")!.properties.find((p) => p.id === "proj")!.relation!.syncedPropertyID!;
    const id = addRow(s, "db", { title: "Neu", values: { proj: pv("relation", ["p1"]) } })!;
    const uid = s.databases.get("db")!.properties.find((p) => p.type === "uniqueID")!.id;
    expect(val(s, id, uid)?.[1]).toBe(4);
    expect(s.databases.get("db")!.nextUniqueID).toBe(5);
    expect(val(s, "p1", mirror)?.[1]).toEqual([id]);
    expect(s.children("d:db").at(-1)).toBe(id);
    s.undo();
    expect(s.blocks.has(id)).toBe(false);
    expect(val(s, "p1", mirror)).toBeUndefined();
  });

  it("addRow mit vorher vergebener Kennung: die Zeile trägt sie; ein zweiter Aufruf legt nichts an", () => {
    const s = fixture();
    expect(addRow(s, "db", { id: "fixed-row", title: "Einmal" })).toBe("fixed-row");
    expect(s.blocks.get("fixed-row")).toMatchObject({ parent: "d:db", text: "Einmal" });
    const before = s.children("d:db").length;
    expect(addRow(s, "db", { id: "fixed-row", title: "Noch einmal" })).toBeUndefined();
    expect(s.children("d:db").length).toBe(before);
    expect(s.blocks.get("fixed-row")!.text).toBe("Einmal");
  });

  it("addRow an Position: vor einer Zeile", () => {
    const s = fixture();
    const id = addRow(s, "db", { position: { before: "r2" } })!;
    expect(s.children("d:db")).toEqual(["r1", id, "r2", "r3"]);
  });

  it("setValue: Titel über setText, leeren mit null, Tippen zusammengefasst", () => {
    const s = fixture();
    setValue(s, "r1", "title", pv("text", "Hallo"));
    expect(s.blocks.get("r1")!.text).toBe("Hallo");
    setValue(s, "r1", "note", pv("text", "a"));
    setValue(s, "r1", "note", pv("text", "ab"));
    expect(val(s, "r1", "note")?.[1]).toBe("ab");
    s.undo();
    expect(val(s, "r1", "note")).toBeUndefined();
    setValue(s, "r1", "est", null);
    expect(s.blocks.get("r1")!.values!.est).toBeUndefined();
  });

  it("duplicateRow legt die Kopie direkt dahinter", () => {
    const s = fixture();
    const id = duplicateRow(s, "r1")!;
    expect(s.children("d:db").slice(0, 2)).toEqual(["r1", id]);
    expect(s.blocks.get(id)!.text).toBe("R1");
  });

  it("moveRowToGroup: Board-Karte wechselt Status und Position in einem Schritt", () => {
    const s = fixture();
    expect(moveRowToGroup(s, "r3", "st", "done", "todo", { before: "r1" })).toBe(true);
    expect(val(s, "r3", "st")?.[1]).toBe("todo");
    expect(s.children("d:db")[0]).toBe("r3");
    s.undo();
    expect(val(s, "r3", "st")?.[1]).toBe("done");
    expect(moveRowToGroup(s, "r1", "tags", "a", "b")).toBe(true);
    expect(val(s, "r1", "tags")?.[1]).toEqual(["b"]);
    expect(moveRowToGroup(s, "r1", "st", "todo", "")).toBe(true);
    expect(s.blocks.get("r1")!.values!.st).toBeUndefined();
    expect(moveRowToGroup(s, "r1", "f", "x", "y")).toBe(false);
  });
});

describe("Properties", () => {
  it("addProperty: eindeutiger Name, sichtbar in der Ansicht nach `after`", () => {
    const s = fixture();
    const id = addProperty(s, "db", "Note", "text", { after: "title", showIn: "v2" })!;
    const db = s.databases.get("db")!;
    expect(db.properties[1]!.id).toBe(id);
    expect(db.properties[1]!.name).toBe("Note 2");
    expect(visiblePropertyIDs(s.views.get("v2")!, db)).toEqual(["title", id]);
    const st = addProperty(s, "db", "Phase", "status")!;
    expect(s.databases.get("db")!.properties.find((p) => p.id === st)!.statusGroups).toHaveLength(3);
  });

  it("renameProperty zieht prop(\"…\") in Formeln mit (ein Undo-Schritt)", () => {
    const s = fixture();
    renameProperty(s, "db", "est", "Punkte");
    expect(s.databases.get("db")!.properties.find((p) => p.id === "f")!.formula).toBe('prop("Punkte") * 2');
    s.undo();
    const db = s.databases.get("db")!;
    expect(db.properties.find((p) => p.id === "est")!.name).toBe("Estimate");
    expect(db.properties.find((p) => p.id === "f")!.formula).toBe('prop("Estimate") * 2');
  });

  it("renamingFormulaReferences/renamingRelatedReferences", () => {
    expect(renamingFormulaReferences('prop("A") + x.prop("A") + prop( "A" )', "A", 'B"')).toBe('prop("B\\"") + x.prop("A") + prop("B\\"")');
    expect(renamingRelatedReferences('prop("Rel").map(current.prop("Cost")).sum() + prop("Cost")', new Set(["Rel"]), "Cost", "Preis"))
      .toBe('prop("Rel").map(current.prop("Preis")).sum() + prop("Cost")');
  });

  it("deleteProperty räumt Ansichten (Sortierung, Filter, Gruppe, Berechnung) auf", () => {
    const s = fixture();
    setSorts(s, "v1", [{ propertyID: "st", ascending: true }, { propertyID: "est", ascending: false }]);
    setFilter(s, "v1", { combinator: "and", items: [{ condition: { _0: { id: "c", propertyID: "st", op: "equals", value: { options: { _0: ["todo"] } } } } }] });
    setCalculation(s, "v1", "st", "countAll");
    expect(filledCellCount(s, "db", "st")).toBe(3);
    deleteProperty(s, "db", "st");
    const v1 = s.views.get("v1")!, v2 = s.views.get("v2")!;
    expect(v1.sorts).toEqual([{ propertyID: "est", ascending: false }]);
    expect(v1.filter?.items).toEqual([]);
    expect(v1.calculations).toEqual({});
    expect(v2.groupBy).toBeUndefined();
    expect(s.blocks.get("r1")!.values!.st).toBeUndefined();
    deleteProperty(s, "db", "title");
    expect(s.databases.get("db")!.properties[0]!.id).toBe("title");
  });

  it("duplicateProperty kopiert Werte", () => {
    const s = fixture();
    const id = duplicateProperty(s, "db", "est")!;
    expect(s.databases.get("db")!.properties.find((p) => p.id === id)!.name).toBe("Estimate 2");
    expect(val(s, "r2", id)?.[1]).toBe(3);
  });

  it("changePropertyType wandelt Werte um; conversionLoss warnt vorher", () => {
    const s = fixture();
    setValue(s, "r1", "note", pv("text", "12"));
    setValue(s, "r2", "note", pv("text", "viel"));
    expect(conversionLoss(s, "db", "note", "number")).toBe(1);
    changePropertyType(s, "db", "note", "number");
    expect(val(s, "r1", "note")?.[1]).toBe(12);
    expect(s.blocks.get("r2")!.values!.note).toBeUndefined();
    s.undo();
    expect(val(s, "r2", "note")?.[1]).toBe("viel");
    changePropertyType(s, "db", "note", "select");
    const p = s.databases.get("db")!.properties.find((x) => x.id === "note")!;
    expect(p.options!.map((o) => o.name)).toEqual(["12", "viel"]);
  });

  it("Relation: two-way, Zielwechsel räumt Spiegel und Werte auf", () => {
    const s = fixture();
    setValue(s, "r1", "proj", pv("relation", ["p1", "p2"]));
    const m = makeRelationTwoWay(s, "db", "proj")!;
    expect(s.databases.get("proj")!.properties.find((p) => p.id === m)!.name).toBe("Related to Tasks");
    expect(val(s, "p2", m)?.[1]).toEqual(["r1"]);
    setRelationTarget(s, "db", "proj", "db");
    expect(s.databases.get("proj")!.properties.some((p) => p.id === m)).toBe(false);
    expect(s.blocks.get("r1")!.values!.proj).toBeUndefined();
    expect(s.databases.get("db")!.properties.find((p) => p.id === "proj")!.relation).toEqual({ databaseID: "db" });
  });

  it("wouldCreateRollupCycle erkennt Rollups, die sich selbst lesen", () => {
    const s = fixture();
    const m = makeRelationTwoWay(s, "db", "proj")!;
    const back = addProperty(s, "proj", "Sum", "rollup")!;
    s.transact("cfg", (tx) => {
      const d = structuredClone(s.databases.get("proj")!);
      d.properties.find((p) => p.id === back)!.rollup = { relationPropertyID: m, targetPropertyID: "est", function: "sum" };
      tx.put({ kind: "database", data: d });
    });
    const roll = addProperty(s, "db", "Kosten", "rollup")!;
    expect(wouldCreateRollupCycle(s, "db", roll, "proj", "cost")).toBe(false);
    expect(wouldCreateRollupCycle(s, "proj", back, m, "f")).toBe(false);
    s.transact("cfg2", (tx) => {
      const d = structuredClone(s.databases.get("db")!);
      d.properties.find((p) => p.id === roll)!.rollup = { relationPropertyID: "proj", targetPropertyID: back, function: "sum" };
      tx.put({ kind: "database", data: d });
    });
    expect(wouldCreateRollupCycle(s, "proj", back, m, roll)).toBe(true);
  });

  it("Optionen: anlegen (Status-Gruppe), löschen bereinigt Werte, Filter und Gruppen", () => {
    const s = fixture();
    expect(addOption(s, "db", "st", "doing")).toBe("doing");
    const id = addOption(s, "db", "st", "Blocked")!;
    expect(s.databases.get("db")!.properties.find((p) => p.id === "st")!.statusGroups![0]!.optionIDs).toContain(id);
    setFilter(s, "v2", { combinator: "and", items: [{ condition: { _0: { id: "c", propertyID: "st", op: "equals", value: { options: { _0: ["done"] } } } } }] });
    deleteOption(s, "db", "st", "done");
    expect(s.blocks.get("r3")!.values!.st).toBeUndefined();
    const v2 = s.views.get("v2")!;
    expect(v2.groupBy!.hiddenGroups).toEqual([]);
    const cond = (v2.filter!.items[0] as { condition: { _0: { value?: unknown } } }).condition._0;
    expect(cond.value).toBeUndefined();
  });
});

describe("Ansichten", () => {
  it("neue Liste, Board und Galerie zeigen die wichtigsten Felder, die Tabelle bleibt ohne Vorgabe", () => {
    const s = fixture();
    const db = s.databases.get("db")!;
    const shown = (type: string) => {
      const v = s.views.get(addView(s, "dbblk", type)!)!;
      return { v, types: visiblePropertyIDs(v, db).map((id) => db.properties.find((p) => p.id === id)!.type) };
    };
    for (const type of ["list", "board", "gallery"]) {
      const { v, types } = shown(type);
      expect(types[0]).toBe("title");
      expect(types.length).toBeLessThanOrEqual(4);
      expect(types.slice(1).every((t) => ["status", "select", "person", "date", "multiSelect"].includes(t))).toBe(true);
      expect(visiblePropertyIDs(v, db)).not.toContain(v.groupBy?.propertyID ?? "-");
    }
    expect(s.views.get(addView(s, "dbblk", "table")!)!.properties).toBeUndefined();
  });

  it("addView legt fehlende Properties an; Tabs nach sortKey; deleteView behält die letzte", () => {
    const s = fixture();
    const cal = addView(s, "dbblk", "calendar")!;
    expect(s.views.get(cal)!.datePropertyID).toBeDefined();
    expect(s.databases.get("db")!.properties.at(-1)!.type).toBe("date");
    expect(viewsForBlock(s, "dbblk").map((v) => v.id)).toEqual(["v1", "v2", cal]);
    moveView(s, cal, "v1");
    expect(viewsForBlock(s, "dbblk").map((v) => v.id)).toEqual([cal, "v1", "v2"]);
    const dup = duplicateView(s, "v1")!;
    expect(viewsForBlock(s, "dbblk").map((v) => v.id)).toEqual([cal, "v1", dup, "v2"]);
    expect(s.views.get(dup)!.name).toBe("Table (1)");
    for (const v of [cal, "v1", dup]) deleteView(s, v);
    expect(viewsForBlock(s, "dbblk").map((v) => v.id)).toEqual(["v2"]);
    deleteView(s, "v2");
    expect(s.views.has("v2")).toBe(true);
  });

  it("setViewType ergänzt Vorgaben des neuen Layouts", () => {
    const s = fixture();
    setViewType(s, "v1", "board");
    expect(s.views.get("v1")!.groupBy).toEqual({ propertyID: "st" });
    setViewType(s, "v1", "chart");
    expect(s.views.get("v1")!.chart!.xPropertyID).toBe("st");
  });

  it("Properties zeigen/verstecken/verschieben und Spaltenbreite", () => {
    const s = fixture();
    const db = () => s.databases.get("db")!;
    expect(visiblePropertyIDs(s.views.get("v1")!, db())).toEqual(["title", "st", "est", "tags", "f", "note", "proj"]);
    setPropertyVisible(s, "v1", "est", false);
    expect(visiblePropertyIDs(s.views.get("v1")!, db())).not.toContain("est");
    movePropertyInView(s, "v1", "note", 1);
    expect(visiblePropertyIDs(s.views.get("v1")!, db()).slice(0, 2)).toEqual(["title", "note"]);
    setColumnWidth(s, "v1", "note", 240);
    setColumnWidth(s, "v1", "note", 260);
    expect(s.views.get("v1")!.properties!.find((p) => p.id === "note")!.width).toBe(260);
    s.undo();
    expect(s.views.get("v1")!.properties!.find((p) => p.id === "note")!.width).toBeUndefined();
    // mehrere Breiten in einem Schritt (Tabelle, die die Breite füllt, hält beim ersten Ziehen alle fest): ein Undo
    setColumnWidths(s, "v1", { title: 400, note: 300 });
    expect(s.views.get("v1")!.properties!.filter((p) => p.width).map((p) => [p.id, p.width])).toEqual([["title", 400], ["note", 300]]);
    expect(s.views.get("v1")!.properties!.find((p) => p.id === "est")!.visible).toBe(false);
    s.undo();
    expect(s.views.get("v1")!.properties!.some((p) => p.width)).toBe(false);
    // Board zeigt neue Properties nicht automatisch
    expect(visiblePropertyIDs(s.views.get("v2")!, db())).toEqual(["title"]);
  });

  it("Dashboard: neue Dashboard-Ansicht mit Widgets, hinzufügen/entfernen", () => {
    const s = fixture();
    const dash = addView(s, "dbblk", "dashboard")!;
    const d = s.views.get(dash)!;
    expect(d.dashboard!.rows.map((r) => r.widgets.length)).toEqual([2, 1]);
    expect(viewsForBlock(s, "dbblk").map((v) => v.id)).toEqual(["v1", "v2", dash]);
    const w = addDashboardWidget(s, dash, "board", { rowIndex: 1, newRow: false })!;
    expect(s.views.get(dash)!.dashboard!.rows[1]!.widgets.map((x) => x.width)).toEqual([6, 6]);
    removeDashboardWidget(s, dash, w);
    expect(s.views.has(w)).toBe(false);
    expect(s.views.get(dash)!.dashboard!.rows[1]!.widgets.map((x) => x.width)).toEqual([12]);
    const widgets = d.dashboard!.rows.flatMap((r) => r.widgets.map((x) => x.viewID));
    deleteView(s, dash);
    for (const x of widgets) expect(s.views.has(x)).toBe(false);
  });

  it("Dashboard-Layout (rein): einfügen, Breite, verschieben", () => {
    expect(evenWidths(5)).toEqual([3, 3, 2, 2, 2]);
    let c = dashboardInsert({ rows: [] }, "a", undefined, true);
    c = dashboardInsert(c, "b", 0, false);
    c = dashboardInsert(c, "c", 0, false);
    expect(c.rows[0]!.widgets.map((w) => w.width)).toEqual([4, 4, 4]);
    c = dashboardSetWidth(c, "a", 6);
    expect(c.rows[0]!.widgets.map((w) => w.width)).toEqual([6, 2, 4]);
    c = dashboardMove(c, "c", 1, undefined, true);
    expect(c.rows.map((r) => r.widgets.map((w) => w.viewID))).toEqual([["a", "b"], ["c"]]);
    c = dashboardMove(c, "a", 0, 2);
    expect(c.rows[0]!.widgets.map((w) => w.viewID)).toEqual(["b", "a"]);
    c = dashboardRemove(c, "c");
    expect(c.rows).toHaveLength(1);
  });
});

describe("Diagramm, Berechnungen, Anzeige", () => {
  it("chartPoints nach Status (Options-Reihenfolge), Summe und Limit", () => {
    const s = fixture();
    const e = new QueryEngine(s);
    const db = s.databases.get("db")!;
    const rows = e.run(s.views.get("v1")!).rows;
    const base = { kind: "bar", aggregate: "count", dateBucket: "month", showLegend: true, showValues: true, sortByValue: false };
    expect(chartPoints(e, rows, db, { ...base, xPropertyID: "st" }).map((p) => [p.label, p.value])).toEqual([["Todo", 1], ["Doing", 1], ["Done", 1]]);
    expect(chartPoints(e, rows, db, { ...base, xPropertyID: "tags", yPropertyID: "est", aggregate: "sum" }).map((p) => [p.label, p.value])).toEqual([["A", 6], ["B", 3]]);
    expect(chartPoints(e, rows, db, { ...base, xPropertyID: "est", sortByValue: true, limit: 1 }).map((p) => p.label)).toEqual(["1", "Other"]);
    // Eine Zeile mit mehreren Optionen steht hinter „Other“ einmal, und „é“ ist „é“, wie auch immer es geschrieben ist.
    const [one, two] = rows as [typeof rows[0], typeof rows[0]];
    const tagged = { ...one!, values: { ...one!.values, tags: pv("multiSelect", ["x", "y", "z"]) } };
    expect(chartPoints(e, [tagged], db, { ...base, xPropertyID: "tags", limit: 1 }).at(-1)).toMatchObject({ label: "Other", value: 2, rowIDs: [tagged.id] });
    const named = [{ ...one!, values: { note: pv("text", "Caf\u00e9") } }, { ...two!, values: { note: pv("text", "Cafe\u0301") } }];
    expect(chartPoints(e, named, db, { ...base, xPropertyID: "note" }).map((p) => p.value)).toEqual([2]);
    // „Other“ rechnet mit den Zeilen der restlichen Gruppen, nicht mit der Summe ihrer Werte.
    const spread = rows.map((r, i) => ({ ...r, values: { note: pv("text", "abc"[i]!), est: pv("number", [1, 10, 30][i]!) } }));
    for (const [aggregate, value] of [["average", 20], ["median", 20], ["min", 10], ["max", 30], ["sum", 40], ["count", 2]] as const)
      expect(chartPoints(new QueryEngine(s), spread, db, { ...base, xPropertyID: "note", yPropertyID: "est", aggregate, limit: 1 }).at(-1), aggregate).toMatchObject({ label: "Other", value });
    // Dieselbe Woche in zwei Jahren ist unterscheidbar; in einem Jahr bleibt die Beschriftung kurz (S8-008).
    const due = (iso: string, id: string) => ({ ...rows[0]!, id, values: { when: pv("date", { start: fromJSDate(new Date(iso)), includeTime: false } as never) } });
    const dated = { ...db, properties: [...db.properties.filter((p) => p.id !== "when"), { id: "when", name: "When", type: "date" } as never] };
    const weeks = (...iso: string[]) => chartPoints(e, iso.map((d, i) => due(d, "w" + i)), dated, { ...base, xPropertyID: "when", dateBucket: "week" }).map((p) => p.label);
    expect(weeks("2020-01-06T12:00:00", "2025-01-06T12:00:00")).toEqual(["Wk 6 Jan 2020", "Wk 6 Jan 2025"]);
    expect(weeks("2025-01-06T12:00:00")).toEqual(["Wk 6 Jan"]);
    // Gibt es die gewählte Spalte nicht mehr, zählen Balken und Einzelzahl beide die Zeilen.
    expect(chartPoints(e, rows, db, { ...base, yPropertyID: "gone", aggregate: "average" }).map((p) => p.value)).toEqual([3]);
    expect(chartNumber(e, rows, db, { ...base, kind: "number" })).toBe(3);
    expect(chartNumber(e, rows, db, { ...base, kind: "number", yPropertyID: "f", aggregate: "average" })).toBe(6);
  });

  it("calculationText und Zahlformate", () => {
    const s = fixture();
    const e = new QueryEngine(s);
    const db = s.databases.get("db")!;
    const rows = e.run(s.views.get("v1")!).rows;
    const est = db.properties.find((p) => p.id === "est")!;
    expect(calculationText(e, "sum", est, rows, db)).toBe("9");
    expect(calculationText(e, "percentNotEmpty", db.properties.find((p) => p.id === "note")!, rows, db)).toBe("0%");
    expect(calculationText(e, "none", est, rows, db)).toBeUndefined();
    expect(calculationOptions("checkbox")).toContain("percentChecked");
    expect(formatNumber(1234.5, "dollar")).toBe("$1,234.50");
    expect(formatNumber(-3, "euro")).toBe("-€3.00");
    expect(formatNumber(1234.567, "numberWithCommas")).toBe("1,234.57");
    // BSD-564: gespeichert ist der Anteil, gezeigt wird Prozent (wie Notion)
    expect(formatNumber(0.125, "percent")).toBe("12.5%");
    expect(formatNumber(0.07, "percent")).toBe("7%");
    expect(formatNumber(1, "percent")).toBe("100%");
    expect(formatNumber(1500, "yen")).toBe("¥1,500");
  });
});

describe("Spalten und neue Zeilen in einer Ansicht (22.12.2026)", () => {
  const setup = () => {
    const s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "columns" });
    const made = createDatabase(s, { parent: "w", title: "Orders", sampleRows: 0 });
    const a = addProperty(s, made.databaseID, "A", "number")!, b = addProperty(s, made.databaseID, "B", "text")!, c = addProperty(s, made.databaseID, "C", "text")!;
    const view = () => viewsForBlock(s, made.blockID)[0]!;
    return { s, db: made.databaseID, a, b, c, view, shown: () => visiblePropertyIDs(view(), s.databases.get(made.databaseID)!) };
  };

  it("places a column next to another one, past hidden columns, in one undo step", () => {
    const { s, a, b, c, view, shown } = setup();
    setPropertyVisible(s, view().id, b, false);
    const before = shown();
    expect(placeProperty(s, view(), c, { before: a })).toBe(true);
    expect(shown().indexOf(c)).toBe(shown().indexOf(a) - 1);
    expect(shown()).not.toContain(b);
    expect(placeProperty(s, view(), c, { before: a })).toBe(false);
    s.undo();
    expect(shown()).toEqual(before);
  });

  it("keeps a row created under a filter until it matched once or the filter changes", () => {
    const { s, db, a, view } = setup();
    const filter = (min: number) => ({ combinator: "and", items: [{ condition: { _0: { propertyID: a, op: "greater", value: { number: { _0: min } } } } }] }) as never;
    setFilter(s, view().id, filter(5));
    const engine = new QueryEngine(s);
    const ids = () => (engine.reset(), engine.run(view())).rows.map((r) => r.id);
    const row = addRow(s, db)!, other = addRow(s, db)!;
    expect(ids()).toEqual([]);
    engine.keep(view(), row);
    expect(ids()).toEqual([row]);
    setValue(s, row, a, pv("number", 9));
    expect(ids()).toEqual([row]);
    setValue(s, row, a, pv("number", 1));
    expect(ids()).toEqual([]);
    engine.keep(view(), other);
    expect(ids()).toEqual([other]);
    setFilter(s, view().id, filter(6));
    expect(ids()).toEqual([]);
  });
});

describe("Gefilterte Beobachtung", () => {
  it("nur Änderungen der eigenen (oder verknüpften) Datenbank lösen aus", () => {
    const s = fixture();
    expect([...databaseDependencies(s, "db")].sort()).toEqual(["db", "proj"]);
    expect([...databaseDependencies(s, "proj")]).toEqual(["proj"]);
    const seen: StoreChange[] = [];
    const stop = watchDatabase(s, "proj", (c) => seen.push(c));
    setValue(s, "r1", "est", pv("number", 9)); // andere Datenbank
    expect(seen).toHaveLength(0);
    setValue(s, "p1", "cost", pv("number", 11));
    expect(seen).toHaveLength(1);
    s.transact("Seite", (tx) => tx.put({ kind: "block", data: { id: "x", type: "page", parent: "w", sk: "b0", createdAt: 0, updatedAt: 0 } }));
    expect(seen).toHaveLength(1);
    stop();
    const deps = databaseDependencies(s, "db");
    expect(changeAffects(s, deps, { keys: ["block:p2"], origin: "remote" })).toBe(true);
    expect(changeAffects(s, deps, { keys: ["block:x", "workspace:workspace"], origin: "local" })).toBe(false);
    expect(changeAffects(s, deps, { keys: ["view:v2"], origin: "local" })).toBe(true);
  });

  it("der Inhalt einer Zeile zählt nur, wenn eine Ansicht ihn zeigt", () => {
    const s = fixture(), deps = databaseDependencies(s, "proj");
    s.transact("Inhalt", (tx) => tx.put({ kind: "block", data: { id: "in", type: "text", parent: "b:p1", sk: "a0", text: "x", createdAt: 0, updatedAt: 0 } }));
    const change: StoreChange = { keys: ["block:in"], origin: "remote" };
    expect(changeAffects(s, deps, change)).toBe(false);
    s.transact("Galerie", (tx) => tx.put({ kind: "view", data: { ...structuredClone([...s.views.values()][0]!), id: "gallery", databaseID: "proj", type: "gallery" } }));
    expect(changeAffects(s, deps, change)).toBe(true);
  });
});

describe("Erledigen und von Hand sortieren (Telefon, 22.12.2026)", () => {
  it("completionOf: die letzte Statusgruppe heißt erledigt, ohne Gruppen gibt es kein Erledigt", () => {
    const s = fixture();
    expect(completionOf(s.databases.get("db"))).toBeUndefined();
    expect(completionOf(s.databases.get("proj"))).toBeUndefined();
    const tasks = createTaskTracker(s, { parent: "w" });
    const db = s.databases.get(tasks.databaseID)!, c = completionOf(db)!;
    expect(c.doneIDs).toEqual(c.property.statusGroups!.at(-1)!.optionIDs);
    const row = addRow(s, db.id, {})!;
    const id = typeof row === "string" ? row : (row as { id: string }).id;
    setCompleted(s, id, c, true);
    expect(isCompleted(s.blocks.get(id)!, c)).toBe(true);
    s.undo();
    expect(isCompleted(s.blocks.get(id)!, c)).toBe(false);
    setCompleted(s, id, c, true);
    setCompleted(s, id, c, false);
    expect(val(s, id, c.property.id)).toEqual(["status", c.open]);
  });
  it("sortByHand: behält die sichtbare Reihenfolge, entfernt die Sortierung, ein Undo-Schritt", () => {
    const s = fixture();
    setSorts(s, "v1", [{ propertyID: "est", direction: "descending" }] as never);
    const before = s.views.get("v1")!.sorts;
    sortByHand(s, "v1", ["r3", "r2", "r1"]);
    expect(s.children("d:db")).toEqual(["r3", "r2", "r1"]);
    expect(s.views.get("v1")!.sorts ?? []).toEqual([]);
    // die mittlere Zeile stand schon richtig und wird nicht geschrieben
    expect(s.blocks.get("r2")!.sk).toBe("a1");
    s.undo();
    expect(s.children("d:db")).toEqual(["r1", "r2", "r3"]);
    expect(s.views.get("v1")!.sorts).toEqual(before);
  });
});

it("liest auch unbekannte Fälle und behält false, die Zahl 0 und leeren Text", () => {
  expect(valueCase(pv("future", false))).toEqual(["future", false]);
  expect(valueCase(pv("number", 0))).toEqual(["number", 0]);
  expect(valueCase(pv("text", ""))).toEqual(["text", ""]);
  expect(valueCase(undefined)).toBeUndefined();
  expect(valueCase({ ...pv("number", 1), ...pv("text", "z") })).toBeUndefined();
  const store = fixture();
  expect(propertyNamed(store.databases.get("db")!, "eSTIMATE")?.id).toBe("est");
});
