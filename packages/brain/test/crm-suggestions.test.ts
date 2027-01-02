// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Vorschläge im CRM (#727): Entscheidungen bleiben, Quelle und Zeitpunkt hängen an jeder Übernahme, Unsicheres ist als
// solches zu erkennen, von Hand Gepflegtes bleibt. Zwei Geräte: apps/web/src/worker/crm-two-devices.test.ts
import { addRow, appendTranscript, createDatabase, createMeeting, dbops, MemoryPersistence, plainText, TITLE_PROPERTY_ID, trashPages, WorkspaceStore } from "@based/core";
import { beforeEach, describe, expect, it } from "vitest";
import {
  addHistory, createCompany, createContact, createPipeline, customersRequest, deals, duplicatesOf, evidenceFor, historyOf, LINKS_DB_ID, merge, overview, P, PEOPLE_DB_ID, relationsOf,
  saveDeal, unlink, updateRecord, type ContactSuggestion, type CustomersQuery, type Encounter, type ReviewAction, type UnclearMatch,
} from "../src/crm/index.js";
import { WorkspaceTools } from "../src/index.js";
import { CALL, COMPANY, CONTACTS, LAST_MAIL, MAIL, MEETING, NAMESAKES, NEWCOMER, PEOPLE, PRIVATE, SAME_PHONE, seedCompany, START_MS } from "./crm-company.js";

const DAY = 86_400_000;
let store: WorkspaceStore;
const request = <T>(q: CustomersQuery) => customersRequest(store, q) as T;
type Review = { list: ContactSuggestion[]; actions: ReviewAction[]; unclear: UnclearMatch[] };
const review = (seen: readonly Encounter[], callID?: string) => request<Review>({ op: "reviewSuggestions", seen: [...seen], ...(callID ? { callID } : {}) });
const person = (email: string) => overview(store).people.find((p) => p.email === email)!;
const records = () => [...store.blocks.values()].filter((b) => b.type === "crmDecision");

beforeEach(() => {
  store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });
  seedCompany((q) => customersRequest(store, q));
});

it("die Beispiel-Firma: 100 Kontakte, eine Firma, mehrere Ansprechpartner", () => {
  const { companies, people } = overview(store);
  expect(companies).toMatchObject([{ name: COMPANY.name, domains: [COMPANY.domain], people: 100 }]);
  expect(people).toHaveLength(PEOPLE.length);
  expect(person(CONTACTS.management.email)).toMatchObject({ title: "Managing Director", companyName: COMPANY.name });
});

describe("Entscheidungen", () => {
  it("dieselbe Quelle ergibt einen Vorschlag, auch mehrfach verarbeitet", () => {
    const { list } = review([...MAIL.flat(), ...MAIL.flat(), ...MEETING, ...MEETING]);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ email: NEWCOMER.email, companyName: COMPANY.name, count: 3 });
    expect(list[0]!.sources!.map((s) => [s.source!.kind, s.atMs])).toEqual([["mail", START_MS + 2 * DAY], ["calendar", START_MS], ["calendar", START_MS + 7 * DAY]]);
  });

  it("abgelehnt kommt aus derselben Quelle nicht wieder, auch nicht durch eine neue Antwort oder den nächsten Tag der Serie", () => {
    const { list } = review([...LAST_MAIL, ...MEETING]);
    expect(request({ op: "dismissSuggestion", item: list[0]! })).toEqual({ dismissed: 2 });
    const later = (seen: readonly Encounter[]) => seen.map((e) => ({ ...e, atMs: e.atMs + 14 * DAY, source: { ...e.source!, id: e.source!.id.replace(`@${e.atMs}`, `@${e.atMs + 14 * DAY}`) } }));
    expect(review([...LAST_MAIL, ...MEETING]).list).toEqual([]);
    expect(review([...later(LAST_MAIL), ...MEETING, ...later(MEETING)]).list).toEqual([]);
    expect(request({ op: "suggest", seen: [...LAST_MAIL] })).toEqual([]);
  });

  it("ein neuer Anlass darf wieder vorschlagen und nennt nur die neue Quelle", () => {
    request({ op: "dismissSuggestion", item: review(MEETING).list[0]! });
    const again = review([...MEETING, ...LAST_MAIL]).list;
    expect(again).toMatchObject([{ email: NEWCOMER.email, count: 1 }]);
    expect(again[0]!.sources!.map((s) => s.source!.id)).toEqual(["thread-angebot"]);
  });

  it("nach der Übernahme bleibt die Quelle erledigt, auch wenn die Person später gelöscht wird", () => {
    const [found] = review(LAST_MAIL).list;
    const made = request<{ id: string }>({ op: "acceptSuggestion", name: found!.name, email: found!.email, linkCompany: true, rhythm: "", sources: found!.sources! });
    expect(review(LAST_MAIL).list).toEqual([]);
    trashPages(store, [made.id]);
    expect(review(LAST_MAIL).list).toEqual([]);
    expect(review([{ ...LAST_MAIL[1]!, source: { kind: "mail", id: "thread-neu" } }]).list).toHaveLength(1);
  });

  it("ohne Quelle lässt sich nichts ablehnen, und die Ablehnung lässt sich zurücknehmen", () => {
    expect(request({ op: "dismissSuggestion", item: { email: NEWCOMER.email, name: NEWCOMER.name, title: "x", atMs: START_MS, count: 1 } })).toEqual({ error: "source" });
    request({ op: "dismissSuggestion", item: review(LAST_MAIL).list[0]! });
    store.undo();
    expect(review(LAST_MAIL).list).toHaveLength(1);
  });

  it("Quelle und Zeitpunkt bleiben an der Übernahme, auch nach dem Zusammenführen; Adresse, Name und Betreff stehen nicht darin", () => {
    const [found] = review([...LAST_MAIL, ...MEETING]).list;
    const { id } = request<{ id: string }>({ op: "acceptSuggestion", name: found!.name, email: found!.email, linkCompany: true, rhythm: "", sources: found!.sources! });
    const proof = [{ source: { kind: "calendar", id: `termin-auftakt@${START_MS + 7 * DAY}` }, atMs: START_MS + 7 * DAY }, { source: { kind: "mail", id: "thread-angebot" }, atMs: START_MS + 2 * DAY }];
    const visible = [...LAST_MAIL, ...MEETING].map((e) => e.source!);
    expect(evidenceFor(store, id, visible)).toMatchObject(proof);
    request({ op: "dismissSuggestion", item: review([PRIVATE.mail]).list[0]! });
    const written = JSON.stringify(records());
    for (const secret of [NEWCOMER.email, NEWCOMER.name, "Messgeräte", PRIVATE.person.email, PRIVATE.person.name, PRIVATE.mail.title, PRIVATE.mail.source.id]) expect(written).not.toContain(secret);
    const keep = createContact(store, { name: "Dana N.", email: "dana@nordhafen-optik.org" }).id;
    merge(store, keep, id);
    expect(evidenceFor(store, keep, visible)).toMatchObject(proof);
  });
});

describe("Unsichere Zuordnung", () => {
  it("gleicher Name, andere Adresse: der Vorschlag nennt, wen er meinen könnte", () => {
    const [found] = review([PRIVATE.mail]).list;
    expect(found).toMatchObject({ email: PRIVATE.person.email });
    expect(found).not.toHaveProperty("companyName");
    expect(found!.unsure?.map((u) => [u.reason, u.id]).sort()).toEqual(NAMESAKES.map((n) => ["name", person(n.email).id]).sort());
    expect(review(LAST_MAIL).list[0]).not.toHaveProperty("unsure");
  });

  it("gleicher Firmenname, andere Domain: nicht still dieselbe Firma", () => {
    const [found] = review([{ email: "neu@nordhafen-optik.net", title: "Hallo", atMs: START_MS, source: { kind: "mail", id: "t9" } }]).list;
    expect(found!.unsure).toEqual([{ reason: "company", id: overview(store).companies[0]!.id, name: COMPANY.name }]);
  });

  it("eine Adresse bei zwei Personen wird gemeldet statt übergangen und lässt sich ablehnen", () => {
    addRow(store, PEOPLE_DB_ID, { title: "Ada Doppelt", values: { [P.email]: dbops.pv("email", CONTACTS.purchasing.email) } });
    const { actions, unclear } = review(LAST_MAIL);
    expect(actions).toEqual([]);
    expect(unclear).toMatchObject([{ reason: "person", event: { email: CONTACTS.purchasing.email, source: { id: "thread-angebot" } } }]);
    expect(unclear[0]!.candidates.map((c) => c.name).sort()).toEqual(["Ada Beispiel", "Ada Doppelt"]);
    request({ op: "dismissSuggestion", item: unclear[0]! });
    expect(review(LAST_MAIL).unclear).toEqual([]);
  });

  it("mehrere offene Deals: kein sicherer Vorschlag, aber die Auswahl", () => {
    const { event, rows } = twoDeals();
    const { actions, unclear } = review([event]);
    expect(actions).toEqual([]);
    expect(unclear).toMatchObject([{ reason: "deal", event }]);
    expect(unclear[0]!.candidates.map((c) => c.id).sort()).toEqual([...rows].sort());
    request({ op: "dismissSuggestion", item: unclear[0]! });
    expect(review([event]).unclear).toEqual([]);
  });
});

/** Ein Deal der Firma; `stage(title)` ist ein Termin, dessen Titel eine Stufe nennt. */
function deal() {
  const pipeline = createPipeline(store, "Deals", "company", ["Anfrage", "Angebot", "Verhandlung"]);
  const made = saveDeal(store, { pipelineID: pipeline.id, recordID: overview(store).companies[0]!.id }, { title: "Messgeräte", stage: "Anfrage", amount: 100 });
  if ("error" in made) throw new Error(made.error);
  const stage = (title: string, day = 0): Encounter => ({ email: CONTACTS.purchasing.email, title, atMs: START_MS + day * DAY, source: { kind: "calendar", id: `termin-${title}` } });
  return { pipeline, rowID: made.rowID, stage, now: () => deals(store, START_MS)[0]!.stage };
}
function twoDeals() {
  const { pipeline, rowID, stage } = deal();
  const second = saveDeal(store, { pipelineID: pipeline.id, recordID: overview(store).companies[0]!.id }, { title: "Wartung", stage: "Anfrage" });
  if ("error" in second) throw new Error(second.error);
  return { event: stage("Angebot"), rows: [rowID, second.rowID] };
}

describe("Änderungen übernehmen", () => {
  it("schreibt den Wert einmal, mit Quelle, vorher und nachher; ein zweites Mal ändert nichts mehr", () => {
    const d = deal(), event = d.stage("Angebot");
    const [item] = review([event]).actions;
    expect(request({ op: "applySuggestion", item: item! })).toEqual({ id: d.rowID, existed: false });
    expect(d.now()).toBe("Angebot");
    expect(evidenceFor(store, d.rowID, [event.source!])).toMatchObject([{ source: event.source, atMs: event.atMs, field: "stage", before: "Anfrage", after: "Angebot" }]);
    saveDeal(store, { rowID: d.rowID }, { stage: "Verhandlung" });
    expect(request({ op: "applySuggestion", item: item! })).toEqual({ id: d.rowID, existed: true });
    expect(d.now()).toBe("Verhandlung");
    expect(review([event]).actions).toEqual([]);
  });

  // Ob jemand den alten Wert von Hand gesetzt oder ein anderes Gerät die Übernahme zurückgenommen hat, sieht man ihm nicht an.
  it("steht wieder genau der alte Wert da, gilt die Übernahme nicht mehr und der Vorschlag ist wieder offen", () => {
    const d = deal(), event = d.stage("Angebot"), [item] = review([event]).actions;
    request({ op: "applySuggestion", item: item! });
    saveDeal(store, { rowID: d.rowID }, { stage: "Anfrage" });
    expect(d.now()).toBe("Anfrage");
    expect(evidenceFor(store, d.rowID)).toEqual([]);
    expect(review([event]).actions).toEqual([item]);
    expect(request({ op: "applySuggestion", item: item! })).toEqual({ id: d.rowID, existed: false });
    expect(d.now()).toBe("Angebot");
  });

  it("wurde der Wert inzwischen von Hand geändert, bleibt er und die Antwort nennt ihn", () => {
    const d = deal(), [item] = review([d.stage("Angebot")]).actions;
    saveDeal(store, { rowID: d.rowID }, { stage: "Verhandlung" });
    expect(request({ op: "applySuggestion", item: item! })).toEqual({ error: "changed", current: "Verhandlung" });
    expect(d.now()).toBe("Verhandlung");
    expect(evidenceFor(store, d.rowID)).toEqual([]);
  });

  it("nimmt nur, was die Quelle wirklich sagt", () => {
    const d = deal(), [item] = review([d.stage("Angebot")]).actions;
    expect(request({ op: "applySuggestion", item: { ...item!, deal: { ...item!.deal!, candidate: "Verhandlung" } } })).toMatchObject({ error: "changed" });
    expect(request({ op: "applySuggestion", item: { ...item!, event: { ...item!.event, title: "Verhandlung" } } })).toMatchObject({ error: "changed" });
    expect(request({ op: "applySuggestion", item: { ...item!, deal: { ...item!.deal!, rowID: "weg" } } })).toEqual({ error: "missing" });
    expect(d.now()).toBe("Anfrage");
  });

  it("ein älterer Anlass schlägt nach der Übernahme des neueren nicht den Rückschritt vor", () => {
    const d = deal(), seen = [d.stage("Angebot", 0), d.stage("Verhandlung", 5)];
    const [item] = review(seen).actions;
    expect(item!.deal!.candidate).toBe("Verhandlung");
    saveDeal(store, { rowID: d.rowID }, { stage: "Verhandlung" });
    expect(review(seen).actions).toEqual([]);
  });

  it("Kollegen: übernommen oder abgelehnt kommt das Paar aus derselben Quelle nicht wieder", () => {
    const day = MEETING.filter((e) => e.atMs === START_MS && e.email !== NEWCOMER.email);
    const [item] = review(day).actions;
    expect(item!.colleague).toBeDefined();
    const made = request<{ id: string }>({ op: "applySuggestion", item: item! });
    expect(evidenceFor(store, made.id, day.map((e) => e.source!))).toMatchObject([{ source: { kind: "calendar", id: `termin-auftakt@${START_MS}` }, atMs: START_MS }]);
    unlink(store, made.id);
    expect(review(day).actions).toEqual([]);
    const other = day.map((e) => ({ ...e, source: { kind: "calendar" as const, id: "termin-zwei" } }));
    request({ op: "dismissSuggestion", item: review(other).actions[0]! });
    expect(review([...day, ...other]).actions).toEqual([]);
  });
});

describe("Privat und Team bleiben getrennt", () => {
  it("die private Kim wird eine eigene Person ohne Firma, die Kontakte der Firma ändern sich nicht", () => {
    const before = JSON.stringify(NAMESAKES.map((n) => store.blocks.get(person(n.email).id)));
    const [found] = review([PRIVATE.mail]).list;
    const { id } = request<{ id: string }>({ op: "acceptSuggestion", name: found!.name, email: found!.email, linkCompany: true, rhythm: "", sources: found!.sources! });
    expect(person(PRIVATE.person.email)).toMatchObject({ id, name: "Kim Vorlage" });
    expect(person(PRIVATE.person.email).companyID).toBeUndefined();
    expect(JSON.stringify(NAMESAKES.map((n) => store.blocks.get(person(n.email).id)))).toBe(before);
    expect(overview(store).companies).toHaveLength(1);
  });

  it("eine private Notiz liefert keine Vorschläge, ein Gespräch schon", () => {
    const call = (title: string, text: string, info: object) => {
      const id = createMeeting(store, { parent: "w", title, info: { status: "ready", ...info } });
      appendTranscript(store, id, [{ t: text, s: 0, e: 1 }] as never);
      return id;
    };
    const note = call(PRIVATE.voiceNote.title, PRIVATE.voiceNote.transcript, { voiceNote: true });
    expect(review([], note)).toMatchObject({ list: [], actions: [], unclear: [] });
    expect(review([], call(CALL.title, CALL.transcript, { attendees: CALL.attendees })).list).toMatchObject([{ email: NEWCOMER.email }]);
  });

  it("die eigene Personen-Datenbank wird nie mit dem CRM zusammengeführt", () => {
    const own = createDatabase(store, { parent: "w", title: "Meine Leute" }).databaseID;
    const mail = dbops.addProperty(store, own, "E-Mail", "email")!;
    const row = addRow(store, own, { title: "Ada privat", values: { [mail]: dbops.pv("email", CONTACTS.purchasing.email) } })!;
    request({ op: "setPeopleSource", source: { databaseID: own, columns: { email: mail } } });
    const before = JSON.stringify(store.blocks.get(row));
    const team = person(CONTACTS.purchasing.email);
    expect(merge(store, team.id, row)).toBe(false);
    expect(merge(store, row, team.id)).toBe(false);
    review(LAST_MAIL);
    updateRecord(store, team.id, { phone: "+49 30 999999" });
    expect(JSON.stringify(store.blocks.get(row))).toBe(before);
    expect(plainText(store.blocks.get(row)!.values?.[TITLE_PROPERTY_ID] ? "" : store.blocks.get(row)!.text)).toBe("Ada privat");
  });
});

describe("Dubletten", () => {
  it("gleiche Adresse, gleiche Nummer oder gleiche Domain gelten als mögliche Dublette", () => {
    const ada = person(CONTACTS.purchasing.email).id;
    expect(duplicatesOf(store, ada).map((p) => p.id)).toEqual([person(SAME_PHONE.email).id]);
    const twin = addRow(store, PEOPLE_DB_ID, { title: "Ada andere Schreibweise", values: { [P.email]: dbops.pv("email", CONTACTS.purchasing.email.toUpperCase()) } })!;
    expect(duplicatesOf(store, ada).map((p) => p.id).sort()).toEqual([person(SAME_PHONE.email).id, twin].sort());
    const firm = overview(store).companies[0]!.id, other = createCompany(store, { name: "Optik Nord" }).id;
    dbops.setValue(store, other, P.domain, dbops.pv("text", `shop.example, ${COMPANY.domain}`));
    expect(duplicatesOf(store, firm).map((c) => c.id)).toEqual([other]);
  });

  it("dieselbe Beziehung zweimal erscheint einmal; eigene Notizen bleiben sichtbar, Lösen nimmt je Schritt eine Zeile", () => {
    const [a, b] = [person(CONTACTS.purchasing.email).id, person(CONTACTS.technology.email).id];
    request({ op: "link", fromID: a, toID: b, type: "crmRelColleague" });
    const row = (from: string, to: string, title = "") => addRow(store, LINKS_DB_ID, { title, values: { [P.from]: dbops.pv("relation", [from]), [P.to]: dbops.pv("relation", [to]), [P.kind]: dbops.pv("select", "crmRelColleague") } })!;
    row(b, a, "Seit 2025");
    expect(relationsOf(store, a)).toMatchObject([{ personID: b, label: "Colleague of", note: "Seit 2025" }]);
    row(a, b, "Aus dem Studium");
    expect(relationsOf(store, a).map((r) => r.note).sort()).toEqual(["Aus dem Studium", "Seit 2025"]);
    unlink(store, relationsOf(store, a).find((r) => r.note === "Seit 2025")!.edgeID);
    expect(relationsOf(store, a).map((r) => r.note)).toEqual(["Aus dem Studium"]);
    unlink(store, relationsOf(store, a)[0]!.edgeID);
    expect(relationsOf(store, a).map((r) => r.note)).toEqual([undefined]);
  });
});

describe("Verlauf", () => {
  const source = "based://mail/thread-angebot";
  const note = (id: string, text: string, date = "2026-12-07", from: string | undefined = source) =>
    new WorkspaceTools(store).callSync("crm_note", { id, text, date, ...(from ? { source: from } : {}) } as never).text;
  const lines = (id: string) => store.children("b:" + id).map((k) => store.blocks.get(k)!).filter((b) => /list/i.test(b.type));

  it("dieselbe Mail ergibt keinen zweiten Eintrag, auch wenn der erste von Hand umgeschrieben wurde", () => {
    const ada = person(CONTACTS.purchasing.email).id;
    expect(note(ada, "Fragt nach einem Angebot.")).toContain("Noted");
    store.transact("Edit", (tx) => tx.update(lines(ada)[0]!.id, (b) => { b.text = "2026-12-07 · Von Hand: will zwei Geräte."; }));
    expect(note(ada, "Bittet um ein Angebot.")).toContain("Already in the history");
    expect(historyOf(store, ada).map((e) => e.text)).toEqual(["Von Hand: will zwei Geräte."]);
  });

  it("ein von Hand gelöschter Eintrag kommt aus derselben Quelle nicht wieder, ohne Quelle schon", () => {
    const ada = person(CONTACTS.purchasing.email).id;
    note(ada, "Fragt nach einem Angebot.");
    store.transact("Delete", (tx) => tx.remove(`block:${lines(ada)[0]!.id}`));
    expect(note(ada, "Fragt nach einem Angebot.")).toContain("Nothing was added");
    expect(historyOf(store, ada)).toEqual([]);
    expect(note(ada, "Fragt nach einem Angebot.", "2026-12-07", "")).toContain("Noted");
  });

  it("liest auch einen zweiten Abschnitt „History“, neueste zuerst", () => {
    const ada = person(CONTACTS.purchasing.email).id, parse = (md: string) => md.split("\n").map((l) => (l.startsWith("## ")
      ? { type: "heading2", text: [{ t: l.slice(3), m: {} }], props: {}, children: [] } : { type: "bulletedList", text: [{ t: l.slice(2), m: {} }], props: {}, children: [] })) as never;
    addHistory(store, ada, { day: "2026-12-02", text: "Eins" }, parse);
    store.transact("Zweiter Abschnitt", (tx) => {
      for (const [i, [type, text]] of ([["text", "Dazwischen"], ["heading2", "History"], ["bulletedList", "2026-12-03 · Zwei"]] as const).entries())
        tx.put({ kind: "block", data: { id: `00000000-0000-4000-8000-00000000000${i}`, type, parent: "b:" + ada, sk: `zz${i}`, text, createdAt: 0, updatedAt: 0 } as never });
    });
    expect(historyOf(store, ada).map((e) => e.text)).toEqual(["Zwei", "Eins"]);
  });
});
