// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// CRM auf zwei Geräten (#727): Beide verarbeiten denselben Anlass, ohne voneinander zu wissen, und gleichen danach über den
// Testserver ab. Kein Vorschlag und kein Verlaufseintrag steht doppelt da, und von Hand Geändertes gewinnt.
import { WorkspaceTools } from "@based/brain";
import {
  customersRequest, deals, duplicatesOf, evidenceFor, historyOf, overview, relationsOf, saveDeal, updateRecord, createPipeline,
  type ContactSuggestion, type CustomersQuery, type Encounter, type ReviewAction, type UnclearMatch,
} from "@based/brain/crm";
import { canonicalStringify, plainText, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { beforeEach, expect, it } from "vitest";
import { CONTACTS, LAST_MAIL, MEETING, NEWCOMER, seedCompany, START_MS } from "../../../../packages/brain/test/crm-company.js";
import { FakeServer } from "../../../../packages/sync/test/fake-server.js";

let clock = 0;
function device(server: FakeServer, node: string) {
  const { store, persistence } = openWorkspace(openNodeDatabase(), { node, propertyRecords: server.store.propertyRecords });
  store.clock.wallClock = () => (clock += 1);
  const sync = new SyncClient(store, persistence, { baseURL: "https://based.test/", token: server.token, fetch: server.fetch, pageSize: 500 });
  const request = <T>(q: CustomersQuery) => customersRequest(store, q) as T;
  return {
    store, sync, request,
    review: (seen: readonly Encounter[]) => request<{ list: ContactSuggestion[]; actions: ReviewAction[]; unclear: UnclearMatch[] }>({ op: "reviewSuggestions", seen: [...seen] }),
    note: (text: string, source: string, date = "2026-12-07") => new WorkspaceTools(store).callSync("crm_note", { id: ada(store), text, date, source } as never).text,
  };
}
const byEmail = (store: WorkspaceStore, email: string) => overview(store).people.filter((p) => p.email === email);
const ada = (store: WorkspaceStore) => byEmail(store, CONTACTS.purchasing.email)[0]!.id;
const page = (store: WorkspaceStore) => store.children("b:" + ada(store)).map((k) => store.blocks.get(k)!).map((b) => plainText(b.text));

let server: FakeServer, a: ReturnType<typeof device>, b: ReturnType<typeof device>;
/** Erst B, dann A: A war am längsten ohne Verbindung, seine Uhr ist bei allem die spätere. */
async function settle() {
  for (let i = 0; i < 4; i++) for (const d of [b, a]) { clock += 1000; await d.sync.syncOnce(); }
  const of = (s: WorkspaceStore) => s.allRecords().filter((r) => r.data.stamp?.millis !== 0).map((r) => canonicalStringify(r)).sort();
  expect(of(a.store)).toEqual(of(b.store));
}
const later = () => { clock += 60_000; };

beforeEach(async () => {
  clock = Date.UTC(2026, 11, 20);
  server = new FakeServer();
  server.store.clock.wallClock = () => (clock += 1);
  a = device(server, "AAAAAAAA");
  b = device(server, "BBBBBBBB");
  seedCompany((q) => a.request(q));
  await a.sync.syncOnce();
  await settle();
  later();
});

const MAIL = "based://mail/thread-angebot";

it("dieselbe Mail auf beiden Geräten ergibt einen Verlaufseintrag und eine Überschrift", async () => {
  b.note("Fragt nach einem Angebot.", MAIL);
  later();
  a.note("Bittet um ein Angebot für zwei Geräte.", MAIL);
  await settle();
  expect(page(a.store)).toHaveLength(2);
  expect(historyOf(a.store, ada(a.store))).toHaveLength(1);
});

it("von Hand umgeschrieben bleibt umgeschrieben, auch wenn das andere Gerät dieselbe Mail später verarbeitet", async () => {
  b.note("Fragt nach einem Angebot.", MAIL);
  await b.sync.syncOnce();
  const line = b.store.children("b:" + ada(b.store)).at(-1)!;
  b.store.transact("Edit", (tx) => tx.update(line, (x) => { x.text = "2026-12-07 · Von Hand: will zwei Geräte."; }));
  later();
  a.note("Bittet um ein Angebot.", MAIL);
  await settle();
  expect(historyOf(a.store, ada(a.store)).map((e) => e.text)).toEqual(["Von Hand: will zwei Geräte."]);
});

it("verschiedene Anlässe auf beiden Geräten landen in einem Abschnitt", async () => {
  b.note("Fragt nach einem Angebot.", MAIL, "2026-12-07");
  a.note("Auftakt war gut.", "based://event/termin-auftakt", "2026-12-08");
  await settle();
  expect(page(a.store).filter((t) => t === "History")).toHaveLength(1);
  expect(historyOf(a.store, ada(a.store)).map((e) => e.text)).toEqual(["Auftakt war gut.", "Fragt nach einem Angebot."]);
});

it("abgelehnt gilt auf beiden Geräten, und zwei Ablehnungen nehmen sich nichts weg", async () => {
  a.request({ op: "dismissSuggestion", item: a.review(LAST_MAIL).list[0]! });
  b.request({ op: "dismissSuggestion", item: b.review(MEETING).list[0]! });
  await settle();
  for (const d of [a, b]) expect(d.review([...LAST_MAIL, ...MEETING]).list).toEqual([]);
});

it("ein Gerät lehnt ab, das andere übernimmt: erledigt, und die Quelle der Übernahme bleibt", async () => {
  const [found] = b.review(LAST_MAIL).list;
  const { id } = b.request<{ id: string }>({ op: "acceptSuggestion", name: found!.name, email: found!.email, linkCompany: true, rhythm: "", sources: found!.sources! });
  later();
  a.request({ op: "dismissSuggestion", item: a.review(LAST_MAIL).list[0]! });
  await settle();
  expect(a.review(LAST_MAIL).list).toEqual([]);
  expect(evidenceFor(a.store, id)).toMatchObject([{ source: { kind: "mail", id: "thread-angebot" }, atMs: LAST_MAIL[0]!.atMs }]);
});

it("beide übernehmen dieselbe Person: nichts von Hand Gepflegtes geht verloren, die Dublette ist zu sehen", async () => {
  const accept = (d: typeof a) => {
    const [found] = d.review(LAST_MAIL).list;
    return d.request<{ id: string }>({ op: "acceptSuggestion", name: found!.name, email: found!.email, linkCompany: true, rhythm: "", sources: found!.sources! }).id;
  };
  const mine = accept(b);
  updateRecord(b.store, mine, { name: "Dana von Hand", phone: "+49 30 5550199" });
  await b.sync.syncOnce();
  later();
  const other = accept(a);
  await settle();
  for (const d of [a, b]) {
    expect(byEmail(d.store, NEWCOMER.email).find((p) => p.id === mine)).toMatchObject({ name: "Dana von Hand", phone: "+49 30 5550199" });
    expect(duplicatesOf(d.store, mine).map((p) => p.id)).toEqual([other]);
    const again = d.review(LAST_MAIL);
    expect(again.list).toEqual([]);
    expect(again.unclear).toMatchObject([{ reason: "person", event: { email: NEWCOMER.email } }]);
  }
});

it("dieselben Kollegen auf beiden Geräten verbunden: eine Beziehung", async () => {
  const day = MEETING.filter((e) => e.atMs === START_MS && e.email !== NEWCOMER.email);
  for (const d of [b, a]) { d.request({ op: "applySuggestion", item: d.review(day).actions[0]! }); later(); }
  await settle();
  for (const d of [a, b]) {
    expect(relationsOf(d.store, ada(d.store)).map((r) => r.name)).toEqual([CONTACTS.technology.name]);
    expect(d.review(day).actions).toEqual([]);
  }
});

const offer: Encounter = { email: CONTACTS.purchasing.email, title: "Angebot", atMs: START_MS, source: { kind: "calendar", id: "termin-angebot" } };
async function withDeal() {
  const pipeline = createPipeline(a.store, "Deals", "company", ["Anfrage", "Angebot", "Verhandlung"]);
  const made = saveDeal(a.store, { pipelineID: pipeline.id, recordID: overview(a.store).companies[0]!.id }, { title: "Messgeräte", stage: "Anfrage", amount: 100 });
  if ("error" in made) throw new Error(made.error);
  await settle();
  later();
  return { rowID: made.rowID, deal: (d: typeof a) => deals(d.store, START_MS)[0]! };
}

it("eine von Hand gesetzte Stufe gewinnt gegen einen später übernommenen Vorschlag", async () => {
  const { rowID, deal } = await withDeal();
  saveDeal(b.store, { rowID }, { stage: "Verhandlung" });
  await b.sync.syncOnce();
  later();
  expect(a.request({ op: "applySuggestion", item: a.review([offer]).actions[0]! })).toEqual({ id: rowID, existed: false });
  expect(deal(a).stage).toBe("Angebot");
  await settle();
  for (const d of [a, b]) {
    expect(deal(d).stage).toBe("Verhandlung");
    expect(d.review([offer]).actions).toEqual([]);
  }
});

it("eine Änderung von Hand an einem anderen Feld und der Vorschlag bleiben beide", async () => {
  const { rowID, deal } = await withDeal();
  saveDeal(b.store, { rowID }, { amount: 250 });
  await b.sync.syncOnce();
  later();
  a.request({ op: "applySuggestion", item: a.review([offer]).actions[0]! });
  await settle();
  for (const d of [a, b]) expect(deal(d)).toMatchObject({ stage: "Angebot", amount: 250 });
});
