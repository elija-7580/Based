// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erneuter Import: was an einer importierten Datenbank in Based dazukam oder geändert wurde, bleibt; Unverändertes folgt
// der Quelle; Unverändertes, das in der Quelle fehlt, geht. Alle Daten sind erfunden.
import { describe, expect, it } from "vitest";
import {
  addDashboardWidget, addOption, addProperty, addRow, addView, changePropertyType, commitImport, createLinkedView, dashboardWidgetIDs, deleteOption, deleteProperty, deleteView,
  ImportBuilder, makeBlock, MemoryPersistence, moveView, renameProperty, renameView, setDatabaseTitle, setPropertyVisible, setValue, setViewType,
  updateProperty, updateView, viewsForBlock, WorkspaceStore,
} from "../src/index.js";
import { notionPropertyID } from "../src/interop/notion-api/mapper.js";
import type { Database, DatabaseView, PropertySchema, PropertyValue } from "../src/index.js";

const C = "10000000-0000-4000-8000-000000000001", D = "20000000-0000-4000-8000-000000000001";
const V = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const R = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const T = 784_000_000;
const stamp = { millis: 0, counter: 0, node: "" };
const ZOO = [{ id: "o1", name: "Otter", color: "blue" }, { id: "o2", name: "Heron", color: "red" }];

interface Src {
  db: string;
  title: string;
  props: PropertySchema[];
  views: Partial<DatabaseView>[];
  rows: { id: string; title: string; values?: Record<string, PropertyValue> }[];
  next?: number;
}
const source = (o: Partial<Src> = {}): Src => ({
  db: D, title: "Animals",
  props: [{ id: "title", name: "Name", type: "title" }, { id: "kind", name: "Kind", type: "select", options: structuredClone(ZOO) }, { id: "note", name: "Note", type: "text" }, { id: "legs", name: "Legs", type: "number" }],
  views: [{ id: V(1), name: "All", type: "table", sortKey: "a0" }, { id: V(2), name: "By kind", type: "board", sortKey: "a1", groupBy: { propertyID: "kind" } }],
  rows: [{ id: R(1), title: "Ottilie", values: { kind: { select: { _0: "o1" } }, note: { text: { _0: "swims" } } } as Record<string, PropertyValue> }, { id: R(2), title: "Hera", values: { kind: { select: { _0: "o2" } } } as Record<string, PropertyValue> }],
  ...o,
});

function run(store: WorkspaceStore, s: Src) {
  const b = new ImportBuilder({ now: () => T });
  const tabs = s.views.filter((v) => v.widgetOf === undefined).map((v) => v.id!);
  b.add(makeBlock({ id: C, type: "databasePage", parent: "w", text: s.title, props: { databaseID: s.db, viewIDs: tabs }, createdAt: T }, T), true);
  const db: Database = { id: s.db, blockID: C, title: s.title, properties: structuredClone(s.props), createdAt: T, updatedAt: T, stamp };
  if (s.next !== undefined) db.nextUniqueID = s.next;
  b.addDatabase(db);
  for (const v of s.views) b.addView({ databaseID: s.db, blockID: C, createdAt: T, updatedAt: T, stamp, ...structuredClone(v) } as DatabaseView);
  for (const r of s.rows) b.append("page", "d:" + s.db, { id: r.id, text: r.title, values: structuredClone(r.values), createdAt: T });
  b.markComplete("d:" + s.db);
  b.markProven({ database: s.db, rows: s.rows.length, byID: true });
  return commitImport(store, b);
}

/** Wie ein Import vor dieser Änderung: ohne die neuen Merkfelder. */
function forgetMarks(store: WorkspaceStore) {
  store.transact("strip", (tx) => {
    for (const d of [...store.databases.values()]) { const x = structuredClone(d) as Record<string, unknown>; delete x.importedSchema; tx.put({ kind: "database", data: x as unknown as Database }); }
    for (const v of [...store.views.values()]) { const x = structuredClone(v) as Record<string, unknown>; delete x.importFingerprint; tx.put({ kind: "view", data: x as unknown as DatabaseView }); }
    tx.update(C, (b) => { delete (b as Record<string, unknown>).importViews; });
  });
}

describe.each([false, true])("erneuter Import einer Datenbank (Spalten als Records: %s)", (propertyRecords) => {
  const fresh = () => new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t", propertyRecords });
  const names = (s: WorkspaceStore, db = D) => s.databases.get(db)!.properties.map((p) => p.name);
  const prop = (s: WorkspaceStore, id: string, db = D) => s.databases.get(db)!.properties.find((p) => p.id === id);
  const tabs = (s: WorkspaceStore) => viewsForBlock(s, C).map((v) => v.name);
  const linked = (s: WorkspaceStore) => [...s.blocks.get(C)!.props!.viewIDs!].sort();
  const first = (o: Partial<Src> = {}) => { const s = fresh(); run(s, source(o)); return s; };

  it("Kalender mit neuer Datumsspalte, umbenannte Ansicht und eigene Werte bleiben; der Rest folgt der Quelle", () => {
    const s = first();
    const cal = addView(s, C, "calendar", "Visits")!;
    const date = s.views.get(cal)!.datePropertyID!;
    renameView(s, V(1), "Everything");
    const r = run(s, source({ title: "Zoo", views: [{ id: V(1), name: "All", type: "table", sortKey: "a0" }, { id: V(2), name: "Kinds", type: "board", sortKey: "a1", groupBy: { propertyID: "kind" } }] }));
    expect(tabs(s)).toEqual(["Everything", "Kinds", "Visits"]);
    expect(prop(s, date)).toMatchObject({ name: "Date", type: "date" });
    expect(linked(s)).toEqual([V(1), V(2), cal].sort());
    // Nur Ansichten kamen dazu: Titel von Datenbank und Block folgen weiter der Quelle.
    expect([s.databases.get(D)!.title, s.blocks.get(C)!.text]).toEqual(["Zoo", "Zoo"]);
    expect([r.keptLocalChanges, r.keptLocalAdditions]).toEqual([1, 2]);
    // und noch einmal
    run(s, source());
    expect(tabs(s)).toEqual(["Everything", "By kind", "Visits"]);
    expect(prop(s, date)).toBeDefined();
  });

  it("ohne eigene Änderungen: Quelle gilt ganz, Verschwundenes geht, nichts wird als behalten gemeldet", () => {
    const s = first();
    const next = source();
    next.props = [next.props[0]!, { id: "legs", name: "Leg count", type: "number" }, next.props[1]!, { id: "new", name: "New", type: "checkbox" }];
    next.views = [{ id: V(3), name: "Gallery", type: "gallery", sortKey: "a0" }, { id: V(1), name: "All", type: "table", sortKey: "a1" }];
    const r = run(s, next);
    expect(names(s)).toEqual(["Name", "Leg count", "Kind", "New"]);
    expect(tabs(s)).toEqual(["Gallery", "All"]);
    expect(linked(s)).toEqual([V(1), V(3)]);
    expect([r.keptLocalChanges, r.keptLocalAdditions]).toEqual([0, 0]);
  });

  it("umbenannte Spalte behält ihren Namen, neue Optionen und Farben der Quelle kommen trotzdem", () => {
    const s = first();
    renameProperty(s, D, "kind", "Species");
    const own = addOption(s, D, "kind", "Badger")!;
    const next = source();
    next.props[1]!.options = [{ id: "o1", name: "Otter", color: "green" }, { id: "o3", name: "Mole", color: "gray" }, { id: "o2", name: "Heron", color: "red" }];
    run(s, next);
    expect(prop(s, "kind")!.name).toBe("Species");
    expect(prop(s, "kind")!.options!.map((o) => o.id)).toEqual(["o1", "o3", "o2", own]);
    expect(prop(s, "kind")!.options![0]!.color).toBe("green");
    // Gelöschte Option bleibt gelöscht, solange keine Zeile der Quelle sie braucht.
    const t = first({ rows: [] });
    deleteOption(t, D, "kind", "o2");
    run(t, source({ rows: [] }));
    expect(prop(t, "kind")!.options!.map((o) => o.id)).toEqual(["o1"]);
    run(t, source());
    expect(prop(t, "kind")!.options!.map((o) => o.id)).toEqual(["o1", "o2"]);
  });

  it("eigene Reihenfolge der Spalten bleibt, neue Spalten der Quelle reihen sich ein", () => {
    const s = first();
    s.transact("order", (tx) => { const d = structuredClone(s.databases.get(D)!); d.properties = ["title", "legs", "kind", "note"].map((id) => d.properties.find((p) => p.id === id)!); tx.put({ kind: "database", data: d }); });
    const next = source();
    next.props.splice(2, 0, { id: "new", name: "New", type: "text" });
    run(s, next);
    expect(names(s)).toEqual(["Name", "Legs", "Kind", "New", "Note"]);
  });

  it("ausgeblendete Spalte und anderes Layout bleiben", () => {
    const s = first();
    setPropertyVisible(s, V(1), "note", false);
    setViewType(s, V(2), "list");
    run(s, source());
    expect(s.views.get(V(1))!.properties!.find((p) => p.id === "note")!.visible).toBe(false);
    expect(s.views.get(V(2))!.type).toBe("list");
  });

  it("anderer Spaltentyp bleibt; neue Zeilen der Quelle werden umgewandelt", () => {
    const s = first();
    changePropertyType(s, D, "note", "multiSelect");
    const next = source();
    next.rows.push({ id: R(3), title: "Neu", values: { note: { text: { _0: "swims, dives" } } } as unknown as Record<string, PropertyValue> });
    run(s, next);
    run(s, next);
    const p = prop(s, "note")!;
    expect(p.type).toBe("multiSelect");
    const ids = (s.blocks.get(R(3))!.values!.note as unknown as { multiSelect: { _0: string[] } }).multiSelect._0;
    expect(ids.map((id) => p.options!.find((o) => o.id === id)!.name)).toEqual(["swims", "dives"]);
    expect(p.options).toHaveLength(2);
  });

  it("gelöschte Spalten und Ansichten kommen nicht zurück", () => {
    const s = first();
    deleteProperty(s, D, "legs");
    deleteView(s, V(2));
    const next = source({ views: [...source().views, { id: V(3), name: "Third", type: "table", sortKey: "a2", properties: [{ id: "title", visible: true }, { id: "legs", visible: true }] }] });
    next.rows.push({ id: R(3), title: "Neu", values: { legs: { number: { _0: 4 } } } as unknown as Record<string, PropertyValue> });
    run(s, next);
    expect(names(s)).toEqual(["Name", "Kind", "Note"]);
    expect(tabs(s)).toEqual(["All", "Third"]);
    expect(s.views.get(V(3))!.properties).toEqual([{ id: "title", visible: true }]);
    expect(s.blocks.get(R(3))!.values?.legs).toBeUndefined();
    expect(linked(s)).toEqual([V(1), V(3)]);
  });

  it("verschwundene Spalten und Optionen bleiben, wenn eine in Based geänderte Zeile oder eigene Ansicht sie braucht", () => {
    const s = first();
    setValue(s, R(2), "legs", { number: { _0: 2 } } as unknown as PropertyValue);
    const next = source();
    next.props = [next.props[0]!, { ...next.props[1]!, options: [ZOO[0]!] }];
    next.rows = [next.rows[0]!];
    run(s, next);
    expect(names(s)).toEqual(["Name", "Kind", "Legs"]); // „Note“ braucht niemand mehr
    expect(prop(s, "kind")!.options!.map((o) => o.name)).toEqual(["Otter", "Heron"]);

    const t = first({ props: [...source().props, { id: "due", name: "Due", type: "date" }] });
    const cal = addView(t, C, "calendar")!;
    expect(t.views.get(cal)!.datePropertyID).toBe("due");
    run(t, source());
    expect(names(t)).toContain("Due");
  });

  it("Reihenfolge der Ansichten: verschobene bleiben, neue kommen ohne doppelten Schlüssel dazu", () => {
    const s = first();
    moveView(s, V(2), V(1));
    const own = addView(s, C, "table", "Mine")!;
    run(s, source({ views: [...source().views, { id: V(3), name: "Third", type: "table", sortKey: s.views.get(own)!.sortKey }] }));
    expect(tabs(s)).toEqual(["By kind", "All", "Mine", "Third"]);
    expect(new Set(viewsForBlock(s, C).map((v) => v.sortKey)).size).toBe(4);
    // Nur verschoben ist nicht geändert: Inhalt folgt weiter.
    const next = source();
    next.views[1]!.name = "Kinds";
    run(s, next);
    expect(tabs(s)).toEqual(["Kinds", "All", "Mine"]);
  });

  it("Dashboard: eigenes Widget, geändertes Widget und entferntes Widget bleiben, wie sie sind", () => {
    const dash = (w: number[]): Partial<DatabaseView>[] => [{ id: V(1), name: "All", type: "table", sortKey: "a0" },
      { id: V(5), name: "Board", type: "dashboard", sortKey: "a1", dashboard: { rows: w.map((n) => ({ id: "r" + n, widgets: [{ id: "w" + n, viewID: V(n), width: 12 }] })) } },
      ...w.map((n) => ({ id: V(n), name: "W" + n, type: "table", sortKey: "a0", widgetOf: V(5) }))];
    const widgets = (s: WorkspaceStore) => dashboardWidgetIDs(s.views.get(V(5))!.dashboard);
    const s = first({ views: dash([6, 7]) });
    const own = addDashboardWidget(s, V(5), "table")!;
    run(s, source({ views: dash([6, 8]) }));
    expect(widgets(s)).toEqual([V(6), V(7), own]);
    for (const id of widgets(s)) expect(s.views.get(id)?.widgetOf).toBe(V(5));
    expect(s.views.has(V(8))).toBe(false); // kein Widget ohne Platz

    const t = first({ views: dash([6, 7]) });
    renameView(t, V(7), "Mine");
    run(t, source({ views: dash([6]) }));
    expect(widgets(t)).toEqual([V(6), V(7)]);
    expect(t.views.get(V(7))!.name).toBe("Mine");

    const u = first({ views: dash([6, 7]) });
    deleteView(u, V(7));
    run(u, source({ views: dash([6, 7]) }));
    expect(widgets(u)).toEqual([V(6)]);
    expect(u.views.has(V(7))).toBe(false);

    const v = first({ views: dash([6, 7]) });
    run(v, source({ views: dash([6, 8]) }));
    expect(widgets(v)).toEqual([V(6), V(8)]);
    expect(v.views.has(V(7))).toBe(false);
  });

  it("gelöschte Spalten und Ansichten bleiben gelöscht, auch wenn die Quelle sie zwischendurch nicht nannte", () => {
    const s = first();
    deleteProperty(s, D, "legs");
    deleteView(s, V(2));
    const less = source({ views: [source().views[0]!] });
    less.props = less.props.filter((p) => p.id !== "legs");
    run(s, less);
    run(s, less);
    run(s, source());
    expect(names(s)).toEqual(["Name", "Kind", "Note"]);
    expect(tabs(s)).toEqual(["All"]);
    // Was die Quelle selbst wegnahm und wieder nennt, kommt zurück.
    const t = first();
    run(t, less);
    run(t, source());
    expect(names(t)).toEqual(["Name", "Kind", "Note", "Legs"]);
    expect(tabs(t)).toEqual(["All", "By kind"]);
  });

  it("gelöschtes Dashboard: ein neues Widget der Quelle entsteht nicht ohne es; ein Widget, das Reiter wird, steht in der Liste", () => {
    const dash = (w: number[]): Partial<DatabaseView>[] => [{ id: V(1), name: "All", type: "table", sortKey: "a0" },
      { id: V(5), name: "Board", type: "dashboard", sortKey: "a1", dashboard: { rows: w.map((n) => ({ id: "r" + n, widgets: [{ id: "w" + n, viewID: V(n), width: 12 }] })) } },
      ...w.map((n) => ({ id: V(n), name: "W" + n, type: "table", sortKey: "a0", widgetOf: V(5) }))];
    const s = first({ views: dash([6]) });
    deleteView(s, V(5));
    run(s, source({ views: dash([6, 7]) }));
    expect([...s.views.keys()]).toEqual([V(1)]);

    const t = first({ views: dash([6, 7]) });
    run(t, source({ views: [...dash([6]), { id: V(7), name: "W7", type: "table", sortKey: "a2" }] }));
    expect(tabs(t)).toEqual(["All", "Board", "W7"]);
    expect(linked(t)).toEqual([V(1), V(5), V(7)]);

    // Das geänderte Dashboard bleibt als Ganzes, auch wenn die Quelle eines seiner Widgets herauslöst.
    const u = first({ views: dash([6, 7]) });
    renameView(u, V(5), "Mine");
    run(u, source({ views: [...dash([6]), { id: V(7), name: "W7", type: "table", sortKey: "a2" }] }));
    expect(tabs(u)).toEqual(["All", "Mine"]);
    expect(u.views.get(V(7))!.widgetOf).toBe(V(5));
  });

  it("Kennung aus dem Namen, dann Notions eigene: auch ohne Merkfelder dieselbe Spalte, eine gleichnamige eigene nicht", () => {
    const byName = notionPropertyID(D, "name:Legs"), native = notionPropertyID(D, "abcd");
    const has = (id: string) => source({ props: source().props.map((p) => (p.id === "legs" ? { ...p, id } : p)) });
    for (const marks of [true, false]) {
      const s = fresh();
      run(s, has(byName));
      setValue(s, R(1), byName, { number: { _0: 4 } } as unknown as PropertyValue);
      if (!marks) forgetMarks(s);
      run(s, has(native));
      expect(names(s)).toEqual(["Name", "Kind", "Note", "Legs"]);
      expect(s.blocks.get(R(1))!.values![native]).toEqual({ number: { _0: 4 } });
    }
    const t = first({ props: source().props.filter((p) => p.id !== "legs") });
    const own = addProperty(t, D, "Legs", "number")!;
    run(t, has(native));
    expect(prop(t, own)!.name).toBe("Legs");
    expect(prop(t, native)!.name).not.toBe("Legs");
  });

  it("nennt die Quelle für den Block keine Ansicht mehr, verweist auch ein geänderter Block auf keine entfernte", () => {
    const s = first();
    s.transact("t", (tx) => tx.update(C, (x) => { x.text = "Mine"; }));
    const b = new ImportBuilder({ now: () => T });
    b.add(makeBlock({ id: C, type: "databasePage", parent: "w", text: "Animals", props: { databaseID: D }, createdAt: T }, T), true);
    b.addDatabase({ id: D, blockID: C, title: "Animals", properties: source().props, createdAt: T, updatedAt: T, stamp });
    commitImport(s, b);
    expect(s.blocks.get(C)!.text).toBe("Mine");
    for (const id of s.blocks.get(C)!.props!.viewIDs!) expect(s.views.has(id)).toBe(true);
  });

  it("eine Spalte, die eine eigene Ansicht nur in ihrer Summenzeile nennt, bleibt", () => {
    const s = first();
    updateView(s, V(1), (v) => { v.calculations = { legs: "sum" }; });
    const next = source();
    next.props = next.props.filter((p) => p.id !== "legs");
    run(s, next);
    expect(names(s)).toContain("Legs");
  });

  it("Titel, Vorlagen und Zähler: umbenannte Datenbank bleibt, die nächste Nummer sinkt nie", () => {
    const s = first({ next: 9 });
    setDatabaseTitle(s, D, "My zoo");
    s.transact("t", (tx) => { const d = structuredClone(s.databases.get(D)!); d.templateIDs = [R(90)]; d.defaultTemplateID = R(90); d.nextUniqueID = 12; tx.put({ kind: "database", data: d }); });
    run(s, source({ next: 5, title: "Other" }));
    expect(s.databases.get(D)).toMatchObject({ title: "My zoo", templateIDs: [R(90)], defaultTemplateID: R(90), nextUniqueID: 12 });
    run(s, source({ next: 20 }));
    expect(s.databases.get(D)!.nextUniqueID).toBe(20);
  });

  it("Bestand ohne Merkfelder: Ansichten und Spalten bleiben und werden gezählt", () => {
    const s = first();
    addView(s, C, "calendar", "Visits");
    renameView(s, V(1), "Everything");
    renameProperty(s, D, "note", "Remark");
    forgetMarks(s);
    const next = source();
    next.props = next.props.filter((p) => p.id !== "legs"); // in der Quelle weg – ohne Merkfeld nicht zu unterscheiden
    const r = run(s, next);
    expect(tabs(s)).toEqual(["Everything", "By kind", "Visits"]);
    expect(names(s)).toEqual(["Name", "Kind", "Remark", "Legs", "Date"]);
    expect(r.keptLocalAdditions).toBe(3); // Visits, Legs, Date
    expect(r.keptLocalChanges).toBe(3); // Everything, Remark und der Block (seine Liste nennt „Visits“)
    expect(r.warnings.join("\n")).toMatch(/1 view and 1 column[^]*1 view and 2 columns that are only in Based/);
    // Ab jetzt sind die Merkfelder da: Unverändertes folgt der Quelle, Eigenes bleibt.
    next.views[1]!.name = "Kinds";
    next.props[1]!.name = "Type";
    run(s, next);
    expect(tabs(s)).toEqual(["Everything", "Kinds", "Visits"]);
    expect(names(s)).toEqual(["Name", "Type", "Remark", "Legs", "Date"]);
  });

  it("Bestand ohne Merkfelder: ein besser erkannter Typ kommt an, solange niemand eine Zeile geändert hat", () => {
    const rel = source();
    rel.props[2] = { id: "note", name: "Note", type: "relation", relation: { databaseID: D } };
    rel.rows[0]!.values = { note: { relation: { _0: [R(2)] } } } as unknown as Record<string, PropertyValue>;
    const s = first();
    forgetMarks(s);
    run(s, rel);
    expect(prop(s, "note")!.type).toBe("relation");
    const t = first();
    changePropertyType(t, D, "note", "select");
    forgetMarks(t);
    run(t, source());
    expect(prop(t, "note")!.type).toBe("select");
  });

  it("neue Datenbank-Kennung am selben Block (HTML, dann API): Eigenes zieht mit um", () => {
    const D2 = "20000000-0000-4000-8000-000000000002";
    const s = first();
    const link = createLinkedView(s, D, "w")!;
    const cal = addView(s, C, "calendar", "Visits")!;
    const date = s.views.get(cal)!.datePropertyID!;
    const mine = addRow(s, D, { title: "My row", values: { kind: { select: { _0: "o2" } } } as unknown as Record<string, PropertyValue> })!;
    setValue(s, R(1), "legs", { number: { _0: 4 } } as unknown as PropertyValue);
    const next = source({ db: D2, views: [{ id: V(7), name: "Main", type: "table", sortKey: "a0" }] });
    next.props = [next.props[0]!, { id: "k", name: "Kind", type: "select", options: [{ id: "x1", name: "Otter", color: "blue" }, { id: "x2", name: "Heron", color: "red" }] }, { id: "n", name: "Note", type: "text" }, { id: "l", name: "Legs", type: "number" }];
    next.rows = [{ id: R(1), title: "Ottilie" }, { id: R(2), title: "Hera", values: { k: { select: { _0: "x2" } } } as unknown as Record<string, PropertyValue> }];
    run(s, next);
    expect(s.databases.has(D)).toBe(false);
    expect(s.blocks.get(C)!.props!.databaseID).toBe(D2);
    expect(names(s, D2)).toEqual(["Name", "Kind", "Note", "Legs", "Date"]);
    expect(tabs(s)).toEqual(["Main", "Visits"]);
    expect(s.views.get(cal)).toMatchObject({ databaseID: D2, datePropertyID: date });
    expect(s.blocks.get(mine)).toMatchObject({ parent: "d:" + D2, values: { k: { select: { _0: "x2" } } } });
    expect(s.blocks.get(R(1))).toMatchObject({ parent: "d:" + D2, values: { l: { number: { _0: 4 } } } });
    expect(s.children("d:" + D)).toEqual([]);
    expect(s.views.get(link.viewID)!.databaseID).toBe(D2);
    expect(s.blocks.get(link.blockID)!.props!.databaseID).toBe(D2);
  });

  it("ältere Apps, die die Merkfelder fallen lassen, führen nur zu mehr Vorsicht; eine ändernde Formel bleibt", () => {
    const f: PropertySchema = { id: "f", name: "Twice", type: "formula", formula: 'prop("Legs") * 2' };
    const s = first({ props: [...source().props, f] });
    updateProperty(s, D, "f", (p) => { p.formula = 'prop("Legs") * 3'; });
    addProperty(s, D, "Mine", "text");
    run(s, source({ props: [...source().props, { ...f, formula: 'prop("Legs") * 4' }] }));
    expect(prop(s, "f")!.formula).toBe('prop("Legs") * 3');
    forgetMarks(s);
    run(s, source({ props: [...source().props, f] }));
    expect(prop(s, "f")!.formula).toBe('prop("Legs") * 3');
    expect(names(s)).toContain("Mine");
  });

  it("Status: eigene Option bleibt in ihrer Gruppe, neue der Quelle kommen in die richtige", () => {
    const status = (o: string[][]): PropertySchema => ({ id: "st", name: "State", type: "status", options: o.flat().map((id) => ({ id, name: id, color: "gray" })),
      statusGroups: o.map((ids, i) => ({ id: "g" + i, name: "G" + i, color: "gray", optionIDs: ids })) });
    const s = first({ props: [...source().props, status([["a"], ["b"]])] });
    const own = addOption(s, D, "st", "Mine", undefined, "g1")!;
    run(s, source({ props: [...source().props, status([["a", "c"], ["b"]])] }));
    expect(prop(s, "st")!.statusGroups!.map((g) => g.optionIDs)).toEqual([["a", "c"], ["b", own]]);
    expect(prop(s, "st")!.options!.map((o) => o.id)).toEqual(["a", "c", "b", own]);
  });

  it("eingebettete Datenbank fehlt in der Quelle: bleibt, ob geändert oder nicht, und steht im Bericht", () => {
    const PAGE = "50000000-0000-4000-8000-000000000001";
    const page = (s: WorkspaceStore, withDB: boolean) => {
      const b = new ImportBuilder({ now: () => T });
      b.add(makeBlock({ id: PAGE, type: "page", parent: "w", text: "Host", createdAt: T }, T), true);
      if (withDB) {
        const x = source();
        b.append("databaseInline", "b:" + PAGE, { id: C, props: { databaseID: D, viewIDs: [V(1)] }, createdAt: T });
        b.addDatabase({ id: D, blockID: C, title: x.title, properties: x.props, createdAt: T, updatedAt: T, stamp });
        b.addView({ id: V(1), databaseID: D, blockID: C, name: "All", type: "table", sortKey: "a0", createdAt: T, updatedAt: T, stamp });
        for (const r of x.rows) b.append("page", "d:" + D, { id: r.id, text: r.title, values: r.values, createdAt: T });
        b.markComplete("d:" + D);
      }
      b.markComplete("b:" + PAGE);
      return commitImport(s, b);
    };
    const left = (change: (s: WorkspaceStore) => void) => { const s = fresh(); page(s, true); change(s); const r = page(s, false); expect(r.warnings).toContainEqual(expect.stringMatching(/^Not in this export, kept: 1 page, row or database: “/)); return s.databases.has(D) && s.blocks.get(C)?.trashedAt === undefined; };
    expect(left(() => {})).toBe(true);
    expect(left((s) => { addRow(s, D, { title: "Mine" }); })).toBe(true);
    expect(left((s) => { setValue(s, R(1), "legs", { number: { _0: 4 } } as unknown as PropertyValue); })).toBe(true);
    expect(left((s) => { addProperty(s, D, "Mine", "text"); })).toBe(true);
    expect(left((s) => { renameView(s, V(1), "Mine"); })).toBe(true);
  });
});
