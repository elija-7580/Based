// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Vorschläge im CRM bestätigen (#727): Geschrieben wird nur, was noch genau so gilt wie angezeigt. Jeder Fall in beiden
// Datenformaten. Grundfälle: crm-suggestions.test.ts, zwei Geräte: apps/web/src/worker/crm-two-devices.test.ts
import {
  createDatabase, createMeeting, dbops, derivedID, isTrashed, makeBlock, MemoryPersistence, objectLink, parseObjectLink, plainText, putMarkdownBlocks, restorePages, sortKeys, trashPages, WorkspaceStore,
} from "@based/core";
import { beforeEach, describe, expect, it } from "vitest";
import {
  COMPANIES_BLOCK_ID, COMPANIES_DB_ID, createCompany, createPipeline, customersRequest, deals, evidenceFor, historyOf, link, LINKS_DB_ID, merge, overview, P, PEOPLE_DB_ID, relationsOf, saveDeal, unlink,
  type ContactSuggestion, type CustomersQuery, type Encounter, type ReviewAction, type UnclearMatch,
} from "../src/crm/index.js";
import { decide, relationOf } from "../src/crm/decisions.js";
import { postPageComment, WorkspaceTools } from "../src/index.js";
import { eventsInWindow } from "../src/calendar/ics.js";
import { COMPANY, CONTACTS, LAST_MAIL, MEETING, NEWCOMER, PRIVATE, seedCompany, START_MS } from "./crm-company.js";

const DAY = 86_400_000;
type Review = { list: ContactSuggestion[]; actions: ReviewAction[]; unclear: UnclearMatch[] };

describe.each([["bisheriges Format", false], ["Spalten als eigene Records", true]])("%s", (_name, propertyRecords) => {
  let store: WorkspaceStore, persistence: MemoryPersistence;
  const request = <T>(q: CustomersQuery) => customersRequest(store, q) as T;
  const review = (seen: readonly Encounter[]) => request<Review>({ op: "reviewSuggestions", seen: [...seen] });
  const apply = (item: ReviewAction) => request<Record<string, unknown>>({ op: "applySuggestion", item });
  const person = (email: string) => overview(store).people.find((p) => p.email === email)!;
  const active = (email: string) => overview(store).people.filter((p) => p.email === email);
  const decisions = () => JSON.stringify([...store.blocks.values()].filter((b) => b.type === "crmDecision"));
  const event = (title: string, day = 0, id = `mail-${title}`): Encounter => ({ email: CONTACTS.purchasing.email, title, atMs: START_MS + day * DAY, source: { kind: "mail", id } });
  const accept = (found: ContactSuggestion, more: object = {}) =>
    request<Record<string, unknown>>({ op: "acceptSuggestion", name: found.name, email: found.email, linkCompany: true, rhythm: "", sources: found.sources!, ...more });
  const note = (id: string, text: string, source?: string, date = "2026-12-07") => new WorkspaceTools(store).callSync("crm_note", { id, text, date, ...(source ? { source } : {}) } as never);

  beforeEach(() => {
    persistence = new MemoryPersistence();
    store = new WorkspaceStore({ node: "test", persistence, propertyRecords });
    seedCompany((q) => customersRequest(store, q));
  });

  /** Ein Deal der Firma mit Währung und Zuständigkeit. */
  function deal() {
    const pipeline = createPipeline(store, "Deals", "company", ["Anfrage", "Angebot", "Verhandlung"]);
    const made = saveDeal(store, { pipelineID: pipeline.id, recordID: overview(store).companies[0]!.id }, { title: "Messgeräte", stage: "Anfrage", amount: 100 });
    if ("error" in made) throw new Error(made.error);
    const currency = dbops.addProperty(store, pipeline.id, "Currency", "text")!;
    const owner = dbops.addProperty(store, pipeline.id, "Owner", "select")!;
    return { pipeline, rowID: made.rowID, currency, owner, value: (id: string) => store.blocks.get(made.rowID)!.values?.[id], stage: () => deals(store, START_MS).find((x) => x.rowID === made.rowID)!.stage };
  }
  /** Eine zweite Firma mit derselben Domain. */
  const createTwin = () => dbops.addRow(store, store.blocks.get(overview(store).companies[0]!.id)!.parent.slice(2), { title: "Nordhafen Service", values: { [P.domain]: dbops.pv("text", COMPANY.domain) } })!;
  /** Dieselbe Beziehung zweimal, wie von zwei Geräten. */
  function twins() {
    const [a, b] = [person(CONTACTS.purchasing.email).id, person(CONTACTS.technology.email).id];
    const first = link(store, { fromID: a, toID: b, type: "crmRelColleague" }) as { edgeID: string };
    const second = dbops.addRow(store, LINKS_DB_ID, { title: "", values: { [P.from]: dbops.pv("relation", [b]), [P.to]: dbops.pv("relation", [a]), [P.kind]: dbops.pv("select", "crmRelColleague") } })!;
    return { a, first: first.edgeID, second, left: () => relationsOf(store, a).map((r) => r.edgeID) };
  }
  function pricedDeal() {
    const d = deal();
    dbops.setValue(store, d.rowID, d.currency, dbops.pv("text", "EUR"));
    return d;
  }

  describe("Rohwert und Spaltentyp (Befund 3)", () => {
    it("eine Notiz in der umgestellten Betragsspalte wird nicht durch einen Betrag ersetzt", () => {
      const d = pricedDeal(), [before] = review([event("Deal amount: EUR 50")]).actions;
      dbops.changePropertyType(store, d.pipeline.id, P.revenue, "text");
      dbops.setValue(store, d.rowID, P.revenue, dbops.pv("text", "Handnotiz"));
      expect(review([event("Deal amount: EUR 50")]).actions).toEqual([]);
      expect(apply(before!)).toHaveProperty("error");
      expect(d.value(P.revenue)).toEqual({ text: { _0: "Handnotiz" } });
    });

    it("ein fremder Rohwert in der Betragsspalte verhindert Vorschlag und Übernahme, ein leeres Feld nicht", () => {
      const d = pricedDeal(), seen = [event("Deal amount: EUR 50")], [before] = review(seen).actions;
      dbops.setValue(store, d.rowID, P.revenue, dbops.pv("text", "etwa 80"));
      expect(review(seen).actions).toEqual([]);
      expect(apply(before!)).toHaveProperty("error");
      expect(d.value(P.revenue)).toEqual({ text: { _0: "etwa 80" } });
      dbops.setValue(store, d.rowID, P.revenue, null);
      const [empty] = review(seen).actions;
      expect(empty!.deal!.current).toBe("Amount: Unset");
      expect(apply(empty!)).toEqual({ id: d.rowID, existed: false });
    });

    it("eine echte Option „Unassigned“ ist nicht dasselbe wie ein leeres Feld", () => {
      const d = deal();
      const [unassigned, jo] = ["Unassigned", "Jo"].map((name) => dbops.addOption(store, d.pipeline.id, d.owner, name)!);
      const [shown] = review([event("Deal owner: Jo")]).actions;
      dbops.setValue(store, d.rowID, d.owner, dbops.pv("select", unassigned!));
      expect(apply(shown!)).toMatchObject({ error: "changed" });
      expect(d.value(d.owner)).toEqual({ select: { _0: unassigned! } });
      expect(apply(review([event("Deal owner: Jo")]).actions[0]!)).toMatchObject({ existed: false });
      expect(d.value(d.owner)).toEqual({ select: { _0: jo! } });
    });
  });

  it("ein Termin ohne UID bringt seinen Titel nicht in die Entscheidung; die sichtbare Quelle bleibt erkennbar (Befund 4)", () => {
    const [parsed] = eventsInWindow(["BEGIN:VCALENDAR", "BEGIN:VEVENT", "DTSTART:20261207T090000Z", "DTEND:20261207T100000Z", "SUMMARY:Vertraulicher Titel", "END:VEVENT", "END:VCALENDAR"].join("\r\n"), { fromMs: START_MS - DAY, toMs: START_MS + DAY } as never);
    expect(parsed!.id).toContain("Vertraulicher Titel");
    const seen: Encounter[] = [{ name: NEWCOMER.name, email: NEWCOMER.email, title: "x", atMs: START_MS, source: { kind: "calendar", id: `abo:${parsed!.id}@${START_MS}` } }];
    const made = accept(review(seen).list[0]!) as { id: string };
    expect(decisions()).not.toMatch(/Vertraulich|Titel/);
    expect(evidenceFor(store, made.id)).toHaveLength(1);
    expect(evidenceFor(store, made.id, seen.map((e) => e.source!))[0]!.source).toEqual(seen[0]!.source);
    expect(review(seen).list).toEqual([]);
  });

  describe("Beim Schreiben noch einmal geprüft (Befund 6)", () => {
    const stage = () => { const d = deal(); return { ...d, item: review([event("Angebot")]).actions[0]! }; };
    const unchanged = (d: ReturnType<typeof stage>) => { expect(apply(d.item)).toEqual({ error: "outdated" }); expect(deals(store, START_MS).find((x) => x.rowID === d.rowID)!.stage).toBe("Anfrage"); };

    it("der Deal gehört inzwischen einer anderen Firma", () => {
      const d = stage(), other = createCompany(store, { name: "Andere Firma", domain: "andere-firma.example" });
      dbops.setValue(store, d.rowID, P.record, dbops.pv("relation", [other.id]));
      unchanged(d);
    });

    it("die Person hat inzwischen eine andere Firma oder ist im Papierkorb", () => {
      const d = stage(), other = createCompany(store, { name: "Andere Firma", domain: "andere-firma.example" }), ada = person(CONTACTS.purchasing.email).id;
      dbops.setValue(store, ada, P.company, dbops.pv("relation", [other.id]));
      unchanged(d);
      dbops.setValue(store, ada, P.company, dbops.pv("relation", [overview(store).companies.find((c) => c.name === COMPANY.name)!.id]));
      trashPages(store, [ada]);
      unchanged(d);
    });

    it("ein zweiter offener Deal macht die Zuordnung mehrdeutig", () => {
      const d = stage();
      saveDeal(store, { pipelineID: d.pipeline.id, recordID: overview(store).companies[0]!.id }, { title: "Wartung", stage: "Anfrage" });
      unchanged(d);
    });

    it("Kollegen: eine der beiden hat inzwischen eine andere Firma", () => {
      const pair = review(MEETING.slice(0, 2)).actions.find((a) => a.colleague)!, other = createCompany(store, { name: "Andere Firma", domain: "andere-firma.example" });
      dbops.setValue(store, pair.colleague!.id, P.company, dbops.pv("relation", [other.id]));
      expect(apply(pair)).toEqual({ error: "outdated" });
      expect(relationsOf(store, pair.person.id)).toEqual([]);
    });
  });

  describe("Wiederholte Übernahme (Befund 7)", () => {
    it("Person: nach dem Löschen legt die Wiederholung nichts an, nach dem Wiederherstellen gibt es eine", () => {
      const found = review(LAST_MAIL).list[0]!, made = accept(found) as { id: string };
      expect(accept(found)).toEqual({ id: made.id, existed: true });
      trashPages(store, [made.id]);
      expect(accept(found)).toEqual({ error: "removed" });
      restorePages(store, [made.id]);
      expect(active(NEWCOMER.email).map((p) => p.id)).toEqual([made.id]);
    });

    it("Beziehung: gelöst kommt sie durch die Wiederholung nicht zurück", () => {
      const pair = review(MEETING.slice(0, 2)).actions.find((a) => a.colleague)!, made = apply(pair) as { id: string };
      expect(apply(pair)).toEqual({ id: made.id, existed: true });
      unlink(store, made.id);
      expect(apply(pair)).toEqual({ error: "removed" });
      expect(relationsOf(store, pair.person.id)).toEqual([]);
    });

    it("Deal: im Papierkorb meldet die Wiederholung das", () => {
      const d = deal(), item = review([event("Angebot")]).actions[0]!;
      expect(apply(item)).toEqual({ id: d.rowID, existed: false });
      trashPages(store, [d.rowID]);
      expect(apply(item)).toEqual({ error: "removed" });
    });
  });

  describe("Beziehung lösen (Befund 8)", () => {
    it("ein leeres Doppel geht mit", () => {
      const t = twins();
      unlink(store, t.first);
      expect(t.left()).toEqual([]);
    });
    it("ein Doppel mit Wert in einer eigenen Spalte bleibt", () => {
      const t = twins(), column = dbops.addProperty(store, LINKS_DB_ID, "Quelle", "text")!;
      dbops.setValue(store, t.second, column, dbops.pv("text", "Messe 2025"));
      unlink(store, t.first);
      expect(t.left()).toEqual([t.second]);
    });
    it("ein Doppel mit Seiteninhalt bleibt", () => {
      const t = twins(), parent = "b:" + t.second;
      store.transact("Notiz", (tx) => putMarkdownBlocks(store, tx, [{ type: "text", text: [{ t: "Kennengelernt auf der Messe", m: {} }], props: {}, children: [] }], parent, sortKeys(store, parent, { kind: "end" }, 1)));
      unlink(store, t.first);
      expect(t.left()).toEqual([t.second]);
    });
    it("ein Doppel mit Beleg aus einer anderen Quelle bleibt", () => {
      const t = twins(), pair = relationOf(t.a, person(CONTACTS.technology.email).id);
      decide(store, [pair], [event("Auftakt")], { target: t.first });
      decide(store, [pair], [event("Messe")], { target: t.second });
      unlink(store, t.first);
      expect(t.left()).toEqual([t.second]);
    });
  });

  it("scheitert das Speichern, melden Übernehmen, Ablehnen und Notiz einen Fehler (Befund 9)", () => {
    const d = deal(), ada = person(CONTACTS.purchasing.email).id;
    const item = review([event("Angebot")]).actions[0]!, found = review(LAST_MAIL).list[0]!, write = persistence.write.bind(persistence);
    const failing = <T>(run: () => T): T => {
      persistence.write = () => { throw new Error("test disk full"); };
      try { return run(); } finally { persistence.write = write; store.retryWrites(); }
    };
    expect(failing(() => apply(item))).toEqual({ error: "write" });
    expect(failing(() => request({ op: "dismissSuggestion", item }))).toEqual({ error: "write" });
    expect(failing(() => accept(found))).toEqual({ error: "write" });
    expect(failing(() => { const r = note(ada, "Hat angerufen."); return r.isError ?? false; })).toBe(true);
    expect(deals(store, START_MS)[0]!.stage).toBe("Anfrage");
    expect(active(NEWCOMER.email)).toEqual([]);
    expect(historyOf(store, ada)).toEqual([]);
    expect(apply(item)).toEqual({ id: d.rowID, existed: false });
  });

  it("scheitert das Speichern schon beim Einrichten des leeren CRM, entsteht auch keine Person", () => {
    const disk = new MemoryPersistence(), empty = new WorkspaceStore({ node: "leer", persistence: disk });
    const [found] = customersRequest(empty, { op: "suggest", seen: [...LAST_MAIL] }) as ContactSuggestion[];
    disk.write = () => { throw new Error("test disk full"); };
    const q = { op: "acceptSuggestion", name: found!.name, email: found!.email, linkCompany: true, rhythm: "crmEveryWeek" } as const;
    expect(customersRequest(empty, { ...q, sources: found!.sources! })).toEqual({ error: "write" });
    expect(() => customersRequest(empty, q)).toThrow("Saving failed");
    expect(overview(empty).people).toEqual([]);
  });

  describe("Quellen genau vergleichen (Befund 11)", () => {
    const ada = () => person(CONTACTS.purchasing.email).id;
    const lines = (id: string) => historyOf(store, id).map((e) => e.text);

    it("eine Quelle, deren Kennung mit der anderen beginnt, ist eine andere", () => {
      note(ada(), "Zweiter Verlauf.", "based://mail/thread-angebot-2");
      note(ada(), "Erster Verlauf.", "based://mail/thread-angebot");
      expect(lines(ada()).sort()).toEqual(["Erster Verlauf.", "Zweiter Verlauf."]);
    });

    it("zwei Quellen mit demselben Satz am selben Tag ergeben zwei Einträge, ohne Quelle zählt der Satz", () => {
      note(ada(), "Hat zugesagt.", "based://mail/a");
      note(ada(), "Hat zugesagt.", "based://mail/b");
      expect(lines(ada())).toHaveLength(2);
      note(ada(), "Hat zugesagt.");
      expect(lines(ada())).toHaveLength(2);
    });

    it("eine Terminserie gilt für die Person als eine Quelle, im Verlauf zählt jeder Termin", () => {
      const serie = (ms: number): Encounter => ({ name: NEWCOMER.name, email: NEWCOMER.email, title: "Wochentermin", atMs: ms, source: { kind: "calendar", id: `weekly@${ms}` } });
      request({ op: "dismissSuggestion", item: review([serie(1796634000000)]).list[0]! });
      expect(review([serie(1797238800000)]).list).toEqual([]);
      note(ada(), "Kurz.", "based://event/weekly%401796634000000", "2026-12-07");
      note(ada(), "Kurz.", "based://event/weekly%401797238800000", "2026-12-14");
      expect(lines(ada())).toHaveLength(2);
    });

    it("nach dem Zusammenführen entsteht ein von Hand umgeschriebener oder gelöschter Eintrag nicht neu", () => {
      const bo = person(CONTACTS.technology.email).id, lastLine = () => store.children("b:" + bo).at(-1)!;
      note(bo, "Fragt nach Preisen.", "based://mail/preise");
      store.transact("Edit", (tx) => tx.update(lastLine(), (b) => { b.text = "2026-12-07 · Von Hand: Preise geklärt."; }));
      note(bo, "Fragt nach Terminen.", "based://mail/termine", "2026-12-08");
      const gone = store.children("b:" + bo).find((k) => plainText(store.blocks.get(k)!.text).startsWith("2026-12-08"))!;
      store.transact("Delete", (tx) => tx.remove(`block:${gone}` as never));
      merge(store, ada(), bo);
      note(ada(), "Fragt nach Preisen.", "based://mail/preise");
      note(ada(), "Fragt nach Terminen.", "based://mail/termine", "2026-12-08");
      expect(lines(ada())).toEqual(["Von Hand: Preise geklärt."]);
    });
  });

  describe("Mehrdeutig oder veraltet (Befund 12)", () => {
    it("zwei Firmen mit derselben Domain: Auswahl statt erster Treffer", () => {
      const second = createTwin();
      const found = review(LAST_MAIL).list[0]!;
      expect(found.companyName).toBeUndefined();
      expect(found.unsure!.filter((u) => u.reason === "domain").map((u) => u.name).sort()).toEqual([COMPANY.name, "Nordhafen Service"]);
      const made = accept(found) as { id: string };
      expect(person(NEWCOMER.email).companyID).toBeUndefined();
      store.undo();
      expect(store.blocks.has(made.id)).toBe(false);
      expect(accept(found, { companyID: person(CONTACTS.purchasing.email).id })).toEqual({ error: "outdated" });
      expect(person(NEWCOMER.email)).toBeUndefined();
      accept(found, { companyID: second });
      expect(person(NEWCOMER.email).companyID).toBe(second);
    });

    it.each(["übernommen", "abgelehnt"])("nach dem neueren Anlass (%s) schlägt der ältere allein nichts mehr vor", (how) => {
      const d = deal(), older = event("Angebot", 0), newer = event("Verhandlung", 2);
      const [stale] = review([older]).actions, [fresh] = review([older, newer]).actions;
      request(how === "übernommen" ? { op: "applySuggestion", item: fresh! } : { op: "dismissSuggestion", item: fresh! });
      const stage = deals(store, START_MS).find((x) => x.rowID === d.rowID)!.stage;
      expect(review([older]).actions).toEqual([]);
      expect(apply(stale!)).toHaveProperty("error");
      expect(deals(store, START_MS)[0]!.stage).toBe(stage);
    });
  });

  describe("Kennungen von außen nur als Prüfwert (Nachprüfung 2)", () => {
    const ics = (...lines: string[]) => eventsInWindow(["BEGIN:VCALENDAR", "BEGIN:VEVENT", ...lines, "END:VEVENT", "END:VCALENDAR"].join("\r\n"), { fromMs: START_MS - DAY, toMs: START_MS + 15 * DAY });
    it.each([
      ["ohne UID und ohne Sekunden", ["DTSTART:20261207T0900Z", "DTEND:20261207T1000Z", "SUMMARY:PrivatOhneSekunden"], "PrivatOhneSekunden"],
      ["Adresse als UID", ["DTSTART:20261207T090000Z", "DTEND:20261207T100000Z", `UID:${NEWCOMER.email}`, "SUMMARY:x"], NEWCOMER.email],
      ["Name in der UID einer Serie", ["DTSTART:20261207T090000Z", "DTEND:20261207T100000Z", "RRULE:FREQ=WEEKLY;COUNT=2", "UID:Dana-Neu@office.example", "SUMMARY:x"], "Dana-Neu"],
    ])("Kalender: %s", (_case, lines, secret) => {
      const seen = ics(...lines).map((e): Encounter => ({ ...NEWCOMER, title: "x", atMs: e.startMs, source: { kind: "calendar", id: `abo:${e.id}` } }));
      expect(seen[0]!.source!.id).toContain(secret);
      const { id } = accept(review(seen).list[0]!) as { id: string };
      request({ op: "dismissSuggestion", item: { name: "x", email: PRIVATE.person.email, companyName: undefined, sources: seen } as never });
      expect(decisions()).not.toContain(secret);
      expect(evidenceFor(store, id, seen.map((e) => e.source!))[0]!.source).toEqual(seen.at(-1)!.source);
      expect(review(seen).list).toEqual([]);
    });

    it("auch eine Mail steht nur als Prüfwert da, ein Gespräch in Based mit der Kennung seines Blocks", () => {
      const made = accept(review(LAST_MAIL).list[0]!) as { id: string }, call = createMeeting(store, { parent: "w", title: "x", info: { status: "ready" } });
      expect(decisions()).not.toContain(LAST_MAIL[0]!.source!.id);
      expect(evidenceFor(store, made.id, LAST_MAIL.map((e) => e.source!))).toMatchObject([{ source: LAST_MAIL[0]!.source }]);
      decide(store, [["person", NEWCOMER.email]], [{ ...NEWCOMER, title: "x", atMs: START_MS + 9 * DAY, source: { kind: "call", id: call } }], { target: made.id });
      expect(evidenceFor(store, made.id)[0]!.source).toEqual({ kind: "call", id: call });
    });

    it("nur der eigene Beginn macht eine Kennung zum Serientermin, andere Ziffern am Ende nicht", () => {
      const seen = ["patient@123456789", "patient@123456790", "patient@2026-12-07"].flatMap((id) => [NEWCOMER, CONTACTS.management].map((who): Encounter => ({ ...who, title: "x", atMs: START_MS, source: { kind: "calendar", id } })));
      for (const left of [3, 2, 1]) {
        const [found] = review(seen).list;
        expect(found?.sources?.length).toBe(left);
        request({ op: "dismissSuggestion", item: { ...found!, sources: found!.sources!.slice(0, 1) } });
      }
      expect(review(seen).list).toEqual([]);
    });
  });

  it("die gewählte Firma ist inzwischen im Papierkorb: nichts anlegen, auch nicht bei der anderen mit derselben Domain (Nachprüfung 3)", () => {
    const second = createTwin(), [found] = review(LAST_MAIL).list;
    trashPages(store, [second]);
    expect(accept(found!, { companyID: second })).toEqual({ error: "outdated" });
    expect(active(NEWCOMER.email)).toEqual([]);
  });

  describe("Die Vorschau gilt genau für das Gezeigte (Nachprüfung 4)", () => {
    it("Person und Deal sind zusammen zu einer anderen Firma mit derselben Domain gewechselt", () => {
      const d = deal(), [item] = review([event("Angebot")]).actions, second = createTwin();
      dbops.setValue(store, person(CONTACTS.purchasing.email).id, P.company, dbops.pv("relation", [second]));
      dbops.setValue(store, d.rowID, P.record, dbops.pv("relation", [second]));
      expect(apply(item!)).toEqual({ error: "outdated" });
      expect(d.stage()).toBe("Anfrage");
    });

    it("ein Deal mit zwei Firmen ist keiner eindeutig zuzuordnen", () => {
      const d = deal(), seen = [event("Angebot")], [item] = review(seen).actions, first = overview(store).companies[0]!.id;
      const other = createCompany(store, { name: "Andere Firma", domain: "andere-firma.example" }).id;
      for (const both of [[first, other], [other, first]]) {
        dbops.setValue(store, d.rowID, P.record, dbops.pv("relation", both));
        expect(apply(item!)).toEqual({ error: "outdated" });
        expect(review(seen)).toMatchObject({ actions: [], unclear: [{ reason: "deal", candidates: [{ id: d.rowID }] }] });
        for (const { deal } of review(seen).unclear[0]!.candidates) expect(apply({ event: seen[0]!, person: item!.person, deal: deal! })).toEqual({ error: "outdated" });
      }
      expect(d.stage()).toBe("Anfrage");
    });

    it("die Adresse der vorgeschlagenen Kollegin oder des Kollegen wurde ersetzt", () => {
      const pair = review(MEETING.slice(0, 2)).actions.find((a) => a.colleague)!;
      request({ op: "update", id: pair.colleague!.id, patch: { email: `jemand.anders@${COMPANY.domain}` } });
      expect(apply(pair)).toEqual({ error: "outdated" });
      expect(relationsOf(store, pair.person.id)).toEqual([]);
    });

    it("unter dem gezeigten Namen steht inzwischen eine andere Option", () => {
      const d = deal(), jo = dbops.addOption(store, d.pipeline.id, d.owner, "Jo")!, [item] = review([event("Deal owner: Jo")]).actions;
      dbops.updateOption(store, d.pipeline.id, d.owner, jo, (o) => { o.name = "Jo B."; });
      dbops.addOption(store, d.pipeline.id, d.owner, "Jo");
      expect(apply(item!)).toEqual({ error: "outdated" });
      expect(d.value(d.owner)).toBeUndefined();
    });
  });

  describe("Beim Lösen bleibt jede Zeile, auf der mehr steht (Nachprüfung 5)", () => {
    it("ein zweites Ziel", () => {
      const t = twins(), third = person(CONTACTS.management.email).id;
      dbops.setValue(store, t.second, P.to, dbops.pv("relation", [t.a, third]));
      unlink(store, t.first);
      expect(t.left()).toEqual([t.second]);
    });
    it("ein Kommentar auf der Seite", () => {
      const t = twins();
      postPageComment(store, t.second, { author: "user", name: "Ada" } as never, "Wichtig für das nächste Gespräch");
      expect(JSON.stringify([...store.blocks.values()])).toContain("Wichtig für das nächste");
      unlink(store, t.first);
      expect(t.left()).toEqual([t.second]);
    });
  });

  it("nach dem Löschen und neu Anlegen von Hand meldet die Wiederholung das Entfernte, nicht die neue Person (Nachprüfung 8)", () => {
    const [found] = review(LAST_MAIL).list, { id } = accept(found!) as { id: string };
    trashPages(store, [id]);
    request({ op: "createContact", name: "Dana von Hand", email: NEWCOMER.email });
    const byHand = person(NEWCOMER.email);
    expect(byHand.id).not.toBe(id);
    expect(accept(found!, { rhythm: "crmEveryWeek" })).toEqual({ error: "removed" });
    expect(person(NEWCOMER.email)).toEqual(byHand);
  });

  it("Abgelehntes lässt sich über das alte Objekt nicht mehr übernehmen (Nachprüfung 9)", () => {
    const d = deal(), [change] = review([event("Angebot")]).actions, pair = review(MEETING.slice(0, 2)).actions.find((a) => a.colleague)!, [found] = review(LAST_MAIL).list;
    for (const item of [change!, pair, found!]) request({ op: "dismissSuggestion", item });
    const before = decisions();
    expect([apply(change!), apply(pair), accept(found!)]).toEqual([{ error: "outdated" }, { error: "outdated" }, { error: "outdated" }]);
    expect(d.stage()).toBe("Anfrage");
    expect(relationsOf(store, pair.person.id)).toEqual([]);
    expect(active(NEWCOMER.email)).toEqual([]);
    expect(decisions()).toBe(before);
  });

  describe("Nachprüfung der dritten Runde", () => {
    const pairOf = (t: { first: string; second: string }) => [t.first, t.second].map((id) => isTrashed(store, id));
    const stageMail = (...who: { name: string; email: string }[]) => who.map(({ name, email }): Encounter => ({ name, email, title: "Angebot", atMs: START_MS, source: { kind: "mail", id: "thread-stufe" } }));
    const call = (title: string, attendees: string[]) => createMeeting(store, { parent: "w", title, info: { status: "ready", attendees } });

    describe("Beim Lösen geht nur ein nachweislich leeres Doppel mit (P1)", () => {
      it("zwei verschiedene Handnotizen in der auf Text umgestellten Spalte „Type“", () => {
        const t = twins();
        dbops.changePropertyType(store, LINKS_DB_ID, P.kind, "text");
        dbops.setValue(store, t.first, P.kind, dbops.pv("text", "aus dem Studium"));
        dbops.setValue(store, t.second, P.kind, dbops.pv("text", "vom Messestand"));
        expect(t.left().sort()).toEqual([t.first, t.second].sort());
        expect(unlink(store, t.first)).toBe(true);
        expect(pairOf(t)).toEqual([true, false]);
      });

      it("dieselbe Notiz in der umgestellten Spalte", () => {
        const t = twins();
        dbops.changePropertyType(store, LINKS_DB_ID, P.kind, "text");
        for (const id of [t.first, t.second]) dbops.setValue(store, id, P.kind, dbops.pv("text", "aus dem Studium"));
        unlink(store, t.first);
        expect(pairOf(t)).toEqual([true, false]);
      });

      it.each([
        ["ein ausdrückliches Nein", "checkbox", dbops.pv("checkbox", false)], ["eine Null", "number", dbops.pv("number", 0)],
        ["ein leerer Text", "text", dbops.pv("text", "")], ["eine unbekannte Wertart", "text", { later: { _0: null } } as never],
      ] as const)("%s in einer weiteren Spalte", (_case, type, value) => {
        const t = twins(), extra = dbops.addProperty(store, LINKS_DB_ID, "Extra", type)!;
        store.transact("t", (tx) => tx.update(t.second, (b) => { b.values = { ...b.values, [extra]: value }; }));
        unlink(store, t.first);
        expect(pairOf(t)).toEqual([true, false]);
      });

      it("eine Art, die es in der Auswahl nicht gibt", () => {
        const t = twins();
        for (const id of [t.first, t.second]) dbops.setValue(store, id, P.kind, dbops.pv("select", "eigeneArt"));
        unlink(store, t.first);
        expect(pairOf(t)).toEqual([true, false]);
      });
    });

    describe("Der Beleg geht nur an die eine gemeinte Person (P2-a)", () => {
      it("zwei Kontakte mit dieser Adresse", () => {
        const [found] = review(LAST_MAIL).list;
        for (const title of ["Dana am Mac", "Dana am Telefon"]) dbops.addRow(store, PEOPLE_DB_ID, { title, values: { [P.email]: dbops.pv("email", NEWCOMER.email) } });
        expect(accept(found!)).toEqual({ error: "outdated" });
        expect(decisions()).toBe("[]");
        expect(active(NEWCOMER.email)).toHaveLength(2);
      });

      it("eine inzwischen verbundene eigene Personen-Datenbank", () => {
        const [found] = review(LAST_MAIL).list, own = createDatabase(store, { parent: "w", title: "Meine Leute" }).databaseID;
        const mail = dbops.addProperty(store, own, "email", "E-Mail")!;
        const row = dbops.addRow(store, own, { title: "Dana privat", values: { [mail]: dbops.pv("email", NEWCOMER.email) } })!;
        request({ op: "setPeopleSource", source: { databaseID: own, columns: { email: mail } } });
        const before = JSON.stringify(store.blocks.get(row));
        expect(accept(found!)).toEqual({ error: "outdated" });
        expect(decisions()).toBe("[]");
        expect(JSON.stringify(store.blocks.get(row))).toBe(before);
      });
    });

    describe("Die Quelle wird beim Übernehmen vollständig neu zugeordnet (P2-b)", () => {
      it("eine zweite beteiligte Person hat inzwischen eine andere Firma", () => {
        const d = deal(), [change] = review(stageMail(CONTACTS.purchasing, CONTACTS.technology)).actions.filter((a) => a.deal);
        expect(change).toMatchObject({ deal: { candidate: "Angebot" } });
        const other = createTwin();
        request({ op: "update", id: person(CONTACTS.technology.email).id, patch: { companyID: other } });
        expect(person(CONTACTS.technology.email).companyID).toBe(other);
        expect(apply(change!)).toEqual({ error: "outdated" });
        expect(d.stage()).toBe("Anfrage");
        expect(decisions()).toBe("[]");
      });

      it("zur Adresse einer zweiten beteiligten Person gibt es inzwischen einen Kontakt bei einer anderen Firma", () => {
        const d = deal(), [change] = review(stageMail(CONTACTS.purchasing, NEWCOMER)).actions;
        dbops.addRow(store, PEOPLE_DB_ID, { title: NEWCOMER.name, values: { [P.email]: dbops.pv("email", NEWCOMER.email), [P.company]: dbops.pv("relation", [createTwin()]) } });
        expect(apply(change!)).toEqual({ error: "outdated" });
        expect(d.stage()).toBe("Anfrage");
      });

      it("das Gespräch ist im Papierkorb, umbenannt oder hat andere Teilnehmende", () => {
        const d = deal(), id = call("Angebot", [CONTACTS.purchasing.email]), seen = () => request<Review>({ op: "reviewSuggestions", seen: [], callID: id }).actions;
        const [change] = seen();
        expect(change).toMatchObject({ deal: { candidate: "Angebot" } });
        store.transact("t", (tx) => tx.update(id, (b) => { b.text = "Verhandlung"; }));
        expect(apply(change!)).toEqual({ error: "outdated" });
        store.transact("t", (tx) => tx.update(id, (b) => { b.text = "Angebot"; }));
        trashPages(store, [id]);
        expect(apply(change!)).toEqual({ error: "outdated" });
        expect(d.stage()).toBe("Anfrage");
        restorePages(store, [id]);
        expect(apply(change!)).toMatchObject({ existed: false });
        expect(d.stage()).toBe("Angebot");
      });
    });

    describe("Vorgeschlagene und eingetragene Adresse (P2-d)", () => {
      const corrected = { email: `dana.neumann@${COMPANY.domain}` };

      it("nach einer Korrektur ist auch die vorgeschlagene Adresse erledigt", () => {
        const [found] = review(LAST_MAIL).list, made = accept(found!, corrected);
        expect(made).toMatchObject({ existed: false });
        expect(review(LAST_MAIL).list).toEqual([]);
        for (const again of [corrected, {}, { email: `dana.n@${COMPANY.domain}` }]) expect(accept(found!, again)).toEqual({ id: made.id, existed: true });
        expect(overview(store).people.filter((p) => p.name === found!.name)).toHaveLength(1);
      });

      it("eine Ablehnung gilt auch für eine geänderte Adresse", () => {
        const [found] = review(LAST_MAIL).list;
        request({ op: "dismissSuggestion", item: found! });
        expect(accept(found!, corrected)).toEqual({ error: "outdated" });
        expect(accept(found!, { ...corrected, email: "" })).toEqual({ error: "outdated" });
        expect(active(corrected.email)).toEqual([]);
      });

      it("steht die vorgeschlagene Adresse inzwischen im CRM, legt die Korrektur niemanden daneben an", () => {
        const [found] = review(LAST_MAIL).list;
        request({ op: "createContact", name: "Dana von Hand", email: NEWCOMER.email });
        expect(accept(found!, corrected)).toEqual({ error: "outdated" });
        expect(active(corrected.email)).toEqual([]);
      });
    });

    it("ein von Hand geänderter Deal: Der alte Vorschlag lässt sich auch nicht mehr ablehnen (P2-e)", () => {
      const d = deal(), seen = [event("Angebot")], [change] = review(seen).actions;
      dbops.setValue(store, d.rowID, P.stage, { ...d.value(P.stage)!, ...dbops.pv("select", d.pipeline.stages.at(-1)!.id) });
      expect(d.stage()).toBe("Verhandlung");
      expect(request({ op: "dismissSuggestion", item: change! })).toEqual({ error: "outdated" });
      expect(decisions()).toBe("[]");
      const [now] = review(seen).actions;
      expect(request({ op: "dismissSuggestion", item: now! })).toEqual({ dismissed: 1 });
      expect(review(seen).actions).toEqual([]);
    });

    it("eine unklare Zuordnung, die inzwischen eindeutig ist, lässt sich nicht mehr ablehnen (P2-e)", () => {
      dbops.addRow(store, PEOPLE_DB_ID, { title: "Ada zwei", values: { [P.email]: dbops.pv("email", CONTACTS.purchasing.email) } });
      const [open] = review([event("Auftakt")]).unclear;
      expect(open).toMatchObject({ reason: "person" });
      trashPages(store, [active(CONTACTS.purchasing.email).find((p) => p.name === "Ada zwei")!.id]);
      expect(request({ op: "dismissSuggestion", item: open! })).toEqual({ error: "outdated" });
      expect(decisions()).toBe("[]");
    });

    describe("Quellen mit Klammern in der Kennung (P2-f)", () => {
      const links = (id: string) => store.children("b:" + id).flatMap((k) => { const { text } = store.blocks.get(k)!; return Array.isArray(text) ? text.flatMap((run) => run.m?.link ?? []) : []; });

      it("zwei Termine am selben Tag ergeben zwei Einträge, jeder mit vollständigem Link", () => {
        const { id } = person(CONTACTS.purchasing.email), ids = ["1) Plan-A", "1) Plan-B", "Plan (intern)"];
        for (const plan of ids) expect(note(id, `Besprochen: ${plan}`, objectLink({ type: "event", id: plan })).text).toMatch(/^Noted/);
        expect(historyOf(store, id)).toHaveLength(3);
        expect(links(id).map((l) => parseObjectLink(l)?.id).sort()).toEqual([...ids].sort());
        for (const plan of ids) expect(note(id, "Noch einmal", objectLink({ type: "event", id: plan })).text).toMatch(/^Already/);
        expect(historyOf(store, id)).toHaveLength(3);
      });

      it("ein Link von früher mit offener Klammer bleibt dieselbe Quelle", () => {
        const { id } = person(CONTACTS.purchasing.email), old = "based://event/Plan(intern)";
        note(id, "Erster Eintrag");
        store.transact("t", (tx) => tx.put({ kind: "block", data: makeBlock({ id: crypto.randomUUID().toUpperCase(), type: "bulletedList", parent: "b:" + id, sk: sortKeys(store, "b:" + id, { kind: "end" }, 1)[0]!, text: [{ t: "2026-12-07 · Alter Eintrag " }, { t: "Source", m: { link: old } }] }, store.now()) }));
        expect(historyOf(store, id)).toHaveLength(2);
        expect(note(id, "Noch einmal", old).text).toMatch(/^Already/);
        expect(historyOf(store, id)).toHaveLength(2);
      });
    });

    describe("Private Domains und gelöschte Firmen (P2-g)", () => {
      it("zwei Firmen mit eingetragener privater Domain sind weder Dubletten noch Ziel einer privaten Adresse", () => {
        const firms = ["Praxis Nord", "Praxis Süd"].map((title) => dbops.addRow(store, COMPANIES_DB_ID, { title, values: { [P.domain]: dbops.pv("text", "gmail.com") } })!);
        const [found] = review([PRIVATE.mail]).list;
        expect(found!.unsure?.map((u) => u.reason)).toEqual(["name", "name"]);
        expect(accept(found!, { companyID: firms[0] })).toEqual({ error: "outdated" });
        expect(accept(found!)).toMatchObject({ existed: false });
        expect(person(PRIVATE.person.email).companyID).toBeUndefined();
      });

      it("eine Firma unter der gelöschten Datenbank „Companies“ ist kein Ziel", () => {
        const other = createTwin(), [found] = review(LAST_MAIL).list;
        trashPages(store, [COMPANIES_BLOCK_ID]);
        expect(isTrashed(store, other)).toBe(true);
        expect(accept(found!, { companyID: other })).toEqual({ error: "outdated" });
        expect(active(NEWCOMER.email)).toEqual([]);
      });
    });

    describe("Was die Entscheidung verrät (P2-h)", () => {
      it("eine nur behauptete Anruf-Kennung steht nicht im Klartext da", () => {
        const secret = "Rückruf Frau Beispiel 0151 5550199";
        const seen = [NEWCOMER, CONTACTS.management].map((who): Encounter => ({ ...who, title: "x", atMs: START_MS, source: { kind: "call", id: secret } }));
        const [found] = request<ContactSuggestion[]>({ op: "suggest", seen }), made = accept(found!) as { id: string };
        expect(made).toMatchObject({ existed: false });
        expect(decisions()).not.toContain(secret);
        expect(evidenceFor(store, made.id, [{ kind: "call", id: secret }])).toMatchObject([{ source: { kind: "call", id: secret } }]);
      });

      it("eine unbekannte Art der Quelle steht nicht im Klartext da", () => {
        const kind = "Notiz über Frau Beispiel" as "mail", seen = [NEWCOMER, CONTACTS.management].map((who): Encounter => ({ ...who, title: "x", atMs: START_MS, source: { kind, id: "1" } }));
        accept(review(seen).list[0]!);
        expect(active(NEWCOMER.email)).toHaveLength(1);
        expect(decisions()).not.toContain(kind);
      });

      it("die Quelle steht in keiner Form da, mit der sich Adressen vergleichen lassen", () => {
        const pair = review(MEETING.slice(0, 2)).actions.find((a) => a.colleague)!;
        accept(review(MEETING.slice(0, 3)).list[0]!);
        request({ op: "dismissSuggestion", item: pair });
        const records = [...store.blocks.values()].filter((b) => b.type === "crmDecision").map((b) => Object.values(b.props!)[0] as { key: string; from?: string; about?: unknown; source?: { id: string } });
        const values = records.flatMap((r) => [r.from, r.source?.id.replace("hash:", "")]).filter((x) => x !== undefined);
        expect(records.find((r) => !r.about)).not.toHaveProperty("from");
        // Wer eine Adresse vermutet, kann ihren Prüfwert aus keinem gespeicherten Wert nachrechnen
        for (const from of values) expect(records.map((r) => r.key)).not.toContain(derivedID("crm-decision-v1", JSON.stringify(["person", NEWCOMER.email]), from!));
      });
    });
  });
});
