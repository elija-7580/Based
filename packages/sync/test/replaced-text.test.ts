// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Auf einem anderen Gerät wurde der ganze Text einer Seite ersetzt, und der Abgleich bricht zwischen dem Löschen des
// alten und dem Ankommen des neuen ab: Die Seite wartet auf ihren Text, sie ist nicht leer (#958).
import { describe, expect, it } from "vitest";
import { createDatabase, deleteForever, type WireRecord, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

const PAGE_SIZE = 10;
/** So viele fremde Blöcke liegen zwischen dem Löschen und dem neuen Text. */
const BETWEEN = 3 * PAGE_SIZE;

const block = (id: string, type: string, parent: string, sk = "a0"): WireRecord => ({ kind: "block", data: { id, type, parent, sk, text: `text of ${id}`, createdAt: 0, updatedAt: 0 } } as WireRecord);

for (const propertyRecords of [true, false]) for (const lazy of [true, false]) describe(`Ersetzter Text unterwegs (Spalten ${propertyRecords ? "als Records" : "im Datenbank-Record"}, ${lazy ? "nach Bedarf geladen" : "ganz geladen"})`, () => {
  /** Ein Gerät, das alles hat: eine Seite und eine Zeile mit je zwei Blöcken, dazu eine Seite nur zum Füllen. */
  async function synced() {
    const server = new FakeServer({ propertyRecords });
    const write = (store: WorkspaceStore, records: readonly WireRecord[], gone: readonly string[] = []) =>
      store.transact("Edit", (tx) => { for (const id of gone) tx.remove(`block:${id}`); for (const r of records) tx.put(r); }, { undoable: false });
    const { databaseID } = createDatabase(server.store, { parent: "w", title: "Trips", sampleRows: 0 });
    write(server.store, [
      block("other", "page", "w", "a0"), block("plan", "page", "w", "a1"), block("row", "page", `d:${databaseID}`),
      ...["plan", "row"].flatMap((page) => [block(`${page}-1`, "text", `b:${page}`, "a0"), block(`${page}-2`, "toggle", `b:${page}`, "a1"), block(`${page}-3`, "text", `b:${page}-2`)]),
    ]);
    const line = { stopAfter: Infinity, endsWithPush: false }, file = openNodeDatabase();
    const open = () => {
      const { store, persistence } = openWorkspace(file, { node: "phone", propertyRecords, lazy });
      const client = new SyncClient(store, persistence, {
        baseURL: "https://based.test/", token: server.token, pageSize: PAGE_SIZE,
        fetch: async (input, init) => {
          const url = new URL(String(input));
          if (Number(url.searchParams.get("after") ?? -1) >= line.stopAfter) throw new TypeError("fetch failed");
          const reply = await server.fetch(input, init);
          if (line.endsWithPush && url.pathname.endsWith("/push")) line.stopAfter = 0;
          return reply;
        },
      });
      const left = () => file.all("SELECT key FROM meta WHERE CAST(key AS TEXT) LIKE 'sync.v2.arriv%'").map((r) => String(r.key));
      return { store, client, left, texts: (page: string) => store.children("b:" + page), arriving: (page: string) => client.textArriving(page) };
    };
    const device = open();
    await device.client.syncOnce();
    return {
      device, restart: open,
      remote: (records: readonly WireRecord[], gone: readonly string[] = []) => write(server.store, records, gone),
      fill: (name: string) => write(server.store, Array.from({ length: BETWEEN }, (_, n) => block(`${name}-${n}`, "text", "b:other", "b" + String(n).padStart(4, "0")))),
      /** Die Leitung bricht, sobald das Gerät über den jetzigen Stand des Servers hinaus lesen will. */
      stopHere: () => { line.stopAfter = server.persistence.maxSeq(); },
      /** Die Leitung bricht gleich nach der nächsten Antwort auf einen Push. */
      stopAfterPush: () => { line.stopAfter = Infinity; line.endsWithPush = true; },
      interrupted: (d: typeof device) => expect(d.client.syncOnce()).rejects.toThrow("fetch failed"),
      finish: async (d: typeof device) => { line.stopAfter = Infinity; line.endsWithPush = false; await d.client.syncOnce(); },
    };
  }
  const old = (page: string) => [`${page}-1`, `${page}-2`, `${page}-3`];

  it.each(["plan", "row"])("%s: nach dem Abbruch wartet der Text, auch nach einem Neustart, und danach steht der neue da", async (page) => {
    const m = await synced();
    m.remote([], old(page));
    m.fill("between");
    m.stopHere();
    m.fill("more");
    m.remote([block(`${page}-new`, "text", `b:${page}`)]);
    await m.interrupted(m.device);
    expect([m.device.texts(page), m.device.arriving(page)]).toEqual([[], true]);
    const again = m.restart();
    expect([again.texts(page), again.arriving(page), again.arriving("other")]).toEqual([[], true, false]);
    await m.finish(again);
    expect([again.texts(page), again.arriving(page), again.left()]).toEqual([[`${page}-new`], false, []]);
  });

  it("ein Gerät, das die Seite seit dem Start nicht geöffnet hat, und ein Text, der in zwei Teilen wegfällt", async () => {
    const m = await synced(), d = m.restart();
    m.remote([], ["plan-3", "plan-2"]);
    m.fill("between");
    m.stopHere();
    m.fill("more");
    await m.interrupted(d);
    // Der erste Block steht noch da
    expect([d.texts("plan"), d.arriving("plan")]).toEqual([["plan-1"], false]);
    m.remote([], ["plan-1"]);
    m.fill("again");
    m.stopHere();
    m.fill("rest");
    m.remote([block("plan-new", "text", "b:plan")]);
    const e = m.restart();
    await m.interrupted(e);
    expect([e.arriving("plan"), e.texts("plan"), e.arriving("row"), m.restart().arriving("plan")]).toEqual([true, [], false, true]);
    await m.finish(e);
    expect([e.texts("plan"), e.arriving("plan"), e.left()]).toEqual([["plan-new"], false, []]);
  });

  it("kommt der neue Text im selben Teil wie das Löschen, fehlt nichts", async () => {
    const m = await synced();
    m.remote([block("plan-new", "text", "b:plan")], old("plan"));
    m.fill("between");
    m.stopHere();
    m.fill("more");
    await m.interrupted(m.device);
    for (const d of [m.device, m.restart()]) expect([d.texts("plan"), d.arriving("plan")]).toEqual([["plan-new"], false]);
  });

  it("eine wirklich geleerte Seite ist leer, sobald der Abgleich fertig ist", async () => {
    const m = await synced();
    m.remote([], old("plan"));
    m.fill("between");
    m.stopHere();
    m.fill("more");
    await m.interrupted(m.device);
    expect(m.device.arriving("plan")).toBe(true);
    await m.finish(m.device);
    for (const d of [m.device, m.restart()]) expect([d.texts("plan"), d.arriving("plan"), d.left()]).toEqual([[], false, []]);
  });

  it("was hier geleert oder gelöscht wird, wartet auf nichts", async () => {
    const m = await synced();
    m.remote([], ["plan-3", "plan-2", ...old("row")]);
    m.fill("between");
    m.stopHere();
    m.fill("more");
    await m.interrupted(m.device);
    m.device.store.transact("Empty", (tx) => tx.remove("block:plan-1"));
    deleteForever(m.device.store, ["row"]);
    for (const d of [m.device, m.restart()]) expect([d.texts("plan"), d.arriving("plan"), d.store.blocks.has("row"), d.arriving("row")]).toEqual([[], false, false, false]);
  });

  it("nimmt die Antwort auf einen Push der Seite den letzten Block, wartet sie genauso", async () => {
    const m = await synced();
    m.remote([], ["plan-3", "plan-2"]);
    m.fill("between");
    m.stopHere();
    m.fill("more");
    await m.interrupted(m.device);
    // Hier geändert, danach dort gelöscht: Die Löschung ist neuer.
    m.device.store.transact("Typing", (tx) => tx.update("plan-1", (b) => { b.text = "typed here"; }));
    await new Promise((done) => setTimeout(done, 5));
    m.remote([], ["plan-1"]);
    m.fill("again");
    m.remote([block("plan-new", "text", "b:plan")]);
    m.stopAfterPush();
    await m.interrupted(m.device);
    expect([m.device.texts("plan"), m.device.arriving("plan"), m.restart().arriving("plan")]).toEqual([[], true, true]);
    await m.finish(m.device);
    expect([m.device.texts("plan"), m.device.arriving("plan"), m.device.left()]).toEqual([["plan-new"], false, []]);
  });
});
