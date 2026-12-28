// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Vorlagen für ganze Seiten und Datenbanken. Läuft in beiden Datenformaten (run-ts: einmal mit BASED_PROPERTY_RECORDS=1).
import { describe, expect, it } from "vitest";
import {
  addProperty, addRow, addTemplate, applySnapshot, archiveAssetRefs, blockCommands, captureTemplate, createDatabase, createLinkedView, createPage, deletePageTemplate, describeTemplate,
  GALLERY_TEMPLATES, gallerySnapshot, makeRelationTwoWay, MemoryPersistence, parseRecord, parseSnapshot, plainText, previewSnapshot, putTemplate, pv, rowsOf, savedSnapshot,
  savedTemplates, savePageTemplate, setDefaultTemplate, setRelationTarget, shareableSnapshot, templateEntryCount, templateFileRecord, templatesInFile, templatesOf, trashPages, viewsForBlock, withAssets, WorkspaceStore,
} from "../src/index.js";

const fresh = (persistence = new MemoryPersistence([])) => new WorkspaceStore({ persistence, node: "n" });
const kids = (s: WorkspaceStore, id: string) => s.children("b:" + id).map((x) => s.blocks.get(x)!);
const put = (s: WorkspaceStore, parent: string, type: string, text: unknown, props?: Record<string, unknown>) =>
  blockCommands.insertBlock(s, { inside: parent }, type, { text: text as never, ...(props ? { props: props as never } : {}) });

describe("Fertige Vorlagen", () => {
  for (const t of GALLERY_TEMPLATES) {
    it(`${t.id}: Vorschau, Anlegen in einem Schritt, gültige Records, keine fremden Verweise`, () => {
      const persistence = new MemoryPersistence([]);
      const store = fresh(persistence);
      const snapshot = gallerySnapshot(t.id);
      const preview = previewSnapshot(snapshot);
      expect(preview.title).toBe(t.title);
      expect(preview.lines.length).toBeGreaterThan(0);
      const id = applySnapshot(store, snapshot)!;
      expect(store.children("w")).toEqual([id]);
      const records = persistence.loadAll();
      for (const r of records) expect(() => parseRecord(r)).not.toThrow();
      // Nichts im neuen Baum zeigt noch auf die Vorlage selbst.
      const all = JSON.stringify(store.exportRecords());
      for (const r of [...snapshot.blocks, ...snapshot.databases, ...snapshot.views]) expect(all.includes(r.id), r.id).toBe(false);
      store.undo();
      expect(store.children("w")).toEqual([]);
    });
  }

  it("Besprechungen: die Zeilen-Vorlage „New meeting“ steht nicht als Eintrag in der Vorschau", () => {
    const db = previewSnapshot(gallerySnapshot("meetings")).lines.find((l) => l.database)!.database!;
    expect(db.rows.map((r) => r.title)).toEqual(["Weekly team meeting", "Call with a new customer", "Plan the next quarter"]);
    expect(db.count).toBe(3);
  });

  it("Budget: Beträge stehen im Format der Spalte", () => {
    const db = previewSnapshot(gallerySnapshot("budget")).lines.find((l) => l.database)!.database!;
    expect(db.rows[0]!.cells[db.columns.findIndex((c) => c.name === "Amount")]!.text).toBe("€850.00");
  });

  it("Projekte: Aufgaben hängen an den kopierten Projekten, in beide Richtungen, und werden gezählt", () => {
    const store = fresh();
    const root = applySnapshot(store, gallerySnapshot("projects"))!;
    const [projects, tasks] = kids(store, root).filter((b) => b.type === "databaseInline").map((b) => store.databases.get(b.props!.databaseID!)!);
    const relation = tasks!.properties.find((p) => p.type === "relation")!, back = projects!.properties.find((p) => p.type === "relation")!;
    expect(relation.relation).toMatchObject({ databaseID: projects!.id, syncedPropertyID: back.id });
    expect(back.relation).toMatchObject({ databaseID: tasks!.id, syncedPropertyID: relation.id });
    const site = rowsOf(store, projects!.id).find((r) => plainText(r.text) === "New website")!;
    const linked = (site.values![back.id] as unknown as { relation: { _0: string[] } }).relation._0;
    expect(linked).toHaveLength(3);
    expect(linked.every((x) => store.blocks.get(x)?.parent === "d:" + tasks!.id)).toBe(true);
  });
});

describe("Eigene Vorlagen", () => {
  function sample() {
    const persistence = new MemoryPersistence([]);
    const store = fresh(persistence);
    const outside = createPage(store, { title: "Handbook" });
    const page = createPage(store, { title: "Client start" });
    put(store, page, "text", [{ t: "See " }, { t: "@", mention: { page: { _0: outside } } }]);
    put(store, page, "todo", "Send the contract", { checked: true });
    const sub = createPage(store, { parent: page, title: "Checklist" });
    put(store, sub, "text", [{ t: "@", mention: { page: { _0: page } } }]);
    const made = createDatabase(store, { parent: "b:" + page, inline: true, title: "Steps" });
    addRow(store, made.databaseID, { title: "Secret client" });
    const tpl = addTemplate(store, made.databaseID, "Blank step")!;
    setDefaultTemplate(store, made.databaseID, tpl);
    return { persistence, store, outside, page, sub, made, tpl };
  }

  it("ein Record; sein Inhalt ist nirgends sonst zu sehen", () => {
    const { store, page } = sample();
    const before = store.blocks.size;
    const id = savePageTemplate(store, page, { name: "  Client   start ", description: "For new clients.", entries: true });
    expect(store.blocks.size).toBe(before + 1);
    expect(savedTemplates(store)).toMatchObject([{ id, name: "Client start", description: "For new clients." }]);
    expect(store.blocks.get(id)!.type).toBe("pageTemplate");
  });

  it("Zeilen nur auf Wunsch, Zeilen-Vorlagen immer; Häkchen sind weg", () => {
    const { store, page, made } = sample();
    expect(templateEntryCount(store, page)).toBe(1);
    for (const entries of [true, false]) {
      const id = applySnapshot(store, savedSnapshot(store, savePageTemplate(store, page, { name: "T", entries })))!;
      const db = store.databases.get(kids(store, id).find((b) => b.type === "databaseInline")!.props!.databaseID!)!;
      expect(db.id).not.toBe(made.databaseID);
      const rows = rowsOf(store, db.id).filter((r) => r.props?.isTemplate !== true);
      expect(rows.map((r) => plainText(r.text))).toEqual(entries ? ["Secret client"] : []);
      expect(templatesOf(store, db.id).map((b) => b.id)).toEqual([db.defaultTemplateID]);
      const task = kids(store, id).find((b) => b.type === "todo")!;
      expect(task.props?.checked ?? false).toBe(false);
    }
    expect(JSON.stringify(captureTemplate(store, page, { entries: false }))).not.toContain("Secret client");
  });

  it("Verweise: nach innen auf die Kopie, nach außen wie vorher, auf Fehlendes als Text", () => {
    const { store, page, outside } = sample();
    const snapshot = captureTemplate(store, page, { entries: true });
    const here = applySnapshot(store, snapshot)!;
    const first = (s: WorkspaceStore, id: string) => kids(s, id)[0]!.text;
    expect(JSON.stringify(first(store, here))).toContain(outside);
    const sub = kids(store, here).find((b) => b.type === "page")!;
    expect(JSON.stringify(kids(store, sub.id)[0]!.text)).toContain(here);
    const other = fresh();
    expect(plainText(first(other, applySnapshot(other, snapshot)!))).toBe("See Handbook");
  });

  it("Ziel: in einer Seite, am Ende", () => {
    const { store, page, outside } = sample();
    const id = applySnapshot(store, captureTemplate(store, page, { entries: false }), { parent: outside })!;
    expect(kids(store, outside).at(-1)!.id).toBe(id);
  });

  it("umbenennen, löschen und zurückholen; übersteht Neuladen", () => {
    const { persistence, store, page } = sample();
    const id = savePageTemplate(store, page, { name: "A", entries: false });
    describeTemplate(store, id, { name: "B", description: "New" });
    expect(savedTemplates(fresh(persistence))).toMatchObject([{ id, name: "B", description: "New" }]);
    expect(() => describeTemplate(store, id, { name: " ", description: "" })).toThrow("Give the template a name.");
    deletePageTemplate(store, id);
    expect(savedTemplates(store)).toEqual([]);
    store.undo();
    expect(savedTemplates(store)).toHaveLength(1);
  });

  it("Relation und verknüpfte Ansicht nach draußen: hier erhalten, anderswo leer statt kaputt", () => {
    const store = fresh();
    const people = createDatabase(store, { parent: "w", title: "People" });
    const anna = addRow(store, people.databaseID, { title: "Anna" })!;
    const page = createPage(store, { title: "Team" });
    const tasks = createDatabase(store, { parent: "b:" + page, inline: true, title: "Work" });
    const rel = addProperty(store, tasks.databaseID, "Who", "relation")!;
    setRelationTarget(store, tasks.databaseID, rel, people.databaseID);
    addRow(store, tasks.databaseID, { title: "Call", values: { [rel]: pv("relation", [anna]) } });
    const mirror = makeRelationTwoWay(store, tasks.databaseID, rel, "Work")!;
    createLinkedView(store, people.databaseID, "b:" + page);
    const snapshot = captureTemplate(store, page, { entries: true });

    const copy = applySnapshot(store, snapshot)!;
    const db = store.databases.get(kids(store, copy)[0]!.props!.databaseID!)!;
    expect(db.properties.find((p) => p.id === rel)!.relation).toEqual({ databaseID: people.databaseID });
    expect(JSON.stringify(rowsOf(store, db.id)[0]!.values)).toContain(anna);
    // Der Spiegel bei den Personen gehört dem Original und bleibt, wie er war.
    expect(JSON.stringify(store.blocks.get(anna)!.values![mirror])).not.toContain(rowsOf(store, db.id)[0]!.id);
    expect(kids(store, copy)).toHaveLength(2);

    const other = fresh();
    const there = applySnapshot(other, snapshot)!;
    expect(kids(other, there)).toHaveLength(1);
    const odb = other.databases.get(kids(other, there)[0]!.props!.databaseID!)!;
    expect(odb.properties.find((p) => p.id === rel)!.relation).toBeUndefined();
    expect(rowsOf(other, odb.id)[0]!.values?.[rel]).toBeUndefined();
    expect(viewsForBlock(other, kids(other, there)[0]!.id)).toHaveLength(1);
  });

  it("nur Seiteninhalt: Papierkorb und Records von Agenten kommen nicht mit, auch nicht aus einer Datei", () => {
    const { store, page, sub } = sample();
    trashPages(store, [sub]);
    const snapshot = captureTemplate(store, page, { entries: true });
    expect(snapshot.blocks.some((b) => b.id === sub)).toBe(false);
    const evil = structuredClone(snapshot);
    const now = store.now();
    evil.blocks.push({ id: "11111111-1111-4111-8111-111111111111", type: "agent", parent: "b:" + page, sk: "a", createdAt: now, updatedAt: now } as never);
    evil.blocks.push({ id: "22222222-2222-4222-8222-222222222222", type: "text", parent: "w", sk: "a", createdAt: now, updatedAt: now } as never);
    expect(parseSnapshot(evil).blocks).toHaveLength(snapshot.blocks.length);
    expect(() => parseSnapshot({ v: 2 })).toThrow("can’t be read");
  });
});

describe("Teilen als Datei", () => {
  it("ohne Personen und fremde Verweise; Dateien behalten ihren Platz", () => {
    const store = fresh();
    const hash = "a".repeat(64), next = "b".repeat(64);
    const outside = createPage(store, { title: "Private plans" });
    const page = createPage(store, { title: "Offer" });
    put(store, page, "image", "", { asset: { id: hash, name: "logo.png", mime: "image/png" } });
    put(store, page, "text", [{ t: "@", mention: { page: { _0: outside } } }, { t: "@Ann", mention: { user: { _0: "user-1" } } }]);
    const made = createDatabase(store, { parent: "b:" + page, inline: true, title: "Steps" });
    const who = addProperty(store, made.databaseID, "Who", "person")!;
    addRow(store, made.databaseID, { title: "Step", values: { [who]: pv("person", ["user-1"]) } });

    const id = savePageTemplate(store, page, { name: "Offer", entries: true });
    // Das Archiv eines Workspaces findet die Datei der Vorlage.
    expect(archiveAssetRefs([{ kind: "block", data: store.blocks.get(id)! }]).map((a) => a.id)).toEqual([hash]);
    const file = templateFileRecord({ name: "Offer", description: "" }, savedSnapshot(store, id), store.now());
    expect(JSON.stringify(file)).not.toContain("user-1");
    expect(JSON.stringify(file)).not.toContain(outside);
    expect(JSON.stringify(shareableSnapshot(captureTemplate(store, page, { entries: true })))).toContain("Private plans");

    const other = fresh();
    const [found] = templatesInFile([file, { kind: "block", data: store.blocks.get(outside)! }]);
    const got = putTemplate(other, withAssets(found!.snapshot, new Map([[hash, next]])), found!);
    expect(other.children("w")).toEqual([got]);
    const used = applySnapshot(other, savedSnapshot(other, got))!;
    expect(kids(other, used)[0]!.props!.asset!.id).toBe(next);
  });
});
