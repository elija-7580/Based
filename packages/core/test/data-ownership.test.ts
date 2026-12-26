// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Verweise können veraltet sein (zwei Geräte, Importe, alte Dateien). Eine Änderung darf dann nur anfassen, was
// wirklich dazugehört: Spalten, Vorlagen, Widgets, Seiten in Aufnahmen und im Versionsverlauf, Dateien im Backup.
import { describe, expect, it } from "vitest";
import {
  addProperty, applyMeetingSummary, createDatabase, createMeeting, createPage, deleteTemplate, deleteView, findMeetingSection, insertMeetingAfter,
  makeRelationTwoWay, MemoryHistoryStorage, plainText, pruneBackups, QueryEngine, removeDashboardWidget, restoreVersion, setRelation,
  setRelationTarget, snapshotAssetIDs, snapshotName, versionBlocks, VersionHistory, WorkspaceStore, writeSnapshot, HTMLExporter,
  type BackupTarget, type Block, type Database, type DatabaseView, type PropertyValue, type Tx, type WireRecord,
} from "../src/index.js";

const text = (id: string, parent: string, sk = "a0", over: Partial<Block> = {}): WireRecord =>
  ({ kind: "block", data: { id, type: "text", parent, sk, text: id, createdAt: 0, updatedAt: 0, ...over } }) as WireRecord;
const put = (s: WorkspaceStore, ...records: WireRecord[]) => s.transact("put", (tx) => { for (const r of records) tx.put(r); });
const changeDB = (s: WorkspaceStore, tx: Tx, id: string, f: (d: Database) => void) => {
  const data = structuredClone(s.databases.get(id)!);
  f(data);
  tx.put({ kind: "database", data });
};
const rowIDs = (s: WorkspaceStore, db: string) => [...s.children("d:" + db)];

describe("Relationen: nur eine Gegenseite, die zurückzeigt", () => {
  function linked() {
    const s = new WorkspaceStore({ node: "n" });
    const a = createDatabase(s, { parent: "w", title: "A" }), b = createDatabase(s, { parent: "w", title: "B" });
    put(s, text("ra", "d:" + a.databaseID), text("rb", "d:" + b.databaseID));
    const rel = addProperty(s, a.databaseID, "Link", "relation")!;
    setRelationTarget(s, a.databaseID, rel, b.databaseID);
    const mirror = makeRelationTwoWay(s, a.databaseID, rel)!;
    // Ein anderes Gerät hat die Gegenseite in eine Textspalte umgewandelt; hier steht noch der alte Verweis.
    s.transact("stale", (tx) => changeDB(s, tx, b.databaseID, (d) => {
      const p = d.properties.find((x) => x.id === mirror)!;
      p.type = "text";
      delete p.relation;
    }));
    s.transact("value", (tx) => tx.update("rb", (x) => { x.values = { [mirror]: { text: { _0: "wichtig" } } as PropertyValue }; }));
    return { s, a, b, rel, mirror };
  }

  it("Verknüpfen überschreibt keine umgewandelte Spalte", () => {
    const { s, a, rel, mirror } = linked();
    setRelation(s, "ra", rel, ["rb"]);
    expect(s.blocks.get("ra")!.values?.[rel]).toEqual({ relation: { _0: ["rb"] } });
    expect(s.blocks.get("rb")!.values?.[mirror]).toEqual({ text: { _0: "wichtig" } });
    expect(rowIDs(s, a.databaseID)).toContain("ra");
  });

  it("Umrichten löscht keine umgewandelte Spalte", () => {
    const { s, a, b, rel, mirror } = linked();
    setRelationTarget(s, a.databaseID, rel, a.databaseID);
    expect(s.databases.get(b.databaseID)!.properties.some((p) => p.id === mirror)).toBe(true);
    expect(s.blocks.get("rb")!.values?.[mirror]).toEqual({ text: { _0: "wichtig" } });
  });
});

describe("Vorlagen und Dashboards", () => {
  it("ein alter Vorlagen-Eintrag nimmt keine gewöhnliche Seite mit", () => {
    const s = new WorkspaceStore({ node: "n" });
    const { databaseID } = createDatabase(s, { parent: "w", title: "A" });
    const page = createPage(s, { title: "Seite" });
    put(s, text("tpl", "d:" + databaseID, "a0", { props: { isTemplate: true } }));
    s.transact("list", (tx) => changeDB(s, tx, databaseID, (d) => { d.templateIDs = [page, "tpl"]; }));
    deleteTemplate(s, databaseID, page);
    expect(s.blocks.get(page)!.trashedAt).toBeUndefined();
    expect(s.databases.get(databaseID)!.templateIDs).toEqual(["tpl"]);
    deleteTemplate(s, databaseID, "tpl");
    expect(s.blocks.get("tpl")!.trashedAt).toBeDefined();
  });

  it("ein Dashboard löscht nur seine eigenen Widgets", () => {
    const s = new WorkspaceStore({ node: "n" });
    const a = createDatabase(s, { parent: "w", title: "A" }), b = createDatabase(s, { parent: "w", title: "B" });
    const foreign = [...s.views.values()].find((v) => v.databaseID === b.databaseID)!.id;
    const base = [...s.views.values()].find((v) => v.databaseID === a.databaseID)!;
    const view = (id: string, over: Partial<DatabaseView>): WireRecord => ({ kind: "view", data: { ...structuredClone(base), id, name: id, ...over } }) as WireRecord;
    const dashboard = (...ids: string[]) => ({ rows: [{ id: "r", widgets: ids.map((viewID) => ({ id: "w" + viewID, viewID, width: 6 })) }] });
    put(s, view("own", { widgetOf: "dash" }), view("dash", { type: "dashboard", dashboard: dashboard("own", foreign) }));
    removeDashboardWidget(s, "dash", foreign);
    expect(s.views.has(foreign)).toBe(true);
    expect(s.views.get("dash")!.dashboard!.rows[0]!.widgets.map((w) => w.viewID)).toEqual(["own"]);
    s.transact("stale", (tx) => tx.put(view("dash", { type: "dashboard", dashboard: dashboard("own", foreign) })));
    deleteView(s, "dash");
    expect([s.views.has("dash"), s.views.has("own"), s.views.has(foreign)]).toEqual([false, false, true]);
  });
});

describe("Aufnahmen", () => {
  it("eine neue Zusammenfassung legt Unterseiten samt Inhalt in den Papierkorb", () => {
    const s = new WorkspaceStore({ node: "n" });
    const page = createPage(s, { title: "Seite" });
    const m = createMeeting(s, { parent: "b:" + page });
    applyMeetingSummary(s, m, "Alt");
    const section = findMeetingSection(s, m, "summary")!;
    put(s, text("sub", "b:" + section, "z0", { type: "page" }), text("inhalt", "b:sub"));
    applyMeetingSummary(s, m, "Neu");
    expect(s.blocks.get("sub")!.trashedAt).toBeDefined();
    expect(s.blocks.get("inhalt")?.parent).toBe("b:sub");
    expect(s.children("b:" + section).map((id) => s.blocks.get(id)!).filter((b) => b.trashedAt === undefined).map((b) => plainText(b.text))).toEqual(["Neu"]);
  });

  it("ersetzt nur einen leeren Block ohne Kinder", () => {
    const s = new WorkspaceStore({ node: "n" });
    const page = createPage(s, { title: "Seite" });
    put(s, text("voll", "b:" + page, "a0"), text("eltern", "b:" + page, "a1", { text: "" }), text("kind", "b:eltern"), text("leer", "b:" + page, "a2", { text: "" }));
    for (const id of ["voll", "eltern", "leer"]) insertMeetingAfter(s, id, { replace: true });
    expect([s.blocks.has("voll"), s.blocks.has("eltern"), s.blocks.has("kind"), s.blocks.has("leer")]).toEqual([true, true, true, false]);
  });
});

describe("Versionsverlauf", () => {
  function page() {
    const s = new WorkspaceStore({ node: "n" });
    const id = createPage(s, { title: "Seite" });
    put(s, text("b1", "b:" + id, "a0"), text("sub", "b:" + id, "a1", { type: "page" }), text("inhalt", "b:sub"));
    return { s, id };
  }

  it("Unterseite in einem Block, der wegfällt, rückt auf die Seite", () => {
    const { s, id } = page();
    const version = structuredClone(versionBlocks(s, id));
    put(s, text("neu", "b:" + id, "a5", { type: "toggle" }));
    s.transact("move", (tx) => tx.update("sub", (b) => { b.parent = "b:neu"; }));
    restoreVersion(s, id, version);
    expect(s.blocks.has("neu")).toBe(false);
    expect(s.blocks.get("sub")!.parent).toBe("b:" + id);
  });

  it("ein Block, der inzwischen eine Seite ist, bleibt; die Version bekommt eine Kopie", () => {
    const { s, id } = page();
    const version = structuredClone(versionBlocks(s, id));
    s.transact("turn", (tx) => tx.update("b1", (b) => { b.type = "page"; b.text = "Jetzt Seite"; }));
    put(s, text("darin", "b:b1"));
    const r = restoreVersion(s, id, version, { newID: () => "kopie" })!;
    expect(r.copied).toEqual({ b1: "kopie" });
    expect([s.blocks.get("b1")!.type, plainText(s.blocks.get("b1")!.text), s.blocks.get("darin")!.parent]).toEqual(["page", "Jetzt Seite", "b:b1"]);
    expect(plainText(s.blocks.get("kopie")!.text)).toBe("b1");
  });

  it("ein beschädigtes Verzeichnis gilt als fehlend und hält das Aufräumen an", () => {
    const { s, id } = page();
    const storage = new MemoryHistoryStorage(), h = new VersionHistory(storage, { compress: false });
    const v = h.record(id, versionBlocks(s, id), "Seite")!;
    const whole = storage.objects.get(v.manifest)!;
    storage.objects.set(v.manifest, whole.slice(0, whole.lastIndexOf(10)));
    expect(h.blocksOf(v)).toEqual({ blocks: [], missing: [v.manifest] });
    const before = storage.objects.size;
    expect(h.collectGarbage()).toBe(0);
    expect(storage.objects.size).toBe(before);
  });

  it("ein veränderter Block (gültiges JSON, falscher Inhalt) wird nicht zurückgegeben", () => {
    const { s, id } = page();
    const storage = new MemoryHistoryStorage(), h = new VersionHistory(storage, { compress: false });
    const v = h.record(id, versionBlocks(s, id), "Seite")!;
    const [hash, data] = [...storage.objects].find(([, d]) => new TextDecoder().decode(d).includes('"id":"b1"'))!;
    storage.objects.set(hash, new TextEncoder().encode(new TextDecoder().decode(data).replace('"id":"b1"', '"id":"b9"')));
    expect(h.blocksOf(v).missing).toEqual([hash]);
  });
});

describe("Backup", () => {
  const files = new Map<string, Uint8Array>();
  const target: BackupTarget = {
    list: async (dir) => [...files.keys()].filter((k) => k.startsWith(dir + "/")).map((k) => k.slice(dir.length + 1)),
    exists: async (p) => files.has(p),
    write: async (p, d) => void files.set(p, d.slice()),
    read: async (p) => files.get(p)!,
    remove: async (p) => void files.delete(p),
  };

  it("ein abgeschnittener Stand hält das Löschen von Dateien an", async () => {
    files.clear();
    const s = new WorkspaceStore({ node: "n" });
    const hash = "a".repeat(64);
    const id = createPage(s, { title: "Bild" });
    put(s, text("zz", "b:" + id, "a0", { type: "image", props: { asset: { id: hash, name: "x.png" } } }));
    const records = s.exportRecords();
    for (const at of ["2026-01-01T00:00:00Z", "2026-01-01T00:10:00Z"])
      await writeSnapshot(target, { records, workspaceName: "", assets: [{ id: hash, read: () => new Uint8Array([1]) }], now: new Date(at), force: true });
    const newest = `snapshots/${snapshotName(new Date("2026-01-01T00:10:00Z"))}`;
    const whole = files.get(newest)!;
    // Genau an einer Zeilengrenze: alle Zeilen sind lesbar, nur der Kopf nennt mehr.
    files.set(newest, whole.slice(0, whole.lastIndexOf(10, whole.length - 2) + 1));
    expect(new TextDecoder().decode(files.get(newest)!)).not.toContain(hash);
    expect(await pruneBackups(target, { recent: 1, hourly: 0, daily: 0, monthly: 0 })).toEqual({ snapshots: 1, assets: 0 });
    expect(files.has(`assets/${hash}`)).toBe(true);
  });

  it("nennt auch Titelbilder mit alter Kennung", () => {
    expect(snapshotAssetIDs([text("p", "w", "a0", { type: "page", props: { cover: { asset: { _0: { id: "COVER-1", name: "c.png" } } } } as Block["props"] })])).toEqual(["COVER-1"]);
  });
});

it("Abfragen und Ausgabe zeigen nur lesbare Zeilen", () => {
  const s = new WorkspaceStore({ node: "n" });
  const { databaseID, blockID } = createDatabase(s, { parent: "w", title: "A" });
  put(s, text("offen", "d:" + databaseID, "a0"), text("privat", "d:" + databaseID, "a1"));
  const canRead = (id: string) => id !== "privat";
  const q = new QueryEngine(s, { canRead });
  const view = [...s.views.values()].find((v) => v.databaseID === databaseID)!;
  expect(q.run(view).rows.map((r) => r.id)).toEqual(["offen"]);
  expect(q.valueById("privat", "title")).toEqual({ t: "empty" });
  const html = new HTMLExporter(s, { canRead }).database(s.blocks.get(blockID)!);
  expect(html).toContain("offen");
  expect(html).not.toContain("privat");
});
