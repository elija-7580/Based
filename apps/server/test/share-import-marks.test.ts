// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Merkfelder des Imports (`importedSchema` & Co.) und Gäste: sie nennen auch gelöschte Spalten und Formelwerte und gehen
// deshalb nie an einen Gast. Ändert ein Gast den Record, bleiben sie auf dem Server unversehrt.
import { dbops, keyOf, type WireRecord } from "@based/core";
import { afterEach, describe, expect, it } from "vitest";
import { get, post, startApp } from "./helpers.js";

let apps: { close: () => Promise<void> }[] = [];
afterEach(async () => { for (const a of apps) await a.close(); apps = []; });

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const SECRET = /Secret salary|importedSchema|importViews|importFingerprint|notionEdited|notionParent|notionPage|notionFormulaValues/;

async function setup() {
  const app = await startApp();
  apps.push(app);
  const store = app.sync.store;
  const shared = app.pages.create({ title: "Team", markdown: "Hello" });
  const made = dbops.createDatabase(store, { parent: "b:" + shared, title: "People" });
  const row = dbops.addRow(store, made.databaseID)!;
  const view = [...store.views.values()].find((v) => v.databaseID === made.databaseID)!;
  store.transact("Marks", (tx) => {
    const db = store.databases.get(made.databaseID)!;
    tx.put({ kind: "database", data: { ...db, importedSchema: { title: "People", properties: [{ id: "gone", name: "Secret salary", type: "number" }] } } });
    tx.put({ kind: "view", data: { ...view, importFingerprint: "f1" } });
    tx.update(view.blockID, (b) => { Object.assign(b, { importViews: { ids: [view.id], sortKeys: {} }, importFingerprint: "f2" }); });
    tx.update(row, (b) => { Object.assign(b, { importFingerprint: "f3", notionEdited: "2026-01-01T00:00:00.000Z", notionParent: "elsewhere", notionPage: "p", notionFormulaValues: { gone: { type: "number", number: 7 } }, importPending: "zip" }); });
  });
  const guest = bearer(app.share.createLink("access", shared, "edit", { kind: "owner" }).secret!);
  const records = async (path: string, headers?: Record<string, string>) => (await get(app.url + path, headers)).body!.records as WireRecord[];
  return { app, store, shared, databaseID: made.databaseID, row, view, guest, records };
}

describe("Gäste und Merkfelder des Imports", () => {
  it("Pull und Snapshot nennen sie nicht, der Besitzer bekommt sie weiter", async () => {
    const { databaseID, row, view, guest, records } = await setup();
    for (const path of ["/sync/v2/pull?after=0&limit=5000", "/share/v1/snapshot"]) {
      const got = await records(path, guest);
      expect(got.map((r) => keyOf(r.kind, r.data.id))).toEqual(expect.arrayContaining([keyOf("database", databaseID), keyOf("view", view.id), keyOf("block", row)]));
      expect(JSON.stringify(got)).not.toMatch(SECRET);
      // Danach sperrt die Oberfläche eine Seite, deren Inhalt noch fehlt: das muss auch der Gast wissen.
      expect(got.find((r) => r.data.id === row)!.data).toMatchObject({ importPending: "zip" });
    }
    expect(JSON.stringify(await records("/sync/v2/pull?after=0&limit=5000"))).toMatch(/Secret salary/);
  });

  it("eine hineingewanderte Seite bringt sie nicht mit", async () => {
    const { app, store, shared, databaseID, guest, records } = await setup();
    const priv = app.pages.create({ title: "Elsewhere", markdown: "x" });
    const container = store.databases.get(databaseID)!.blockID;
    store.transact("Out", (tx) => tx.update(container, (b) => { b.parent = "b:" + priv; }));
    const next = (await get(`${app.url}/sync/v2/pull?after=0&limit=5000`, guest)).body!.next as number;
    store.transact("In", (tx) => tx.update(priv, (b) => { b.parent = "b:" + shared; }));
    const got = await records(`/sync/v2/pull?after=${next}`, guest);
    expect(got.some((r) => r.data.id === databaseID)).toBe(true);
    expect(JSON.stringify(got)).not.toMatch(SECRET);
  });

  it("eine Änderung des Gastes löscht oder fälscht sie nicht", async () => {
    const { app, store, databaseID, guest, records } = await setup();
    const mine = (await records("/sync/v2/pull?after=0&limit=5000", guest)).find((r) => r.data.id === databaseID)!;
    const later = { millis: Date.now(), counter: 0, node: "guest" };
    const push = (data: object) => post(`${app.url}/sync/v2/push`, { records: [{ kind: "database", data }], deletions: [] }, guest);
    expect((await push({ ...mine.data, title: "Crew", stamp: later })).status).toBe(200);
    expect(store.databases.get(databaseID)).toMatchObject({ title: "Crew", importedSchema: { properties: [{ name: "Secret salary" }] } });
    await push({ ...mine.data, title: "Crew 2", stamp: { ...later, counter: 1 }, importedSchema: { properties: [] } });
    expect(store.databases.get(databaseID)).toMatchObject({ title: "Crew 2", importedSchema: { properties: [{ name: "Secret salary" }] } });
    // Ein veralteter Stand bekommt die Fassung des Servers zurück, ebenfalls ohne Merkfelder.
    const stale = await push({ ...mine.data, title: "Old", stamp: { millis: 1, counter: 0, node: "guest" } });
    expect(JSON.stringify(stale.body!.newer)).toContain("Crew 2");
    expect(JSON.stringify(stale.body)).not.toMatch(SECRET);
  });

  it("auch eine abgelehnte Änderung nicht", async () => {
    const { app, shared, databaseID, records } = await setup();
    const viewer = bearer(app.share.createLink("access", shared, "view", { kind: "owner" }).secret!);
    const mine = (await records("/sync/v2/pull?after=0&limit=5000", viewer)).find((r) => r.data.id === databaseID)!;
    const r = await post(`${app.url}/sync/v2/push`, { records: [{ kind: "database", data: { ...mine.data, title: "No" } }], deletions: [] }, viewer);
    expect(r.body!.rejected).toHaveLength(1);
    expect(r.body!.newer).toHaveLength(1);
    expect(JSON.stringify(r.body)).not.toMatch(SECRET);
  });
});
