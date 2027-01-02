// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// CRM auf zwei Geräten (#727): Beide verarbeiten denselben Anlass, ohne voneinander zu wissen, und gleichen danach über den
// Testserver ab. Entschiedenes gilt auf beiden, der Verlauf zeigt jede Quelle einmal, und keine Arbeit von Hand geht verloren.
import { WorkspaceTools } from "@based/brain";
import {
  customersRequest, deals, duplicatesOf, evidenceFor, historyOf, LINKS_DB_ID, overview, relationsOf, saveDeal, updateRecord, createPipeline,
  type ContactSuggestion, type CustomersQuery, type Encounter, type ReviewAction, type UnclearMatch,
} from "@based/brain/crm";
import { canonicalStringify, plainText, restorePages, trashPages, type Block, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { beforeEach, expect, it } from "vitest";
import { COMPANY, CONTACTS, LAST_MAIL, MEETING, NEWCOMER, seedCompany, START_MS } from "../../../../packages/brain/test/crm-company.js";
import { FakeServer } from "../../../../packages/sync/test/fake-server.js";

let clock = 0;
function device(server: FakeServer, node: string, database = openNodeDatabase()) {
  const { store, persistence } = openWorkspace(database, { node, propertyRecords: server.store.propertyRecords });
  store.clock.wallClock = () => (clock += 1);
  const sync = new SyncClient(store, persistence, { baseURL: "https://based.test/", token: server.token, fetch: server.fetch, pageSize: 500 });
  const request = <T>(q: CustomersQuery) => customersRequest(store, q) as T;
  return {
    store, sync, request, database,
    review: (seen: readonly Encounter[]) => request<{ list: ContactSuggestion[]; actions: ReviewAction[]; unclear: UnclearMatch[] }>({ op: "reviewSuggestions", seen: [...seen] }),
    note: (text: string, source: string, date = "2026-12-07", id = ada(store)) => new WorkspaceTools(store).callSync("crm_note", { id, text, date, source } as never).text,
  };
}
const byEmail = (store: WorkspaceStore, email: string) => overview(store).people.filter((p) => p.email === email);
const ada = (store: WorkspaceStore) => byEmail(store, CONTACTS.purchasing.email)[0]!.id;
const page = (store: WorkspaceStore) => store.children("b:" + ada(store)).map((k) => store.blocks.get(k)!).map((b) => plainText(b.text));

let server: FakeServer, a: ReturnType<typeof device>, b: ReturnType<typeof device>;
/** Gleicht ab, das zuerst genannte Gerät zuerst. Liest den Speicher nicht: Was noch nicht geladen ist, bleibt ungeladen. */
async function exchange(order = [b, a]) {
  for (let i = 0; i < 4; i++) for (const d of order) { clock += 1000; await d.sync.syncOnce(); }
}
/** Abgleichen und prüfen, dass danach beide dasselbe haben. Nur am Ende eines Falls: `allRecords` lädt alles. */
async function settle(order?: (typeof a)[]) {
  await exchange(order);
  const of = (s: WorkspaceStore) => s.allRecords().filter((r) => r.data.stamp?.millis !== 0).map((r) => canonicalStringify(r)).sort();
  expect(of(a.store)).toEqual(of(b.store));
}
const later = () => { clock += 60_000; };

/** Zwei Geräte mit demselben Stand: der Beispielfirma oder einem Workspace ohne CRM. */
async function start({ seed = true, propertyRecords }: { seed?: boolean; propertyRecords?: boolean } = {}) {
  clock = Date.UTC(2026, 11, 20);
  server = new FakeServer(propertyRecords === undefined ? {} : { propertyRecords });
  server.store.clock.wallClock = () => (clock += 1);
  a = device(server, "AAAAAAAA");
  b = device(server, "BBBBBBBB");
  if (seed) seedCompany((q) => a.request(q));
  await exchange([a, b]);
  later();
}
beforeEach(() => start());

const MAIL = "based://mail/thread-angebot";

const NEWCOMER_MAIL: Encounter = { ...NEWCOMER, title: "Angebot", atMs: START_MS, source: { kind: "mail", id: "thread-angebot" } };
const OTHER = "based://mail/thread-termin";
const texts = (d: typeof a) => historyOf(d.store, ada(d.store)).map((e) => e.text);
/** Jemand schreibt den Eintrag auf der Seite um; der Link auf die Quelle bleibt dabei stehen oder fällt weg. */
function rewrite(d: typeof a, text: string, keepLink = true, was = "") {
  const line = d.store.children("b:" + ada(d.store)).findLast((k) => plainText(d.store.blocks.get(k)!.text).includes(was))!;
  d.store.transact("Edit", (tx) => tx.update(line, (x: Block) => {
    const link = Array.isArray(x.text) ? x.text.filter((run) => run.m) : [];
    x.text = keepLink ? [{ t: `2026-12-07 · ${text} ` }, ...link] : `2026-12-07 · ${text}`;
  }));
}

it("dieselbe Mail auf beiden Geräten steht im Verlauf einmal, auf der Seite geht nichts verloren", async () => {
  b.note("Fragt nach einem Angebot.", MAIL);
  later();
  a.note("Bittet um ein Angebot für zwei Geräte.", MAIL);
  await settle();
  for (const d of [a, b]) {
    expect(texts(d)).toEqual(["Bittet um ein Angebot für zwei Geräte."]);
    expect(page(d.store).join("\n")).toContain("Fragt nach einem Angebot.");
    expect(d.note("Noch einmal dieselbe Mail.", MAIL)).toMatch(/Nothing was added/);
  }
});

// Aus dem Link auf eine Seite macht der Markdown-Leser eine Erwähnung. Die Quelle bleibt sie trotzdem.
it.each([true, false])("dieselbe Seite als Quelle steht im Verlauf einmal (eigene Records: %s)", async (propertyRecords) => {
  await start({ propertyRecords });
  const id = "0A1B2C3D-4E5F-4A6B-8C7D-0E1F2A3B4C5D";
  b.note("Fragt nach einem Angebot.", `based://page/${id}`);
  later();
  a.note("Bittet um ein Angebot für zwei Geräte.", `based://page/${id.toLowerCase()}`);
  await settle();
  for (const d of [a, b]) {
    expect(texts(d)).toEqual(["Bittet um ein Angebot für zwei Geräte."]);
    expect(page(d.store).join("\n")).toContain("Fragt nach einem Angebot.");
    expect(d.note("Noch einmal dieselbe Seite.", `based://page/${id}`)).toMatch(/Nothing was added/);
  }
  later();
  rewrite(b, "Will zwei Geräte bis Mai.", true, "Fragt nach");
  await settle();
  for (const d of [a, b]) expect(texts(d)).toEqual(["Will zwei Geräte bis Mai."]);
});

it("zwei Blöcke derselben Seite, auf beiden Geräten notiert: je Block einmal", async () => {
  const at = (block: string) => `based://page/0A1B2C3D-4E5F-4A6B-8C7D-0E1F2A3B4C5D#${block}`;
  for (const d of [b, a]) { d.note("Fragt nach einem Angebot.", at("1A1B2C3D-4E5F-4A6B-8C7D-0E1F2A3B4C5D")); later(); d.note("Nennt den Termin.", at("2A1B2C3D-4E5F-4A6B-8C7D-0E1F2A3B4C5D")); later(); }
  await settle();
  for (const d of [a, b]) expect(texts(d).sort()).toEqual(["Fragt nach einem Angebot.", "Nennt den Termin."]);
});

const same = () => { a.note("Bittet um ein Angebot.", MAIL); later(); };
const ACTIONS: Record<string, () => void> = {
  "dieselbe Mail": same,
  "dieselbe Mail und Undo": () => { same(); a.store.undo(); },
  "dieselbe Mail, Undo und Redo": () => { same(); a.store.undo(); later(); a.store.redo(); },
  "dieselbe Mail, Kontakt gelöscht und wiederhergestellt": () => { same(); const id = ada(a.store); trashPages(a.store, [id]); later(); restorePages(a.store, [id]); },
  "eine andere Mail und Undo": () => { a.note("Schlägt einen Termin vor.", OTHER); later(); a.store.undo(); },
};
const cases = Object.keys(ACTIONS).flatMap((action) => [["A", "B"], ["B", "A"]].flatMap((order) => [true, false].map((keepLink) => ({ action, order: order.join(" vor "), first: order[0]!, keepLink }))));

it.each(cases)("Umgeschriebenes bleibt, am anderen Gerät: $action ($order, Link behalten: $keepLink)", async ({ action, first, keepLink }) => {
  b.note("Fragt nach einem Angebot.", MAIL);
  later();
  rewrite(b, "Von Hand: will zwei Geräte.", keepLink);
  later();
  ACTIONS[action]!();
  later();
  await settle(first === "A" ? [a, b] : [b, a]);
  for (const d of [a, b]) {
    expect(texts(d)).toContain("Von Hand: will zwei Geräte.");
    if (keepLink || action.endsWith("Mail und Undo")) expect(texts(d)).toEqual(["Von Hand: will zwei Geräte."]);
    expect(d.note("Noch einmal dieselbe Mail.", MAIL)).toMatch(/Nothing was added/);
  }
});

it("verschiedene Anlässe auf beiden Geräten stehen alle im Verlauf, auch unter zwei Überschriften", async () => {
  b.note("Fragt nach einem Angebot.", MAIL, "2026-12-07");
  a.note("Auftakt war gut.", "based://event/termin-auftakt", "2026-12-08");
  await settle();
  for (const d of [a, b]) expect(texts(d)).toEqual(["Auftakt war gut.", "Fragt nach einem Angebot."]);
});

it("nimmt ein Gerät seinen ersten Eintrag samt Überschrift zurück, bleibt der Eintrag des anderen im Verlauf", async () => {
  a.note("Fragt nach einem Angebot.", MAIL);
  await exchange([a, b]);
  later();
  b.note("Schlägt einen Termin vor.", OTHER);
  await exchange();
  later();
  a.store.undo();
  await settle();
  for (const d of [a, b]) expect(texts(d)).toEqual(["Schlägt einen Termin vor."]);
});

it("macht ein Gerät einen Eintrag rückgängig, den das andere inzwischen umgeschrieben hat, bleibt das Umgeschriebene", async () => {
  a.note("Fragt nach einem Angebot.", MAIL);
  await exchange([a, b]);
  later();
  rewrite(b, "Von Hand: will zwei Geräte.");
  await exchange();
  later();
  a.store.undo();
  await settle();
  for (const d of [a, b]) {
    expect(texts(d)).toEqual(["Von Hand: will zwei Geräte."]);
    expect(d.note("Noch einmal dieselbe Mail.", MAIL)).toMatch(/Nothing was added/);
  }
});

it("beide haben denselben Eintrag umgeschrieben: beides bleibt, auch wenn derselbe Text anderswo von selbst entstand", async () => {
  b.note("Fragt nach einem Angebot.", MAIL);
  a.note("Bittet um ein Angebot.", MAIL);
  rewrite(a, "Hand A");
  rewrite(b, "Hand B");
  a.note("Hand B", OTHER, "2026-12-07", byEmail(a.store, CONTACTS.technology.email)[0]!.id);
  await settle();
  for (const d of [a, b]) expect(texts(d).sort()).toEqual(["Hand A", "Hand B"]);
});

it("nimmt ein Gerät den ersten Eintrag samt Überschrift zurück, bleibt ein umgeschriebener ohne Link im Verlauf", async () => {
  a.note("Fragt nach einem Angebot.", MAIL);
  await exchange([a, b]);
  later();
  b.note("Schlägt einen Termin vor.", OTHER);
  rewrite(b, "Von Hand: Termin am Montag.", false, "Schlägt einen Termin vor.");
  await exchange();
  later();
  a.store.undo();
  await settle();
  for (const d of [a, b]) expect(texts(d)).toEqual(["Von Hand: Termin am Montag."]);
});

it("eine frisch geöffnete Datei, noch nicht ganz geladen, kennt Entscheidungen und Verlauf", async () => {
  b.note("Fragt nach einem Angebot.", MAIL);
  b.request({ op: "dismissSuggestion", item: b.review(LAST_MAIL).list[0]! });
  await exchange();
  const fresh = device(server, "AAAAAAAA", a.database);
  expect(fresh.review(LAST_MAIL).list).toEqual([]);
  expect(fresh.note("Bittet um ein Angebot.", MAIL)).toMatch(/Nothing was added/);
  expect(texts(fresh)).toEqual(["Fragt nach einem Angebot."]);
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
  expect(evidenceFor(a.store, id, LAST_MAIL.map((e) => e.source!))).toMatchObject([{ source: { kind: "mail", id: "thread-angebot" }, atMs: LAST_MAIL[0]!.atMs }]);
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

/** Auf beiden Geräten dieselben zwei verbunden: zwei Zeilen, eine Beziehung. */
async function linkOnBoth() {
  const day = MEETING.filter((e) => e.atMs === START_MS && e.email !== NEWCOMER.email);
  for (const d of [b, a]) { d.request({ op: "applySuggestion", item: d.review(day).actions[0]! }); later(); }
  await settle();
  for (const d of [a, b]) {
    expect(relationsOf(d.store, ada(d.store)).map((r) => r.name)).toEqual([CONTACTS.technology.name]);
    expect(d.review(day).actions).toEqual([]);
  }
}

it("dieselben Kollegen auf beiden Geräten verbunden: eine Beziehung, Lösen nimmt je Schritt eine Zeile", async () => {
  await linkOnBoth();
  for (const left of [1, 0]) {
    later();
    a.request({ op: "unlink", edgeID: relationsOf(a.store, ada(a.store))[0]!.edgeID });
    await settle();
    for (const d of [a, b]) expect(relationsOf(d.store, ada(d.store))).toHaveLength(left);
  }
});

it.each([true, false])("ein Gerät löst die Beziehung, das andere schreibt zugleich an der zweiten Zeile: Der Text bleibt (eigene Records: %s)", async (propertyRecords) => {
  await start({ propertyRecords });
  await linkOnBoth();
  const { edgeID } = relationsOf(a.store, ada(a.store))[0]!;
  const second = b.store.children("d:" + LINKS_DB_ID).find((id) => id !== edgeID)!;
  b.store.transact("Edit", (tx) => tx.update(second, (x) => { x.text = "Von Hand: aus dem Studium"; }));
  later();
  a.request({ op: "unlink", edgeID });
  await settle();
  for (const d of [a, b]) expect(relationsOf(d.store, ada(d.store))).toMatchObject([{ edgeID: second, note: "Von Hand: aus dem Studium" }]);
});

const setups = [true, false].flatMap((propertyRecords) => [["A", "B"], ["B", "A"]].map((order) => ({ propertyRecords, order: order.join(" vor ") })));
const sequence = (order: string) => (order === "A vor B" ? [a, b] : [b, a]);
const START = MEETING.filter((e) => e.atMs === START_MS && e.email !== NEWCOMER.email);

it.each(setups.flatMap((s) => [true, false].map((samePair) => ({ ...s, samePair }))))("Undo der ersten Beziehung nimmt die des anderen Geräts nicht mit ($order, eigene Records: $propertyRecords, dieselben Personen: $samePair)", async ({ propertyRecords, order, samePair }) => {
  await start({ propertyRecords });
  const other = START.map((e) => (e.email === CONTACTS.purchasing.email ? { ...e, ...CONTACTS.management } : e));
  const pair = b.review(samePair ? START : other).actions[0]!;
  const { id } = b.request<{ id: string }>({ op: "applySuggestion", item: pair });
  b.store.transact("Edit", (tx) => tx.update(id, (x: Block) => { x.text = "Von Hand: kennen sich lange"; }));
  a.request({ op: "applySuggestion", item: a.review(START).actions[0]! });
  later();
  a.store.undo();
  await settle(sequence(order));
  for (const d of [a, b]) expect(relationsOf(d.store, pair.person.id)).toMatchObject([{ edgeID: id, note: "Von Hand: kennen sich lange" }]);
});

it.each(setups)("Undo der allerersten Übernahme im leeren CRM nimmt den Kontakt des anderen Geräts nicht mit ($order, eigene Records: $propertyRecords)", async ({ propertyRecords, order }) => {
  await start({ seed: false, propertyRecords });
  const accept = (d: typeof a, e: Encounter) => d.request<{ id: string }>({ op: "acceptSuggestion", name: e.name!, email: e.email, linkCompany: true, rhythm: "crmEveryWeek", sources: [e] }).id;
  const kept = accept(b, NEWCOMER_MAIL);
  accept(a, { ...NEWCOMER_MAIL, ...CONTACTS.management });
  later();
  a.store.undo();
  await settle(sequence(order));
  for (const d of [a, b]) expect(overview(d.store)).toMatchObject({ people: [{ id: kept, email: NEWCOMER.email, rhythm: "crmEveryWeek" }], companies: [{ domains: [COMPANY.domain] }] });
});

const offer: Encounter = { email: CONTACTS.purchasing.email, title: "Angebot", atMs: START_MS, source: { kind: "calendar", id: "termin-angebot" } };
async function withDeal() {
  const pipeline = createPipeline(a.store, "Deals", "company", ["Anfrage", "Angebot", "Verhandlung"]);
  const made = saveDeal(a.store, { pipelineID: pipeline.id, recordID: overview(a.store).companies[0]!.id }, { title: "Messgeräte", stage: "Anfrage", amount: 100 });
  if ("error" in made) throw new Error(made.error);
  await exchange([a, b]);
  later();
  return { rowID: made.rowID, deal: (d: typeof a) => deals(d.store, START_MS)[0]! };
}

it("dasselbe Feld zugleich geändert: die spätere Änderung gilt, und der Beleg nennt Vorher und Nachher", async () => {
  const { rowID, deal } = await withDeal();
  saveDeal(b.store, { rowID }, { stage: "Verhandlung" });
  later();
  expect(a.request({ op: "applySuggestion", item: a.review([offer]).actions[0]! })).toEqual({ id: rowID, existed: false });
  await settle();
  for (const d of [a, b]) {
    expect(deal(d).stage).toBe("Angebot");
    expect(evidenceFor(d.store, rowID)).toMatchObject([{ field: "stage", before: "Anfrage", after: "Angebot" }]);
  }
  later();
  saveDeal(b.store, { rowID }, { stage: "Verhandlung" });
  later();
  saveDeal(a.store, { rowID }, { amount: 300 });
  await settle();
  for (const d of [a, b]) {
    expect(deal(d)).toMatchObject({ stage: "Verhandlung", amount: 300 });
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

it.each(setups)("dieselbe Stufe auf beiden übernommen, dann Undo: Wert und Entscheidung widersprechen sich nicht ($order, eigene Records: $propertyRecords)", async ({ propertyRecords, order }) => {
  await start({ propertyRecords });
  const { rowID, deal } = await withDeal();
  const item = a.review([offer]).actions[0]!;
  for (const d of sequence(order)) { expect(d.request({ op: "applySuggestion", item })).toEqual({ id: rowID, existed: false }); later(); }
  await exchange(sequence(order));
  for (const d of [a, b]) expect(d.request({ op: "applySuggestion", item })).toEqual({ id: rowID, existed: true });
  later();
  a.store.undo();
  await exchange(sequence(order));
  for (const d of [a, b]) {
    // Der alte Wert steht wieder da, also gilt auch die Entscheidung des anderen Geräts nicht mehr.
    expect(deal(d).stage).toBe("Anfrage");
    expect(d.review([offer]).actions).toEqual([item]);
    expect(evidenceFor(d.store, rowID)).toEqual([]);
  }
  later();
  expect(b.request({ op: "applySuggestion", item })).toEqual({ id: rowID, existed: false });
  await settle(sequence(order));
  for (const d of [a, b]) {
    expect(deal(d).stage).toBe("Angebot");
    expect(d.review([offer]).actions).toEqual([]);
    expect(d.request({ op: "applySuggestion", item })).toEqual({ id: rowID, existed: true });
    expect(evidenceFor(d.store, rowID)).toMatchObject([{ before: "Anfrage", after: "Angebot" }]);
  }
});
