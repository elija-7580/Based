// Editor-Parität im Store-Worker: Seiten-Angaben und Seitensuche fürs @-Menü, Backlinks, und Synced-Originale von
// anderen Seiten in der Seiten-Replik (beim Öffnen, nach dem Einfügen einer Kopie und über `includeSynced`).
import { dbops, keyBetween, keysBetween, QueryEngine, setRelation, titleOf, WorkspaceStore, type Block, type WireRecord } from "@based/core";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import { StoreHost } from "./host.js";
import "./features.js"; // schon übersetzt, bevor die Uhr eines Tests läuft (der Host lädt ihn sonst erst im Test)
import type { Event } from "./protocol.js";

let hosts: StoreHost[] = [];
afterEach(() => {
  hosts.forEach((h) => h.stop());
  hosts = [];
});

async function setup() {
  const sent: Event[] = [];
  const db = openNodeDatabase(":memory:");
  const host = new StoreHost({ post: (e) => sent.push(structuredClone(e)), open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true }), defer: (fn) => fn() });
  hosts.push(host);
  await host.init(undefined, undefined, undefined);
  await host.loadFeatures(); // `command` unten geht an der Schlange vorbei, die sonst darauf wartet
  const store = host.ws!.store;
  const page = (title: string) => host.command({ op: "createPage", title }) as string;
  const put = (b: Partial<Block> & { id: string; type: string; parent: string }) => {
    const now = store.now();
    const last = store.children(b.parent).at(-1);
    store.transact("t", (tx) => tx.put({ kind: "block", data: { sk: keyBetween(last ? store.blocks.get(last)!.sk : undefined, undefined), createdAt: now, updatedAt: now, ...b } as Block }));
  };
  return { host, store, page, put, sent };
}

describe("Worker: Erwähnungen und Backlinks", () => {
  it("pageInfo, findPages (nur Titel, ohne Papierkorb), backlinks", async () => {
    const { host, page, put } = await setup();
    const zep = page("Project Zeppelin");
    const notes = page("Notes");
    const old = page("Zeppelin archive");
    put({ id: "n1", type: "text", parent: "b:" + notes, text: [{ t: "see " }, { t: "Z", mention: { page: { _0: zep } } }] });
    put({ id: "o1", type: "text", parent: "b:" + old, text: [{ t: "Z", mention: { page: { _0: zep } } }] });
    host.command({ op: "trash", ids: [old] });

    const info = host.pageInfos([zep, old, "nope"]);
    expect(info[zep]).toMatchObject({ id: zep, title: "Project Zeppelin", kind: "page", trashed: false });
    expect(info[old]).toMatchObject({ trashed: true });
    expect(info.nope).toBeNull();

    expect(host.findPages("zeppel").map((p) => p.title)).toEqual(["Project Zeppelin"]);
    expect(host.findPages("")).toEqual([]);

    expect(host.backlinks(zep).map((p) => p.title)).toEqual(["Notes"]);
    // Inkrementell: neue Erwähnung, dann Papierkorb wiederhergestellt
    put({ id: "w1", type: "text", parent: "b:" + host.ws!.store.children("w")[0], text: [{ t: "Z", mention: { page: { _0: zep } } }] });
    host.command({ op: "restore", ids: [old] });
    expect(host.backlinks(zep).map((p) => p.title)).toEqual(["Notes", "Welcome to Based", "Zeppelin archive"]);
  });
});

describe("Worker: Synced Blocks über Seiten", () => {
  it("openPage bringt Originale fremder Seiten samt Inhalt und Vorfahren mit; neue Kopien ziehen nach", async () => {
    const { host, store, page, put, sent } = await setup();
    const src = page("Source");
    const mirror = page("Mirror");
    const third = page("Third");
    put({ id: "orig", type: "syncedBlock", parent: "b:" + src });
    put({ id: "k1", type: "text", parent: "b:orig", text: "shared" });
    put({ id: "copy", type: "syncedBlock", parent: "b:" + mirror, props: { syncSource: "orig" } });

    const opened = host.openPage(mirror);
    const ids = opened.records.filter((r) => r.kind === "block").map((r) => r.data.id);
    expect(ids).toEqual(expect.arrayContaining([mirror, "copy", "orig", "k1", src]));

    // Änderung am Original kommt in der Replik der Kopie an
    sent.length = 0;
    store.transact("edit", (tx) => tx.update("k1", (b) => { b.text = "shared, edited"; }));
    host.flush();
    const changed = sent.flatMap((e) => (e.type === "pageChanges" && e.pageID === mirror ? e.upserts : []));
    expect(changed.map((r) => r.data.id)).toContain("k1");

    // Dritte Seite: Kopie wird eingefügt (wie aus dem Editor) → Original wird nachgeschickt
    host.openPage(third);
    sent.length = 0;
    host.applyLocal([{ kind: "block", data: { id: "copy2", type: "syncedBlock", parent: "b:" + third, sk: "a0", createdAt: 1, updatedAt: 1, props: { syncSource: "orig" } } }], []);
    host.flush();
    const pushed = sent.flatMap((e) => (e.type === "pageChanges" && e.pageID === third ? e.upserts : [])).map((r) => r.data.id);
    expect(pushed).toEqual(expect.arrayContaining(["copy2", "orig", "k1"]));
  });

  it("includeSynced: holt ein Original vor dem Einfügen; unbekannt → found false", async () => {
    const { host, page, put } = await setup();
    const src = page("Source");
    const other = page("Other");
    put({ id: "orig", type: "syncedBlock", parent: "b:" + src });
    put({ id: "k1", type: "text", parent: "b:orig", text: "shared" });
    host.openPage(other);
    const r = host.includeSynced(other, "orig");
    expect(r.found).toBe(true);
    expect(r.records.map((x) => x.data.id)).toEqual(expect.arrayContaining(["orig", "k1", src]));
    expect(host.includeSynced(other, "missing")).toEqual({ found: false, records: [] });
    expect(host.includeSynced(src, "orig")).toEqual({ found: false, records: [] }); // Seite nicht offen
  });
});

describe("Worker: verknüpfte Datenbank-Ansichten (BSD-212)", () => {
  it("listDatabases, includeDatabase und openPage bringen Datenbank und Zeilen fremder Seiten mit; Änderungen kommen an", async () => {
    const { host, store, page, sent } = await setup();
    const src = page("Source");
    const other = page("Other");
    const made = dbops.createDatabase(store, { parent: "b:" + src, inline: true, title: "Tasks", sampleRows: 2 });
    const rows = store.children("d:" + made.databaseID);
    expect(host.listDatabases("task").map((d) => d.title)).toEqual(["Tasks"]);
    expect(host.listDatabases("task")[0]).toMatchObject({ inline: true, path: "Source" });
    expect(host.listDatabases("zzz")).toEqual([]);

    host.openPage(other);
    const r = host.includeDatabase(other, made.databaseID);
    expect(r.found).toBe(true);
    expect(r.records.map((x) => x.data.id)).toEqual(expect.arrayContaining([made.databaseID, ...rows]));
    expect(host.includeDatabase(other, "missing")).toEqual({ found: false, records: [] });

    // Verknüpfte Ansicht auf „Other“ (wie aus dem Editor), dann Zeilenänderung an der Quelle → kommt in der Replik an
    const linked = dbops.createLinkedView(store, made.databaseID, "b:" + other)!;
    host.flush();
    sent.length = 0;
    store.transact("edit", (tx) => tx.update(rows[0]!, (b) => { b.text = "renamed"; }));
    host.flush();
    const changed = sent.flatMap((e) => (e.type === "pageChanges" && e.pageID === other ? e.upserts : []));
    expect(changed.map((x) => x.data.id)).toContain(rows[0]);

    // Neu geöffnet: Datenbank, Zeilen und die eigene Ansicht der Verknüpfung sind dabei
    const opened = host.openPage(other);
    const ids = opened.records.map((x) => x.data.id);
    expect(ids).toEqual(expect.arrayContaining([made.databaseID, ...rows, linked.blockID, linked.viewID]));
  });
});

describe("Worker: Relationen zu einer anderen Datenbank", () => {
  /** Replik wie im Hauptthread: nur die Records, die der Worker für die Seite schickt. */
  function replica(opened: { records: WireRecord[]; propertyRecords?: boolean }) {
    const records = structuredClone(opened.records);
    return new WorkspaceStore({ node: "replica", persistence: { loadAll: () => records, write() {}, tombstone: () => undefined }, propertyRecords: opened.propertyRecords === true, resumeClock: false });
  }
  const linkedTitles = (r: WorkspaceStore, databaseID: string, rowID: string, propertyID: string) => {
    const db = r.databases.get(databaseID)!;
    const v = new QueryEngine(r).value(r.blocks.get(rowID)!, db.properties.find((p) => p.id === propertyID)!, db);
    return v.t === "list" ? v.v.flatMap((x) => (x.t === "page" ? [titleOf(r, x.v)] : [])) : [];
  };

  it("replicates only matching rows and pulls new candidates when either key changes", async () => {
    const { host, store, sent } = await setup();
    const a = dbops.createDatabase(store, { parent: "w", title: "Plants" });
    const b = dbops.createDatabase(store, { parent: "w", title: "Soils" });
    const row = dbops.addRow(store, a.databaseID, { title: "Clay" })!;
    const clay = dbops.addRow(store, b.databaseID, { title: "Clay" })!;
    const sand = dbops.addRow(store, b.databaseID, { title: "Sand" })!;
    const draft = { databaseID: a.databaseID, sourceID: "title", targetDatabaseID: b.databaseID, targetID: "title", mode: "exact" as const };
    expect(host.command({ op: "previewRowMatch", draft })).toMatchObject({ matched: 1 });
    const rel = host.command({ op: "setRowMatch", draft }) as string;
    const r = replica(host.openPage(a.blockID));
    expect(r.blocks.has(clay)).toBe(true);
    expect(r.blocks.has(sand)).toBe(false);
    expect(linkedTitles(r, a.databaseID, row, rel)).toEqual(["Clay"]);
    host.flush();
    sent.length = 0;
    dbops.setRowTitle(store, row, "Sand");
    host.flush();
    const sentIDs = () => sent.flatMap(e => e.type === "pageChanges" && e.pageID === a.blockID ? e.upserts : []).map(x => x.kind === "block" ? x.data.id : "");
    expect(sentIDs()).toContain(sand);
    const duplicate = dbops.addRow(store, b.databaseID, { title: "Sand" })!;
    host.flush();
    expect(sentIDs()).toContain(duplicate);
    expect(linkedTitles(replica(host.openPage(a.blockID)), a.databaseID, row, rel)).toEqual([]);
  });

  it("openPage bringt Ziel-Datenbank, Zeilen und Besitzer-Kette mit: die Relation ist in der Replik sichtbar", async () => {
    const { host, store, page, sent } = await setup();
    const home = page("Home");
    const tasks = dbops.createDatabase(store, { parent: "b:" + home, title: "Tasks", sampleRows: 1 });
    const projects = dbops.createDatabase(store, { parent: "b:" + home, title: "Projects", sampleRows: 2 });
    const [task] = store.children("d:" + tasks.databaseID);
    const [p1, p2] = store.children("d:" + projects.databaseID);
    store.transact("t", (tx) => { tx.update(p1!, (b) => { b.text = "Move"; }); tx.update(p2!, (b) => { b.text = "Relaunch"; }); });
    // Inhalt einer Zielzeile: gehört nicht in die Replik der Aufgaben-Seite
    const now = store.now();
    store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "p1-note", type: "text", parent: "b:" + p1, sk: keyBetween(undefined, undefined), text: "note", createdAt: now, updatedAt: now } as Block }));
    const rel = dbops.addProperty(store, tasks.databaseID, "Project", "relation")!;
    dbops.setRelationTarget(store, tasks.databaseID, rel, projects.databaseID);
    setRelation(store, task!, rel, [p1!]);

    const opened = host.openPage(tasks.blockID);
    const ids = opened.records.map((x) => (x.kind === "workspace" ? "" : x.data.id));
    expect(ids).toEqual(expect.arrayContaining([projects.databaseID, projects.blockID, home, p1]));
    expect(ids).not.toContain("p1-note");
    // BSD-666: nicht verknüpfte Zielzeilen bleiben im Worker
    expect(ids).not.toContain(p2);
    const r = replica(opened);
    expect(linkedTitles(r, tasks.databaseID, task!, rel)).toEqual(["Move"]);

    // Änderung an einer verknüpften Zielzeile kommt an; eine neue Zielzeile erst, wenn sie verknüpft wird (BSD-666)
    host.flush();
    sent.length = 0;
    store.transact("t", (tx) => tx.update(p1!, (b) => { b.text = "Moving house"; }));
    const added = dbops.addRow(store, projects.databaseID)!;
    host.flush();
    const upserted = () => sent.flatMap((e) => (e.type === "pageChanges" && e.pageID === tasks.blockID ? e.upserts : [])).map((x) => (x.kind === "workspace" ? "" : x.data.id));
    expect(upserted()).toContain(p1);
    expect(upserted()).not.toContain(added);
    setRelation(store, task!, rel, [p1!, added]);
    host.flush();
    expect(upserted()).toContain(added);
  });

  it("eine Relation, die erst bei offener Seite ihr Ziel bekommt, holt die Ziel-Datenbank nach", async () => {
    const { host, store, page, sent } = await setup();
    const home = page("Home");
    const tasks = dbops.createDatabase(store, { parent: "b:" + home, title: "Tasks", sampleRows: 1 });
    const projects = dbops.createDatabase(store, { parent: "b:" + page("Elsewhere"), title: "Projects", sampleRows: 1 });
    const [p1] = store.children("d:" + projects.databaseID);
    const opened = host.openPage(tasks.blockID);
    expect(opened.records.map((x) => (x.kind === "workspace" ? "" : x.data.id))).not.toContain(projects.databaseID);
    host.flush();
    sent.length = 0;
    const rel = dbops.addProperty(store, tasks.databaseID, "Project", "relation")!;
    dbops.setRelationTarget(store, tasks.databaseID, rel, projects.databaseID);
    host.flush();
    const got = () => sent.flatMap((e) => (e.type === "pageChanges" && e.pageID === tasks.blockID ? e.upserts : [])).map((x) => (x.kind === "workspace" ? "" : x.data.id));
    expect(got()).toEqual(expect.arrayContaining([projects.databaseID, projects.blockID]));
    // BSD-666: die Zeile kommt mit der Verknüpfung
    expect(got()).not.toContain(p1);
    setRelation(store, store.children("d:" + tasks.databaseID)[0]!, rel, [p1!]);
    host.flush();
    expect(got()).toContain(p1);
  });

  it("Review 23.11.: Änderungen an Properties ohne Relation gehen den Teilbaum der offenen Seite nicht neu durch", async () => {
    const { host, store, page, sent } = await setup();
    const home = page("Home");
    const tasks = dbops.createDatabase(store, { parent: "b:" + home, title: "Tasks", sampleRows: 3 });
    const projects = dbops.createDatabase(store, { parent: "b:" + page("Elsewhere"), title: "Projects", sampleRows: 1 });
    const status = dbops.addProperty(store, tasks.databaseID, "Status", "select")!;
    host.openPage(tasks.blockID);
    host.flush();
    const h = host as unknown as { refreshSyncedDeps(p: string): void };
    const orig = h.refreshSyncedDeps.bind(host);
    let walks = 0;
    h.refreshSyncedDeps = (p) => { walks++; orig(p); };
    for (let i = 0; i < 5; i++) { dbops.renameProperty(store, tasks.databaseID, status, "Status " + i); host.flush(); }
    expect(walks).toBe(0);
    // eine Relation bekommt ihr Ziel: weiterhin nachgeholt
    sent.length = 0;
    const rel = dbops.addProperty(store, tasks.databaseID, "Project", "relation")!;
    dbops.setRelationTarget(store, tasks.databaseID, rel, projects.databaseID);
    host.flush();
    expect(walks).toBeGreaterThan(0);
    const got = sent.flatMap((e) => (e.type === "pageChanges" && e.pageID === tasks.blockID ? e.upserts : [])).map((x) => (x.kind === "workspace" ? "" : x.data.id));
    expect(got).toContain(projects.databaseID);
  });

  it("BSD-666: Ziel-Datenbank mit 1 000 Zeilen, eine verknüpft – openPage bringt genau diese eine Zeile", async () => {
    const { host, store, page, sent } = await setup();
    const tasks = dbops.createDatabase(store, { parent: "b:" + page("Home"), title: "Tasks", sampleRows: 2 });
    const projects = dbops.createDatabase(store, { parent: "b:" + page("Elsewhere"), title: "Projects", sampleRows: 0 });
    const now = store.now();
    const keys = keysBetween(1000, undefined, undefined);
    store.transact("t", (tx) => keys.forEach((sk, i) => tx.put({ kind: "block", data: { id: `P${i}`, type: "page", parent: "d:" + projects.databaseID, sk, text: `Project ${i}`, createdAt: now, updatedAt: now } as Block })));
    const [t1, t2] = store.children("d:" + tasks.databaseID);
    const rel = dbops.addProperty(store, tasks.databaseID, "Project", "relation")!;
    dbops.setRelationTarget(store, tasks.databaseID, rel, projects.databaseID);
    // Rollup über die Relation: zählt dieselben Zeilen wie im Worker
    const roll = dbops.addProperty(store, tasks.databaseID, "Count", "rollup")!;
    const titleProp = store.databases.get(projects.databaseID)!.properties.find((p) => p.type === "title")!.id;
    dbops.setRollup(store, tasks.databaseID, roll, { relationPropertyID: rel, targetPropertyID: titleProp, function: "countAll" });
    setRelation(store, t1!, rel, ["P7"]);

    const opened = host.openPage(tasks.blockID);
    const rows = opened.records.filter((x) => x.kind === "block" && (x.data as Block).parent === "d:" + projects.databaseID).map((x) => x.data.id);
    expect(rows).toEqual(["P7"]);
    expect(opened.records.length).toBeLessThan(50);
    const r = replica(opened);
    expect(linkedTitles(r, tasks.databaseID, t1!, rel)).toEqual(["Project 7"]);
    const rollOf = (s: WorkspaceStore) => { const db = s.databases.get(tasks.databaseID)!; return new QueryEngine(s).value(s.blocks.get(t1!)!, db.properties.find((p) => p.id === roll)!, db); };
    expect(rollOf(r)).toEqual(rollOf(store));

    // Änderungen an nicht verknüpften Zielzeilen gehen nicht an die Seite
    host.flush();
    sent.length = 0;
    store.transact("t", (tx) => tx.update("P8", (b) => { b.text = "Other"; }));
    host.flush();
    const upserted = () => sent.flatMap((e) => (e.type === "pageChanges" && e.pageID === tasks.blockID ? e.upserts : [])).map((x) => (x.kind === "workspace" ? "" : x.data.id));
    expect(upserted()).toEqual([]);

    // Neue Verknüpfung holt genau die neue Zielzeile nach, ohne den Teilbaum der Seite neu zu gehen
    const h = host as unknown as { refreshSyncedDeps(p: string): void };
    const orig = h.refreshSyncedDeps.bind(host);
    let walks = 0;
    h.refreshSyncedDeps = (p) => { walks++; orig(p); };
    setRelation(store, t2!, rel, ["P900", "P7"]);
    host.flush();
    expect(upserted().filter((id) => id.startsWith("P"))).toEqual(["P900"]);
    expect(walks).toBe(0);
  });

  it("BSD-666: relationCandidates sucht im Worker und holt die Treffer in die Replik; das Ziel ohne Zeilen", async () => {
    const { host, store, page, sent } = await setup();
    const tasks = dbops.createDatabase(store, { parent: "b:" + page("Home"), title: "Tasks", sampleRows: 1 });
    const projects = dbops.createDatabase(store, { parent: "b:" + page("Elsewhere"), title: "Projects", sampleRows: 0 });
    const other = dbops.createDatabase(store, { parent: "b:" + page("Third"), title: "Other", sampleRows: 3 });
    const now = store.now();
    const keys = keysBetween(30, undefined, undefined);
    store.transact("t", (tx) => keys.forEach((sk, i) => tx.put({ kind: "block", data: { id: `P${i}`, type: "page", parent: "d:" + projects.databaseID, sk, text: i % 10 === 3 ? `Garden ${i}` : `Project ${i}`, createdAt: now, updatedAt: now } as Block })));
    store.transact("t", (tx) => tx.update("P13", (b) => { b.props = { ...b.props, isTemplate: true }; }));
    const rel = dbops.addProperty(store, tasks.databaseID, "Project", "relation")!;
    dbops.setRelationTarget(store, tasks.databaseID, rel, projects.databaseID);
    host.openPage(tasks.blockID);
    host.flush();

    const found = host.relationCandidates(tasks.blockID, projects.databaseID, "garden", 50, ["P23"]);
    expect(found.found).toBe(true);
    expect(found.ids).toEqual(["P3"]);
    expect(found.records.map((x) => x.data.id).filter((id) => /^P\d/.test(id))).toEqual(["P3"]);
    expect(host.relationCandidates(tasks.blockID, projects.databaseID, "", 5).ids).toEqual(["P0", "P1", "P2", "P3", "P4"]);
    // auch schon geschickte Zeilen: ein zweites Fenster auf derselben Seite kennt sie noch nicht (Astra E18-019)
    expect(host.relationCandidates(tasks.blockID, projects.databaseID, "garden", 50).records.map((x) => x.data.id)).toEqual(expect.arrayContaining(["P3", "P23"]));
    // dasselbe Fenster oder ein zweites öffnet die Seite noch einmal: die angebotenen Zeilen folgen weiter
    host.openPage(tasks.blockID);
    // Änderungen an angebotenen Zeilen folgen der Seite
    sent.length = 0;
    store.transact("t", (tx) => tx.update("P3", (b) => { b.text = "Garden shed"; }));
    host.flush();
    expect(sent.some((e) => e.type === "pageChanges" && e.upserts.some((x) => x.data.id === "P3"))).toBe(true);

    // neues Relationsziel: nur Datenbank-Record und Besitzer-Kette, keine Zeilen
    const target = host.relationCandidates(tasks.blockID, other.databaseID, "", 0);
    expect(target.found).toBe(true);
    expect(target.ids).toEqual([]);
    const got = target.records.map((x) => x.data.id);
    expect(got).toEqual(expect.arrayContaining([other.databaseID, other.blockID]));
    for (const row of store.children("d:" + other.databaseID)) expect(got).not.toContain(row);
    expect(host.relationCandidates("not-open", projects.databaseID, "", 5).found).toBe(false);
  });

  it("eine Zeilenseite zeigt die Relationen ihrer Datenbank", async () => {
    const { host, store, page } = await setup();
    const home = page("Home");
    const tasks = dbops.createDatabase(store, { parent: "b:" + home, title: "Tasks", sampleRows: 1 });
    const projects = dbops.createDatabase(store, { parent: "b:" + home, title: "Projects", sampleRows: 1 });
    const [task] = store.children("d:" + tasks.databaseID);
    const [p1] = store.children("d:" + projects.databaseID);
    const rel = dbops.addProperty(store, tasks.databaseID, "Project", "relation")!;
    dbops.setRelationTarget(store, tasks.databaseID, rel, projects.databaseID);
    setRelation(store, task!, rel, [p1!]);
    const ids = host.openPage(task!).records.map((x) => (x.kind === "workspace" ? "" : x.data.id));
    expect(ids).toEqual(expect.arrayContaining([projects.databaseID, p1]));
  });
});
