// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zwei ändern dasselbe, ohne voneinander zu wissen, und gleichen danach ab (#602, #604). Ohne Echtzeit-Text, also so, wie
// es nach einer Zeit ohne Netz zusammenkommt.
import { addOption, createDatabase, createPage, deleteOption, plainText, type Block, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import { startApp, TOKEN } from "./helpers.js";

let cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

async function setup() {
  const app = await startApp();
  cleanup.push(() => app.close());
  const store = app.sync.store, page = createPage(store, { title: "Liste" }), now = store.now();
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: "hello world", createdAt: now, updatedAt: now } as Block }));
  const device = async (node: string) => {
    const ws = openWorkspace(openNodeDatabase(":memory:"), { node, propertyRecords: store.propertyRecords });
    let meanwhile: (() => void) | undefined;
    const sync = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: TOKEN, fetch: (input, init) => {
      if (String(input).includes("/push")) { const run = meanwhile; meanwhile = undefined; run?.(); }
      return fetch(input, init);
    } });
    await sync.syncOnce();
    return { store: ws.store, sync, /** Geschieht, während die nächste Änderung zum Server unterwegs ist. */ duringPush: (run: () => void) => { meanwhile = run; } };
  };
  return { store, page, device };
}

describe("Enter mitten im Wort, während jemand anderes dieselbe Zeile ändert", () => {
  const cases: [string, string, string[]][] = [
    ["hängt ans Wort an", "hello worlds", ["hello wors", "ld"]],
    ["tippt hinter der Stelle", "hello worlXd", ["hello worX", "ld"]],
    ["tippt vor der Stelle", "hello wXorld", ["hello wXor", "ld"]],
    ["schreibt ein neues Wort", "hello world again", ["hello wor again", "ld"]],
  ];
  it.each(cases.flatMap((c) => [[...c, "Enter"], [...c, "Tippen"]] as const))("%s: Nichts fehlt, nichts steht doppelt", async (_, edited, want, first) => {
    const t = await setup(), a = await t.device("AAAA0001"), b = await t.device("BBBB0002");
    a.store.transact("Enter", (tx) => {
      tx.put({ kind: "block", data: { ...a.store.blocks.get("x")!, id: "y", sk: "a1", text: "ld" } });
      tx.update("x", (x) => { x.text = "hello wor"; });
    });
    b.store.setText("x", edited);
    for (const d of first === "Enter" ? [a, b] : [b, a]) await d.sync.syncOnce();
    for (const d of [a, b, a, b]) await d.sync.syncOnce();
    const lines = (s: WorkspaceStore) => s.children("b:" + t.page).map((id) => plainText(s.blocks.get(id)?.text));
    expect([t.store, a.store, b.store].map(lines)).toEqual([want, want, want]);
  });
});

it.each([["davor", false, false], ["während des Sendens", true, false], ["davor, und löscht eine", false, true], ["während des Sendens, und löscht eine", true, true]])("Server und Gerät legen zugleich eine Option an (Server %s): Beide bleiben", async (_, racing, removes) => {
  const t = await setup(), { databaseID } = createDatabase(t.store, { parent: "b:" + t.page, title: "T" });
  const tags = t.store.databases.get(databaseID)!.properties.find((p) => p.type === "multiSelect")!.id;
  const names = (s: WorkspaceStore) => s.databases.get(databaseID)!.properties.find((p) => p.id === tags)!.options!.map((o) => o.name).sort();
  const before = names(t.store), old = addOption(t.store, databaseID, tags, "old")!;
  const a = await t.device("AAAA0001");
  const server = () => { if (removes) deleteOption(t.store, databaseID, tags, old); addOption(t.store, databaseID, tags, "server"); };
  addOption(a.store, databaseID, tags, "device");
  if (racing) a.duringPush(server);
  else server();
  for (let i = 0; i < 4; i++) await a.sync.syncOnce();
  const want = [...before, "device", "server", ...(removes ? [] : ["old"])].sort();
  expect([names(t.store), names(a.store)]).toEqual([want, want]);
});
