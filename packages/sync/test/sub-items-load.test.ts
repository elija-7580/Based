// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #959: Was doppelte Unterzeilen-Paare zusammenlegt, lädt erst bei Bedarf nach. Fehlt es, darf der Abgleich nicht stehen bleiben.
import { expect, it, vi } from "vitest";
import { addRow, createDatabase, deleteProperty, setSubItems, subItemsOf, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

const part = vi.hoisted(() => ({ asked: 0, missing: false }));
vi.mock("@based/core/sub-items-unite", async (load) => {
  part.asked += 1;
  if (part.missing) throw new Error("Failed to fetch dynamically imported module");
  return load();
});

function setup() {
  let clock = 1_800_000_000_000;
  const server = new FakeServer({ propertyRecords: true });
  server.store.clock.wallClock = () => (clock += 1);
  const device = (node: string) => {
    const log: string[] = [], { store, persistence } = openWorkspace(openNodeDatabase(), { node, propertyRecords: true });
    store.clock.wallClock = () => (clock += 1);
    return { store, log, sync: new SyncClient(store, persistence, { baseURL: "https://based.test/", token: server.token, fetch: server.fetch, log: (_, text) => log.push(text) }) };
  };
  const a = device("AAAAAAAA"), b = device("BBBBBBBB");
  const { databaseID } = createDatabase(a.store, { parent: "w", title: "Trips", sampleRows: 0 });
  addRow(a.store, databaseID, { title: "Lisbon" });
  const db = (s: WorkspaceStore) => s.databases.get(databaseID)!, view = (s: WorkspaceStore) => [...s.views.values()].find((v) => v.databaseID === databaseID)!;
  const on = (d: typeof a) => { setSubItems(d.store, view(d.store).id, true); return subItemsOf(db(d.store), view(d.store))!; };
  const relations = (d: typeof a) => db(d.store).properties.filter((p) => p.type === "relation").map((p) => p.name);
  const settle = async (devices = [a, b]) => { for (let i = 0; i < 4; i++) for (const d of devices) { clock += 60_000; await d.sync.syncOnce(); } };
  return { a, b, databaseID, on, relations, settle };
}

it("ohne Relation innerhalb einer Datenbank fragt der Abgleich nicht danach", async () => {
  const m = setup();
  await m.settle();
  expect(part.asked).toBe(0);
});

it("kommt der Teil nicht, gleicht das Gerät trotzdem ab und legt das Paar später zusammen", async () => {
  const m = setup();
  part.missing = true;
  await m.settle();
  // A hat ein Paar angelegt und gelöscht, B nie davon gehört; dann schalten beide ein
  const old = m.on(m.a);
  await m.settle([m.a]);
  for (const p of [old.parent, old.children]) deleteProperty(m.a.store, m.databaseID, p.id);
  m.on(m.a);
  m.on(m.b);
  await m.settle();
  for (const d of [m.a, m.b]) {
    expect(m.relations(d).sort()).toEqual(["Parent item", "Parent item", "Sub-items", "Sub-items"]);
    expect(d.log.some((text) => text.includes("could not check for duplicate sub-item columns"))).toBe(true);
  }
  part.missing = false;
  await m.settle();
  for (const d of [m.a, m.b]) expect(m.relations(d)).toEqual(["Parent item", "Sub-items"]);
});
