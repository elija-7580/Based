// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der erste Abgleich eines neuen Telefons holt keine gelöschten Seiten zurück (#578, #619). Ausgeliefert ist der Weg ohne
// `firstPull`; first-pull.test.ts prüft vor allem den anderen. Hier gilt dasselbe für beide.
import { afterEach, describe, expect, it } from "vitest";
import { createPage, deleteForever, recordKey, trashedPages, trashPages, WorkspaceStore, type WireRecord } from "@based/core";
import { SqlitePersistence, SyncClient, type SyncClientOptions } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { startApp, TOKEN } from "./helpers.js";

/** So viele, dass der erste Abgleich mehrere Runden braucht (`limit=5000`). */
const FILLER = 11_000;
const ROUND = "limit=5000";
const GONE = ["gone", "gone-text", "gone-child"];

let apps: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(apps.map((a) => a.close()));
  apps = [];
});

const block = (id: string, type: string, parent: string, sk = "a0"): WireRecord => ({ kind: "block", data: { id, type, parent, sk, text: `text of ${id}`, createdAt: 0, updatedAt: 0 } } as WireRecord);

/** Ein Workspace, in dem schon gelöscht wurde: eine Seite samt Unterseite endgültig, eine liegt im Papierkorb. */
async function workspace(firstPull: boolean, purge: "before" | "later" = "before") {
  const app = await startApp({ firstPull });
  apps.push(app);
  const store = app.sync.store;
  const put = (records: WireRecord[]) => store.transact("Seed", (tx) => { for (const r of records) tx.put(r); }, { undoable: false });
  // Den unberührten Standard-Workspace nennt der `pull` nicht, ein Gerät behält dann seinen eigenen Zeitstempel.
  put([{ kind: "workspace", data: { ...store.workspace, name: "Seed" } } as WireRecord]);
  put([block("gone", "page", "w", "a1"), block("gone-text", "text", "b:gone"), block("gone-child", "page", "b:gone", "a1"), block("binned", "page", "w", "a2"), block("binned-text", "text", "b:binned")]);
  trashPages(store, ["gone", "binned"]);
  // Der lange Rest steht danach im Log: Nach der ersten Runde kennt ein Telefon die Seiten von oben schon.
  put([block("kept", "page", "w", "a0"), ...Array.from({ length: FILLER }, (_, n) => block(`fill-${n}`, "text", "b:kept", "a" + String(n).padStart(6, "0")))]);
  if (purge === "before") deleteForever(store, ["gone"]);
  return { app, store };
}

function phone(url: string, opts: Partial<SyncClientOptions> = {}, file = openNodeDatabase()) {
  const persistence = new SqlitePersistence(file);
  const store = new WorkspaceStore({ persistence, node: "phone", propertyRecords: true });
  return { store, file, client: new SyncClient(store, persistence, { baseURL: url, token: TOKEN, openPage: () => undefined, ...opts }) };
}
const contents = (store: WorkspaceStore) => Object.fromEntries(store.allRecords().map((r) => [recordKey(r), JSON.stringify(Object.entries(r.data).sort(([x], [y]) => (x < y ? -1 : 1)))]));

function expectStillDeleted(server: WorkspaceStore, device: WorkspaceStore) {
  for (const store of [server, device]) {
    expect(GONE.filter((id) => store.blocks.has(id))).toEqual([]);
    expect(trashedPages(store).map((b) => b.id)).toEqual(["binned"]);
    expect(store.blocks.has(`fill-${FILLER - 1}`)).toBe(true);
  }
  expect(contents(device)).toEqual(contents(server));
}

describe.each([["wie ausgeliefert", false], ["mit `firstPull`", true]])("Erster Abgleich eines Telefons, %s", (_, firstPull) => {
  it("Gelöschtes bleibt gelöscht, der Papierkorb bleibt Papierkorb, Eigenes kommt dazu", async () => {
    const { app, store } = await workspace(firstPull);
    const d = phone(app.url);
    const own = createPage(d.store, { title: "Written before pairing" });
    await d.client.syncOnce();
    await d.client.syncOnce();
    expect(store.blocks.get(own)?.text).toBe("Written before pairing");
    expectStillDeleted(store, d.store);
  }, 60_000);

  it("auch wenn der Server die Vermerke der Löschungen schon entfernt hat", async () => {
    const { app, store } = await workspace(firstPull);
    app.sync.compactTombstones(-1);
    const d = phone(app.url);
    await d.client.syncOnce();
    expect((await d.client.syncOnce()).pushed).toBe(0);
    expectStillDeleted(store, d.store);
  }, 60_000);

  it.each([["steht noch aus", false], ["ist schon entfernt", true]])("bricht die Leitung ab und wird erst dann endgültig gelöscht, gilt das nach dem Neustart (Vermerk %s)", async (_, compacted) => {
    const { app, store } = await workspace(firstPull, "later");
    let rounds = 0;
    const cut = phone(app.url, { fetch: (input, init) => (String(input).includes(ROUND) && ++rounds > 1 ? Promise.reject(new TypeError("fetch failed")) : fetch(input, init)) });
    await expect(cut.client.syncOnce()).rejects.toThrow("fetch failed");
    // Sonst prüfte der Rest nichts: Das Telefon kennt die Seite schon.
    expect(cut.store.blocks.has("gone")).toBe(true);
    deleteForever(store, ["gone"]);
    if (compacted) app.sync.compactTombstones(-1);
    const again = phone(app.url, {}, cut.file);
    expect(again.store.blocks.has("gone")).toBe(true);
    await again.client.syncOnce();
    expect((await again.client.syncOnce()).pushed).toBe(0);
    expectStillDeleted(store, again.store);
  }, 60_000);
});
