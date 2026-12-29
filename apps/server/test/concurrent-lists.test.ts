// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tags, Teamspaces und Favoriten von mehreren Geräten zugleich, am echten Server: eigene Geräte, ein Gast, der die
// Datenbank bearbeiten darf, und einer, der nur liest. Die Regeln selbst: packages/sync/test/concurrent-lists.test.ts
import { addOption, canonicalStringify, createDatabase, createPage, createTeamspace, deleteOption, setFavorite, type RecordKeyString } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it } from "vitest";
import { startApp, TOKEN } from "./helpers.js";

let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; });

async function setup() {
  const app = await startApp();
  close = () => app.close();
  const store = app.sync.store, page = createPage(store, { title: "Projekt" });
  const { databaseID } = createDatabase(store, { parent: "b:" + page, title: "Aufgaben" });
  const tags = store.databases.get(databaseID)!.properties.find((p) => p.type === "multiSelect")!.id;
  const device = async (node: string, token = TOKEN) => {
    const ws = openWorkspace(openNodeDatabase(":memory:"), { node, propertyRecords: store.propertyRecords });
    const sync = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token, fetch });
    await sync.syncOnce();
    return { ...ws, sync };
  };
  type Device = Awaited<ReturnType<typeof device>>;
  const options = (s: Device["store"]) => (s.databases.get(databaseID)!.properties.find((p) => p.id === tags)!.options ?? []).map((o) => o.name);
  /** Zweimal ringsum, dann ist Ruhe: Ein weiterer Durchgang schreibt nichts mehr. */
  const settle = async (...all: Device[]) => {
    for (let i = 0; i < 3; i++) for (const d of all) await d.sync.syncOnce();
    const seq = app.sync.persistence.maxSeq();
    for (const d of all) await d.sync.syncOnce();
    expect(app.sync.persistence.maxSeq()).toBe(seq);
    for (const d of all) for (const id of d.store.propertyRecords ? [`property:${databaseID}/${tags}`, `database:${databaseID}`] : [`database:${databaseID}`]) {
      const key = id as RecordKeyString, here = d.store.record(key);
      expect(here && canonicalStringify(here)).toBe(canonicalStringify(store.record(key)!));
    }
  };
  const guest = (role: "edit" | "view") => app.share.createLink("access", page, role, { kind: "owner" }).secret!;
  return { app, store, page, databaseID, tags, device, options, settle, guest };
}

it("zwei Geräte legen gleichzeitig Tags, Teamspaces und Favoriten an: alles bleibt", async () => {
  const t = await setup(), a = await t.device("AAAA0001"), b = await t.device("BBBB0002"), other = createPage(t.store, { title: "Zweite" });
  await a.sync.syncOnce();
  await b.sync.syncOnce();
  createTeamspace(a.store, "Zuvor");
  await t.settle(a, b);
  for (const [d, name, id] of [[a, "A", t.page], [b, "B", other]] as const) {
    addOption(d.store, t.databaseID, t.tags, name);
    createTeamspace(d.store, `Team ${name}`);
    setFavorite(d.store, [id], true);
  }
  await Promise.all([a.sync.syncOnce(), b.sync.syncOnce()]);
  await t.settle(a, b);
  expect(t.options(t.store).sort()).toEqual(["A", "B"]);
  expect(t.store.workspace.teamspaces?.map((s) => s.name).sort()).toEqual(["Team A", "Team B", "Zuvor"]);
  expect([...t.store.workspace.favorites].sort()).toEqual([t.page, other].sort());
});

it("ein Gast, der bearbeiten darf, und ein eigenes Gerät: beide Tags bleiben, Entferntes bleibt weg", async () => {
  const t = await setup(), a = await t.device("AAAA0001"), g = await t.device("GAST0002", t.guest("edit"));
  const old = addOption(a.store, t.databaseID, t.tags, "alt")!;
  await t.settle(a, g);
  await new Promise((r) => setTimeout(r, 5));
  addOption(g.store, t.databaseID, t.tags, "vom Gast");
  addOption(a.store, t.databaseID, t.tags, "eigener");
  deleteOption(a.store, t.databaseID, t.tags, old);
  await t.settle(a, g);
  expect(t.options(t.store).sort()).toEqual(["eigener", "vom Gast"]);
});

it("wer nur lesen darf, ändert nichts, auch nicht über das Zusammenführen", async () => {
  const t = await setup(), a = await t.device("AAAA0001"), g = await t.device("GAST0002", t.guest("view"));
  addOption(g.store, t.databaseID, t.tags, "darf nicht");
  addOption(a.store, t.databaseID, t.tags, "eigener");
  await t.settle(a, g);
  await t.settle(g, a);
  expect(t.options(t.store)).toEqual(["eigener"]);
  expect(t.options(g.store)).toEqual(["eigener"]);
});
