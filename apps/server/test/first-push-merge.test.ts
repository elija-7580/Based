// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der erste Push eines Geräts mit vielen Seiten dauert auf einer langsamen Leitung. Andere haben die Seiten schon und
// ändern sie, während hier noch auf die Antwort gewartet und weitergearbeitet wird: Beide Änderungen bleiben.
// Gefunden vom Absturz-Dauertest (crash-soak.test.ts): Aus „A-run-1 · B-run-7“ wurde „A-run-123“.
import { createPage, movePages, renamePage } from "@based/core";
import { openWorkspace, SyncClient, type SqlDatabase } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import { startApp, TOKEN } from "./helpers.js";

let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; });

/** Der nächste Zeitstempel ist sicher ein späterer. */
const later = () => new Promise((r) => setTimeout(r, 5));

function device(url: string, node: string, db: SqlDatabase = openNodeDatabase(), net: typeof fetch = fetch) {
  const { store, persistence } = openWorkspace(db, { node });
  const client = new SyncClient(store, persistence, { baseURL: url, token: TOKEN, fetch: net });
  return { store, db, sync: () => client.syncOnce() };
}

/** `reply`: Was geschieht, während die Antwort auf den ersten Push von A unterwegs ist, nachdem B umbenannt hat. */
async function firstPush(others: number, o: { infoFails?: boolean; replyLost?: boolean } = {}) {
  const app = await startApp();
  close = () => app.close();
  const b = device(app.url, "B");
  await b.sync();
  let pushes = 0, page = "", target = "";
  const move = () => movePages(a.store, [page], { kind: "page", id: target });
  let a = device(app.url, "A", undefined, async (input, init) => {
    const path = String(input);
    if (o.infoFails && pushes === 0 && path.includes("/sync/v2/info")) throw new TypeError("fetch failed (test)");
    const res = await fetch(input, init);
    if (!path.includes("/sync/v2/push") || ++pushes > 1) return res;
    await b.sync();
    renamePage(b.store, page, "A-run-1 · B-run-7");
    await b.sync();
    await later();
    if (o.replyLost) throw new TypeError("fetch failed (test)");
    move();
    return res;
  });
  page = createPage(a.store, { title: "A-run-1" });
  target = createPage(a.store, { title: "A-run-2" });
  for (let i = 0; i < others; i++) createPage(a.store, { title: `A-run-${i + 3}` });
  await a.sync().catch((e: unknown) => { if (!o.replyLost) throw e; });
  if (o.replyLost) {
    // Abgestürzt, bevor die Antwort da war: dieselbe Datei, ein neuer Prozess
    a = device(app.url, "A", a.db);
    move();
  }
  const state = (s: typeof b.store) => ({ text: s.blocks.get(page)?.text, parent: s.blocks.get(page)?.parent });
  return { a, b, page, state, server: () => state(app.sync.store), moved: "b:" + target };
}

for (const others of [10, 250]) {
  describe(`Erster Push mit ${others} weiteren Seiten`, () => {
    for (const [what, o] of [["Antwort kommt spät", {}], ["Auskunft des Servers fiel aus", { infoFails: true }], ["Absturz vor der Antwort", { replyLost: true }]] as const) {
      for (const first of ["A", "B"] as const) {
        it(`${what}, danach gleicht ${first} zuerst ab: Umbenennen dort und Verschieben hier bleiben`, async () => {
          const { a, b, page, state, server, moved } = await firstPush(others, o);
          if (first === "A") await a.sync();
          renamePage(b.store, page, "A-run-1 · B-run-23");
          for (let i = 0; i < 3; i++) for (const d of first === "A" ? [a, b] : [b, a]) await d.sync();
          expect(server()).toEqual({ text: "A-run-1 · B-run-23", parent: moved });
          expect(state(a.store)).toEqual(server());
          expect(state(b.store)).toEqual(server());
        });
      }
    }
  });
}
