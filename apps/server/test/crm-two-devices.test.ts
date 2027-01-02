// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vorschläge und Verlauf im CRM von zwei Geräten zugleich, am echten Server (#727): Nichts von Hand Geschriebenes geht
// verloren, je Feld gilt die spätere Änderung. Alle Fälle mit dem Testserver: apps/web/src/worker/crm-two-devices.test.ts.
import { WorkspaceTools } from "@based/brain";
import { customersRequest, deals, historyOf, createPipeline, saveDeal, type CustomersQuery, type Encounter, type ReviewAction } from "@based/brain/crm";
import { canonicalStringify, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CONTACTS, seedCompany, START_MS } from "../../../packages/brain/test/crm-company.js";
import { startApp, TOKEN } from "./helpers.js";

type Device = Awaited<ReturnType<typeof device>>;
let app: Awaited<ReturnType<typeof startApp>>, a: Device, b: Device, person: string, company: string;

async function device(node: string) {
  const { store, persistence } = openWorkspace(openNodeDatabase(), { node, propertyRecords: app.sync.store.propertyRecords });
  const sync = new SyncClient(store, persistence, { baseURL: app.url, token: TOKEN });
  await sync.syncOnce();
  return { store, sync, request: <T>(q: CustomersQuery) => customersRequest(store, q) as T };
}
const note = (d: Device, text: string) => new WorkspaceTools(d.store).callSync("crm_note", { id: person, text, date: "2026-12-07", source: "based://mail/thread-angebot" } as never).text;
/** Das Gerät, das zuletzt schreibt, gleicht zuletzt ab. */
async function settle() {
  for (let i = 0; i < 3; i++) for (const d of [b, a]) await d.sync.syncOnce();
  const of = (s: WorkspaceStore) => s.allRecords().filter((r) => r.data.stamp?.millis !== 0).map((r) => canonicalStringify(r)).sort();
  expect(of(a.store)).toEqual(of(b.store));
  expect(of(app.sync.store)).toEqual(of(a.store));
}

beforeEach(async () => {
  app = await startApp();
  a = await device("AAAAAAAA");
  b = await device("BBBBBBBB");
  seedCompany((q) => a.request(q));
  const { people, companies } = a.request<{ people: { id: string; email?: string }[]; companies: { id: string }[] }>({ op: "overview" });
  person = people.find((p) => p.email === CONTACTS.purchasing.email)!.id;
  company = companies[0]!.id;
  await a.sync.syncOnce();
  await settle();
});
afterEach(() => app.close());

it("dieselbe Mail auf beiden Geräten: von Hand umgeschrieben bleibt stehen und ist zu sehen", async () => {
  note(b, "Fragt nach einem Angebot.");
  await b.sync.syncOnce();
  const line = b.store.children("b:" + person).at(-1)!;
  b.store.transact("Edit", (tx) => tx.update(line, (x) => { x.text = "2026-12-07 · Von Hand: will zwei Geräte."; }));
  note(a, "Bittet um ein Angebot.");
  a.store.undo();
  await settle();
  for (const d of [a, b]) expect(historyOf(d.store, person).map((e) => e.text)).toEqual(["Von Hand: will zwei Geräte."]);
});

it("ein übernommener Vorschlag lässt ein anderes Feld stehen, das zugleich von Hand geändert wurde", async () => {
  const pipeline = createPipeline(a.store, "Deals", "company", ["Anfrage", "Angebot", "Verhandlung"]);
  const made = saveDeal(a.store, { pipelineID: pipeline.id, recordID: company }, { title: "Messgeräte", stage: "Anfrage", amount: 100 });
  if ("error" in made) throw new Error(made.error);
  await settle();
  const offer: Encounter = { email: CONTACTS.purchasing.email, title: "Angebot", atMs: START_MS, source: { kind: "calendar", id: "termin-angebot" } };
  saveDeal(b.store, { rowID: made.rowID }, { amount: 250 });
  await b.sync.syncOnce();
  const [item] = a.request<{ actions: ReviewAction[] }>({ op: "reviewSuggestions", seen: [offer] }).actions;
  expect(a.request({ op: "applySuggestion", item: item! })).toEqual({ id: made.rowID, existed: false });
  await settle();
  for (const d of [a, b]) expect(deals(d.store, START_MS)[0]!).toMatchObject({ stage: "Angebot", amount: 250 });
});
