// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Echtzeit-Text an einem Block, dessen großer erster Push noch nicht bestätigt ist: Was der Server über Yjs schon hat,
// steht nach dem Abgleich nur einmal da, und was hier sonst geändert wurde, bleibt.
import { createPage, plainText, setPageIcon, type Block } from "@based/core";
import { openWorkspace, SyncClient, type SqlDatabase } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import { startApp, TOKEN } from "./helpers.js";

const closing: (() => unknown)[] = [];
afterEach(async () => { for (const end of closing.splice(0).reverse()) await end(); });
const later = () => new Promise((r) => setTimeout(r, 5));
const gone = () => { throw new TypeError("fetch failed (test)"); };

function device(url: string, node: string, net: typeof fetch = fetch, db: SqlDatabase = openNodeDatabase()) {
  const { store, persistence } = openWorkspace(db, { node });
  const client = new SyncClient(store, persistence, { baseURL: url, token: TOKEN, fetch: net });
  const change = (id: string, to: Partial<Block>) => store.transact("Edit", (tx) => tx.put({ kind: "block", data: { ...store.blocks.get(id)!, ...to } as Block }));
  return { store, persistence, change, sync: () => client.syncOnce() };
}
type Store = ReturnType<typeof device>["store"];
const look = (s: Store) => ({ text: plainText(s.blocks.get("x")?.text), type: s.blocks.get("x")?.type, color: (s.blocks.get("x") as { color?: string } | undefined)?.color });

/** A hat 250 Seiten und den Block „x“ („milk“). `live`: Was geschieht, bevor die Antwort auf den ersten Push da ist. */
async function typing(replyLost: boolean, live: (o: { a: ReturnType<typeof device>; b: ReturnType<typeof device>; server: Store; page: string }) => Promise<void>) {
  const app = await startApp();
  closing.push(() => app.close());
  const b = device(app.url, "B");
  await b.sync();
  let pushes = 0;
  const a = device(app.url, "A", async (input, init) => {
    const res = await fetch(input, init);
    if (!String(input).includes("/sync/v2/push") || ++pushes > 1) return res;
    if (replyLost) gone();
    await live({ a, b, server: app.sync.store, page });
    return res;
  });
  const page = createPage(a.store, { title: "Liste" }), now = a.store.now();
  a.store.transact("New", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: "milk", createdAt: now, updatedAt: now } as Block }));
  for (let i = 0; i < 250; i++) createPage(a.store, { title: `x${i}` });
  await a.sync().catch((e: unknown) => { if (!replyLost) throw e; });
  if (replyLost) await live({ a, b, server: app.sync.store, page });
  for (let i = 0; i < 4; i++) for (const d of [a, b]) await d.sync();
  const end = look(app.sync.store);
  for (const d of [a, b]) expect(look(d.store)).toEqual(end);
  return end;
}

describe("Echtzeit-Text, während der erste große Push unbestätigt ist", () => {
  for (const replyLost of [true, false]) for (const confirmed of [true, false]) for (const more of [false, true]) {
    it(`${replyLost ? "Antwort verloren" : "Antwort kommt spät"}, Live-Text ${confirmed ? "bestätigt" : "ohne Bestätigung"}${more ? ", danach getrennt weitergeschrieben" : ""}: nichts steht doppelt da`, async () => {
      const end = await typing(replyLost, async ({ a, b, server, page }) => {
        await b.sync();
        setPageIcon(b.store, page, "🔵");
        b.change("x", { type: "heading1" });
        await b.sync();
        await later();
        a.change("x", { color: "red" } as Partial<Block>);
        await later();
        // Beide im selben Dokument: A schreibt „ tea“, der Server hat es
        server.setText("x", "milk tea");
        a.store.setText("x", "milk tea");
        a.persistence.sentLive([["x", "milk tea"]], confirmed);
        await later();
        if (more) a.store.setText("x", "milk tea now");
        await later();
        server.setText("x", "milk tea bread");
        await later();
      });
      for (const word of ["milk", "tea"]) expect(end.text.split(word), end.text).toHaveLength(2);
      expect(end.text).toContain("bread");
    });
  }

  it("Antwort verloren, Live-Text kam nie an: Der eigene ältere Stand vom Server nimmt ihn nicht zurück", async () => {
    const end = await typing(true, async ({ a }) => {
      a.change("x", { color: "red" } as Partial<Block>);
      a.store.setText("x", "milk tea");
      a.persistence.sentLive([["x", "milk tea"]], false);
      await later();
    });
    expect(end).toMatchObject({ text: "milk tea", color: "red" });
  });
});
