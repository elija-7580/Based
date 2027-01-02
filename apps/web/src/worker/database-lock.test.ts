// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Lock database“ im Store-Worker: Hier wird ein Umbenennen entschieden, egal welches Fenster fragt, und von hier
// erfahren die Seitenbäume aller Fenster, dass sich die Sperre geändert hat.
import { dbops, titleOf, type Outline } from "@based/core";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it } from "vitest";
import { StoreHost } from "./host.js";
import type { Event, RequestMessage } from "./protocol.js";

const hosts: StoreHost[] = [];
afterEach(() => { hosts.splice(0).forEach((h) => h.stop()); });

async function setup() {
  const file = openNodeDatabase(":memory:"), events: Event[] = [];
  const host = new StoreHost({ post: (e) => events.push(structuredClone(e)), open: async ({ device }) => ({ ...openWorkspace(file, { device }), persistent: true }) });
  hosts.push(host);
  let id = 0;
  const command = async (c: object) => {
    await host.handle({ type: "command", command: c, id: ++id } as unknown as RequestMessage);
    return events.flatMap((e) => (e.type === "reply" && e.id === id && e.ok ? [e.result] : []))[0];
  };
  await host.handle({ type: "init", id: ++id } as RequestMessage);
  const store = host.ws!.store;
  const db = dbops.createDatabase(store, { title: "Reading list", parent: "w", sampleRows: 0 });
  host.flush();
  const outlines = (): Outline[] => events.flatMap((e) => (e.type === "outline" ? [e.outline] : []));
  const lock = (locked: boolean) => { dbops.setDatabaseLocked(store, db.databaseID, locked); host.flush(); };
  const name = () => titleOf(store, db.blockID);
  return { store, host, command, db, outlines, lock, name };
}

it("weist ein Umbenennen ab, solange die Datenbank gesperrt ist, und legt keinen Schritt für ⌘Z an", async () => {
  const t = await setup();
  const rename = { op: "rename", id: t.db.blockID, title: "Winter reading" };
  t.lock(true);
  expect(await t.command(rename)).toBe(false);
  expect(await t.command({ ...rename, expectedTitle: "Reading list" })).toBe(false);
  expect(await t.command({ op: "undoable", command: rename })).toEqual({ ok: false });
  expect(t.name()).toBe("Reading list");
  t.lock(false);
  expect(await t.command({ op: "undoable", command: rename })).toMatchObject({ ok: true, step: expect.any(String) });
  expect(t.name()).toBe("Winter reading");
});

it("schickt die Gliederung, wenn sich die Sperre ändert, und nicht bei anderen Änderungen an der Datenbank", async () => {
  const t = await setup();
  const locked = () => t.outlines().at(-1)?.nodes[t.db.blockID]?.nameLocked;
  expect(locked()).toBeUndefined();
  t.lock(true);
  expect(locked()).toBe(true);
  const sent = t.outlines().length;
  t.store.transact("describe", (tx) => tx.put({ kind: "database", data: { ...t.store.databases.get(t.db.databaseID)!, description: "Books" } } as never));
  t.host.flush();
  expect(t.outlines()).toHaveLength(sent);
  t.lock(false);
  expect(locked()).toBeUndefined();
  expect(t.outlines().length).toBeGreaterThan(sent);
});
