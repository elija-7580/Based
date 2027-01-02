// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #781: Echte Wörter haben gemeinsame Buchstaben und Leerzeichen. Steht beim Server zufällig dasselbe Zeichen, heißt das
// nicht, dass das eigene dort angekommen ist: Was nur hier steht, darf beim Zusammenführen nicht verschwinden.
import { createPage, plainText, type Block } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it } from "vitest";
import { startApp, TOKEN } from "./helpers.js";

let cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

async function device(start: string) {
  const app = await startApp();
  cleanup.push(() => app.close());
  const store = app.sync.store, page = createPage(store, { title: "Liste" }), now = store.now();
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: start, createdAt: now, updatedAt: now } as Block }));
  const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "AAAA0001" });
  const sync = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: TOKEN });
  await sync.syncOnce();
  return {
    ws, store,
    settle: async () => {
      await sync.syncOnce();
      await sync.syncOnce();
      return [ws.store, store].map((s) => plainText(s.blocks.get("x")?.text));
    },
  };
}

/** Die Stände, die das Fenster beim Trennen nennt: Anschlag für Anschlag. */
function typed(from: string, to: string): string[] {
  const before = to.endsWith(from), added = before ? to.slice(0, -from.length) : to.slice(from.length);
  return [from, ...Array.from(added, (_, i) => (before ? added.slice(0, i + 1) + from : from + added.slice(0, i + 1)))];
}

it.each([
  ["milk", "honey milk", "butter milk", "butter honey milk"],
  ["Einkauf", "Einkauf morgen", "Einkauf heute", "Einkauf heutemorgen"],
  ["ein Tee", "ein Tee mit Zitrone", "ein Tee und Milch", "ein Tee und Milchmit Zitrone"],
])("bricht das Netz ab, bevor etwas ankam, bleibt beides ganz: %s, hier „%s“, dort „%s“", async (start, here, there, want) => {
  const d = await device(start);
  d.store.setText("x", there);
  d.ws.store.setText("x", here);
  d.ws.persistence.sentLive(typed(start, here).map((text) => ["x", text] as const), false);
  expect(await d.settle()).toEqual([want, want]);
});

// Offene Grenze (#781): „milk br“ liegt näher an „milk butter“ als „milk“, und nur der Text entscheidet. Daraus wird
// „milk butteread“. Behebbar erst, wenn der Server nennt, was über Yjs bei ihm ankam.
it.fails("gleiche Anfangsbuchstaben zweier Wörter: „milk bread“ neben „milk butter“", async () => {
  const d = await device("milk");
  d.store.setText("x", "milk butter");
  d.ws.store.setText("x", "milk bread");
  d.ws.persistence.sentLive(typed("milk", "milk bread").map((text) => ["x", text] as const), false);
  expect(await d.settle()).toEqual(["milk butter bread", "milk butter bread"]);
});

it.each([
  ["milk tea", "milk tea and bread", "milk tea and bread 3", "milk tea 77", "milk tea 77 and bread 3"],
  ["milk tea", "milk tea and bread", "milk tea and bread 3", "jam and milk tea", "jam and milk tea and bread 3"],
  ["Plan", "Plan wir treffen uns morgen", "Plan wir treffen uns morgen um acht", "Achtung Plan", "Achtung Plan wir treffen uns morgen um acht"],
])("fehlt Bestätigtes im Record des Servers, bleibt es: %s, bestätigt „%s“, hier „%s“, dort „%s“", async (start, confirmed, here, there, want) => {
  const d = await device(start);
  for (const text of [start, confirmed]) {
    d.ws.store.setText("x", text);
    d.ws.persistence.sentLive([["x", text]], true);
  }
  d.store.setText("x", there);
  d.ws.store.setText("x", here);
  d.ws.persistence.sentLive([start, confirmed].map((text) => ["x", text] as const), false);
  expect(await d.settle()).toEqual([want, want]);
});
