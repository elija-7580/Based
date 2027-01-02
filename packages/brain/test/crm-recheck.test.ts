// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Strenge Regeln im CRM (#727), je Regel die gemeldeten Fälle und ihre Nachbarn, in beiden Datenformaten:
// Gelöscht wird nur, was nachweislich leer ist. Bestätigt wird nur, was dieselbe Quelle heute noch genauso vorschlägt.
// Personen und Firmen sucht überall dieselbe Suche. Weitere Fälle: crm-confirm.test.ts
import { createDatabase, createMeeting, dbops, isTrashed, MemoryPersistence, plainText, trashPages, updateMeeting, WorkspaceStore } from "@based/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMPANIES_BLOCK_ID, COMPANIES_DB_ID, createCompany, createContact, createPipeline, customersRequest, deals, evidenceFor, historyOf, link, LINKS_DB_ID, merge, noteInteraction, overview, P, PEOPLE_DB_ID, relationsOf, saveDeal,
  timeline, unlink, updateRecord,
  type ContactSuggestion, type CustomersQuery, type Encounter, type ReviewAction, type UnclearMatch,
} from "../src/crm/index.js";
import { WorkspaceTools } from "../src/index.js";
import { COMPANY, CONTACTS, LAST_MAIL, NEWCOMER, seedCompany, START_MS } from "./crm-company.js";

const DAY = 86_400_000;
const OUTDATED = { error: "outdated" };
type Review = { list: ContactSuggestion[]; actions: ReviewAction[]; unclear: UnclearMatch[] };

describe.each([["bisheriges Format", false], ["Spalten als eigene Records", true]])("%s", (_name, propertyRecords) => {
  let store: WorkspaceStore;
  const request = <T>(q: CustomersQuery) => customersRequest(store, q) as T;
  const review = (seen: readonly Encounter[], callID?: string) => request<Review>({ op: "reviewSuggestions", seen: [...seen], ...(callID ? { callID } : {}) });
  const apply = (item: ReviewAction) => request<Record<string, unknown>>({ op: "applySuggestion", item });
  const dismiss = (item: ContactSuggestion | ReviewAction | UnclearMatch) => request<Record<string, unknown>>({ op: "dismissSuggestion", item });
  const accept = (found: ContactSuggestion, more: object = {}) =>
    request<Record<string, unknown>>({ op: "acceptSuggestion", name: found.name, email: found.email, linkCompany: true, rhythm: "", sources: found.sources!, ...more });
  const person = (email: string) => overview(store).people.find((p) => p.email === email)!;
  const decisions = () => [...store.blocks.values()].filter((b) => b.type === "crmDecision");
  const raw = (id: string) => JSON.stringify(store.blocks.get(id));
  const mail = (title: string, day = 0, id = `mail-${title}`): Encounter => ({ email: CONTACTS.purchasing.email, title, atMs: START_MS + day * DAY, source: { kind: "mail", id } });
  const thread = (...who: { name: string; email: string }[]) => who.map(({ name, email }): Encounter => ({ name, email, title: "Austausch", atMs: START_MS, source: { kind: "mail", id: "thread-austausch" } }));
  const call = (...attendees: string[]) => createMeeting(store, { parent: "w", title: "Rückfrage", info: { status: "ready", attendees } });
  const people = () => store.blocks.size;

  beforeEach(() => {
    store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence(), propertyRecords });
    seedCompany((q) => customersRequest(store, q));
  });

  function deal() {
    const pipeline = createPipeline(store, "Deals", "company", ["Anfrage", "Angebot", "Verhandlung"]);
    const made = saveDeal(store, { pipelineID: pipeline.id, recordID: overview(store).companies[0]!.id }, { title: "Messgeräte", stage: "Anfrage", amount: 100 });
    if ("error" in made) throw new Error(made.error);
    dbops.setValue(store, made.rowID, dbops.addProperty(store, pipeline.id, "Currency", "text")!, dbops.pv("text", "EUR"));
    return { pipeline, rowID: made.rowID, value: (id: string) => store.blocks.get(made.rowID)!.values?.[id] };
  }
  const ownerColumn = (databaseID: string) => {
    const id = dbops.addProperty(store, databaseID, "Owner", "select")!;
    dbops.addOption(store, databaseID, id, "Jo");
    return id;
  };
  /** Zwei Zeilen zwischen denselben Personen, die zweite in Gegenrichtung. */
  function pair(kind: string, second: { title?: string } = {}) {
    const a = person(CONTACTS.purchasing.email).id, b = person(CONTACTS.technology.email).id;
    link(store, { fromID: a, toID: b, type: "crmRelKnows" });
    for (const r of relationsOf(store, a)) unlink(store, r.edgeID);
    const row = (from: string, to: string, title = "") => dbops.addRow(store, LINKS_DB_ID, { title, values: { [P.from]: dbops.pv("relation", [from]), [P.to]: dbops.pv("relation", [to]), ...(kind ? { [P.kind]: dbops.pv("select", kind) } : {}) } })!;
    return { a, b, first: row(a, b), second: row(b, a, second.title) };
  }
  const gone = (t: { first: string; second: string }) => [t.first, t.second].map((id) => isTrashed(store, id));
  const ownKind = (name: string) => dbops.addOption(store, LINKS_DB_ID, P.kind, name)!;
  const pageRun = (id: string) => ({ t: "", m: {}, mention: { page: { _0: id } } });
  const setRuns = (id: string, runs: unknown[]) => store.transact("t", (tx) => tx.update(id, (b) => { b.text = runs as never; }));

  describe("Lösen und Zusammenführen entfernen nur, was nachweislich leer ist (1)", () => {
    it("ein echtes Doppel einer bekannten beidseitigen Art geht weiterhin mit", () => {
      const t = pair("crmRelColleague");
      expect(unlink(store, t.first)).toBe(true);
      expect(gone(t)).toEqual([true, true]);
    });

    it("eine eigene Art „Betreut“ in beide Richtungen sind zwei Beziehungen", () => {
      pair("crmRelColleague");
      const t = pair(ownKind("Betreut"));
      expect(relationsOf(store, t.a).map((r) => r.edgeID)).toEqual(expect.arrayContaining([t.first, t.second]));
      unlink(store, t.first);
      expect(gone(t)).toEqual([true, false]);
    });

    it("dieselbe eigene Art zweimal in dieselbe Richtung ist auch kein Doppel", () => {
      pair("crmRelColleague");
      const t = pair(ownKind("Betreut"));
      store.transact("t", (tx) => tx.update(t.second, (b) => { b.values = { ...b.values, ...store.blocks.get(t.first)!.values }; }));
      unlink(store, t.first);
      expect(gone(t)).toEqual([true, false]);
    });

    it.each([["eine bekannte gerichtete Art", "crmRelMentor"], ["eine Zeile ohne Art", ""]])("%s in Gegenrichtung bleibt", (_case, kind) => {
      const t = pair(kind);
      unlink(store, t.first);
      expect(gone(t)).toEqual([true, false]);
    });

    it("eine umbenannte bekannte Auswahl gilt als eigene Art", () => {
      const t = pair("crmRelColleague");
      dbops.updateOption(store, LINKS_DB_ID, P.kind, "crmRelColleague", (o) => { o.name = "Betreut"; });
      unlink(store, t.first);
      expect(gone(t)).toEqual([true, false]);
    });

    it("ein Titel, der nur eine Seitenerwähnung trägt, ist nicht leer", () => {
      const t = pair("crmRelColleague");
      setRuns(t.second, [pageRun(t.a)]);
      unlink(store, t.first);
      expect(gone(t)).toEqual([true, false]);
    });

    it("eine weitere Textspalte, die nur eine Erwähnung trägt, ist nicht leer", () => {
      const t = pair("crmRelColleague"), extra = dbops.addProperty(store, LINKS_DB_ID, "Notiz", "text")!;
      store.transact("t", (tx) => tx.update(t.second, (b) => { b.values = { ...b.values, [extra]: { text: { _0: [pageRun(t.a)] } } as never }; }));
      unlink(store, t.first);
      expect(gone(t)).toEqual([true, false]);
    });

    it.each([["ein Symbol", { props: { icon: "🤝" } }], ["ein unbekanntes Feld", { later: { note: "x" } }]])("%s an der Zeile bleibt", (_case, more) => {
      const t = pair("crmRelColleague");
      store.transact("t", (tx) => tx.update(t.second, (b) => { Object.assign(b, more); }));
      unlink(store, t.first);
      expect(gone(t)).toEqual([true, false]);
    });

    describe("beim Zusammenführen zweier Personen", () => {
      /** Zwei Personen mit je einer Beziehung zur selben dritten. */
      function shared(kind: () => string) {
        const t = pair("crmRelColleague"), c = person(CONTACTS.management.email).id, id = kind();
        for (const r of [t.first, t.second]) unlink(store, r);
        const row = (from: string) => dbops.addRow(store, LINKS_DB_ID, { title: "", values: { [P.from]: dbops.pv("relation", [from]), [P.to]: dbops.pv("relation", [c]), [P.kind]: dbops.pv("select", id) } })!;
        return { keep: t.a, drop: t.b, first: row(t.a), second: row(t.b) };
      }
      const nowOf = (id: string) => JSON.stringify(store.blocks.get(id)!.values?.[P.from]);

      it("ein leeres Doppel wird zusammengefasst", () => {
        const t = shared(() => "crmRelColleague");
        expect(merge(store, t.keep, t.drop)).toBeTruthy();
        expect(gone(t)).toEqual([false, true]);
      });

      it("dieselbe eigene Art bleibt zweimal stehen und hängt an der behaltenen Person", () => {
        const t = shared(() => ownKind("Betreut"));
        merge(store, t.keep, t.drop);
        expect(gone(t)).toEqual([false, false]);
        expect(nowOf(t.second)).toContain(t.keep);
      });

      it.each([
        ["ein Titel nur mit Erwähnung", (id: string, other: string) => setRuns(id, [pageRun(other)])],
        ["ein unbekanntes Feld", (id: string) => store.transact("t", (tx) => tx.update(id, (b) => { Object.assign(b, { later: 1 }); }))],
        ["ein Wert in einer weiteren Spalte", (id: string) => dbops.setValue(store, id, dbops.addProperty(store, LINKS_DB_ID, "Extra", "text")!, dbops.pv("text", "x"))],
      ] as const)("%s geht dabei nicht verloren", (_case, change) => {
        const t = shared(() => "crmRelColleague");
        change(t.second, t.keep);
        merge(store, t.keep, t.drop);
        expect(gone(t)).toEqual([false, false]);
        expect(nowOf(t.second)).toContain(t.keep);
      });

      it("trägt die behaltene Zeile nur eine Erwähnung, bleibt die Notiz der anderen in ihrer eigenen Zeile", () => {
        const t = shared(() => "crmRelColleague");
        const other = person(CONTACTS.management.email).id;
        setRuns(t.first, [pageRun(other)]);
        dbops.setRowTitle(store, t.second, "Von der Messe");
        merge(store, t.keep, t.drop);
        expect(gone(t)).toEqual([false, false]);
        expect(JSON.stringify(store.blocks.get(t.first)!.text)).toContain(other);
        expect(plainText(store.blocks.get(t.second)!.text)).toBe("Von der Messe");
      });

      it.each(["crmRelColleague", "crmRelReports"])("eine Beziehung zwischen den beiden geht nur, wenn sie leer ist: %s", (kind) => {
        const t = pair(kind, { title: "Seit 2019" });
        merge(store, t.a, t.b);
        expect(gone(t)).toEqual([true, false]);
      });
    });

    it("eine Notiz ersetzt beim erneuten Verbinden keine Erwähnung im Titel", () => {
      const t = pair("crmRelColleague");
      unlink(store, t.second);
      const first = dbops.addRow(store, LINKS_DB_ID, { title: "", values: { [P.from]: dbops.pv("relation", [t.a]), [P.to]: dbops.pv("relation", [t.b]), [P.kind]: dbops.pv("select", "crmRelKnows") } })!;
      setRuns(first, [pageRun(t.a)]);
      const before = raw(first);
      expect(link(store, { fromID: t.a, toID: t.b, type: "crmRelKnows", note: "Messe" })).toEqual({ edgeID: first, existed: true });
      expect(raw(first)).toBe(before);
    });
  });

  describe("Ein Kontakt wird gegen seine Quelle geprüft (2)", () => {
    const fromCall = (id: string) => review([], id).list.find((x) => x.email === NEWCOMER.email)!;
    const attendees = (id: string, list: string[]) => updateMeeting(store, id, (m) => { m.attendees = list; });

    it.each(["übernehmen", "ablehnen"])("die Adresse steht nicht mehr unter den Teilnehmenden: %s", (way) => {
      const id = call(CONTACTS.technology.email, NEWCOMER.email), found = fromCall(id);
      attendees(id, [CONTACTS.technology.email]);
      const before = people();
      expect(way === "ablehnen" ? dismiss(found) : accept(found)).toEqual(OUTDATED);
      expect(people()).toBe(before);
    });

    it.each(["übernehmen", "ablehnen"])("die Person wurde inzwischen von Hand angelegt: %s", (way) => {
      const id = call(NEWCOMER.email), found = fromCall(id);
      createContact(store, { name: "Dana von Hand", email: NEWCOMER.email });
      expect(way === "ablehnen" ? dismiss(found) : accept(found)).toEqual(OUTDATED);
      expect(decisions()).toEqual([]);
    });

    it("dasselbe bei einer Mail, deren Beteiligte nur die Anfrage kennt", () => {
      const found = review(LAST_MAIL).list[0]!;
      createContact(store, { name: "Dana von Hand", email: NEWCOMER.email });
      expect(accept(found)).toEqual(OUTDATED);
      expect(dismiss(found)).toEqual(OUTDATED);
      expect(decisions()).toEqual([]);
    });

    it("das Gespräch liegt im Papierkorb oder hat einen anderen Zeitpunkt", () => {
      const id = call(NEWCOMER.email), found = fromCall(id);
      expect(accept({ ...found, sources: found.sources!.map((s) => ({ ...s, atMs: s.atMs + 1 })) })).toEqual(OUTDATED);
      trashPages(store, [id]);
      expect(accept(found)).toEqual(OUTDATED);
      expect(dismiss(found)).toEqual(OUTDATED);
      expect(decisions()).toEqual([]);
    });

    it("unverändert geht beides weiterhin, auch mit berichtigter Adresse", () => {
      const first = call(NEWCOMER.email), second = call("neu.zwei@nordhafen-optik.org");
      expect(accept(fromCall(first), { email: "dana.neu2@nordhafen-optik.org" })).toMatchObject({ existed: false });
      expect(dismiss(review([], second).list[0]!)).toEqual({ dismissed: 1 });
    });

    it("die Firma der Adresse heißt inzwischen anders als angezeigt", () => {
      const found = review(LAST_MAIL).list[0]!;
      expect(found.companyName).toBe(COMPANY.name);
      updateRecord(store, overview(store).companies[0]!.id, { name: "Südhafen Optik" } as never);
      expect(accept(found, { companyName: found.companyName })).toEqual(OUTDATED);
      expect(accept(found, { companyName: "Südhafen Optik" })).toMatchObject({ existed: false });
    });
  });

  describe("Geschrieben werden nur neu berechnete Kennungen (3)", () => {
    const pairMail = () => review(thread(CONTACTS.purchasing, CONTACTS.technology)).actions.find((a) => a.colleague)!;
    const third = () => ({ id: person(CONTACTS.management.email).id, name: CONTACTS.management.name });
    const edges = () => overview(store).people.flatMap((p) => relationsOf(store, p.id));

    it.each([["colleague", "übernehmen"], ["colleague", "ablehnen"], ["person", "übernehmen"], ["person", "ablehnen"]] as const)("%s gegen eine dritte Person getauscht: %s", (side, way) => {
      const shown = pairMail(), forged = { ...shown, [side]: { ...shown[side], id: third().id } } as ReviewAction;
      expect(way === "ablehnen" ? dismiss(forged) : apply(forged)).toEqual(OUTDATED);
      expect(edges()).toEqual([]);
      expect(decisions()).toEqual([]);
    });

    it("unverändert verbindet die Übernahme genau die beiden", () => {
      const shown = pairMail();
      expect(apply(shown)).toMatchObject({ existed: false });
      expect(relationsOf(store, shown.person.id).map((r) => r.personID)).toEqual([shown.colleague!.id]);
    });

    it("die Person am Deal oder das Feld getauscht", () => {
      const d = deal(), [shown] = review([mail("Angebot")]).actions, before = raw(d.rowID);
      expect(apply({ ...shown!, person: third() })).toHaveProperty("error");
      expect(apply({ ...shown!, deal: { ...shown!.deal!, field: "amount" } })).toHaveProperty("error");
      expect(dismiss({ ...shown!, person: third() })).toEqual(OUTDATED);
      expect(raw(d.rowID)).toBe(before);
      expect(decisions()).toEqual([]);
    });
  });

  describe("Eine Zelle mit unbekannten Angaben wird nicht überschrieben (4)", () => {
    const extend = (rowID: string, id: string, value: unknown) => store.transact("t", (tx) => tx.update(rowID, (b) => { b.values = { ...b.values, [id]: value as never }; }));

    it.each(["vor der Vorschau", "nach der Vorschau"])("ein zusätzliches Feld in „number“, dazugekommen %s", (when) => {
      const d = deal(), seen = [mail("Deal amount: EUR 50")], [shown] = review(seen).actions;
      extend(d.rowID, P.revenue, { number: { _0: 100, unit: "geheim" } });
      const before = raw(d.rowID);
      if (when === "vor der Vorschau") expect(review(seen).actions).toEqual([]);
      expect(apply(shown!)).toHaveProperty("error");
      expect(dismiss(shown!)).toEqual(OUTDATED);
      expect(raw(d.rowID)).toBe(before);
      expect(JSON.stringify(decisions())).not.toContain("geheim");
    });

    it("ein zusätzliches Feld in „select“", () => {
      const d = deal(), [shown] = review([mail("Angebot")]).actions, now = d.value(P.stage) as { select: { _0: string } };
      extend(d.rowID, P.stage, { select: { ...now.select, by: "x" } });
      const before = raw(d.rowID);
      expect(apply(shown!)).toHaveProperty("error");
      expect(raw(d.rowID)).toBe(before);
    });

    it("andere Spalten und unbekannte Felder der Zeile bleiben bei der Übernahme, wie sie sind", () => {
      const d = deal(), other = dbops.addProperty(store, d.pipeline.id, "Später", "text")!;
      extend(d.rowID, other, { text: { _0: "x", unit: "y" } });
      store.transact("t", (tx) => tx.update(d.rowID, (b) => { Object.assign(b, { later: { a: 1 } }); }));
      expect(apply(review([mail("Deal amount: EUR 50")]).actions[0]!)).toMatchObject({ existed: false });
      expect(d.value(other)).toEqual({ text: { _0: "x", unit: "y" } });
      expect(store.blocks.get(d.rowID)).toHaveProperty("later", { a: 1 });
      expect(d.value(P.revenue)).toEqual(dbops.pv("number", 50));
    });
  });

  describe("Eine Regel, welche Entscheidung noch gilt (5)", () => {
    const seen = [mail("Deal owner: Jo")];

    it("die Spalte gelöscht und gleichnamig neu angelegt: erneut bestätigt, mit Beleg", () => {
      const d = deal(), first = ownerColumn(d.pipeline.id);
      expect(apply(review(seen).actions[0]!)).toMatchObject({ existed: false });
      expect(evidenceFor(store, d.rowID, [seen[0]!.source!])).toHaveLength(1);
      dbops.deleteProperty(store, d.pipeline.id, first);
      const second = ownerColumn(d.pipeline.id), shown = review(seen).actions[0]!;
      expect(apply(shown)).toMatchObject({ existed: false });
      expect(d.value(second)).toBeDefined();
      expect(evidenceFor(store, d.rowID, [seen[0]!.source!])).toMatchObject([{ field: "owner", after: "Jo" }]);
      expect(apply(shown)).toMatchObject({ id: d.rowID, existed: true });
      expect(review(seen).actions).toEqual([]);
    });

    it("dasselbe, wenn vorher schon jemand eingetragen war", () => {
      const d = deal(), first = ownerColumn(d.pipeline.id), kim = dbops.addOption(store, d.pipeline.id, first, "Kim")!;
      dbops.setValue(store, d.rowID, first, dbops.pv("select", kim));
      apply(review(seen).actions[0]!);
      dbops.deleteProperty(store, d.pipeline.id, first);
      ownerColumn(d.pipeline.id);
      const shown = review(seen).actions[0]!;
      expect(apply(shown)).toMatchObject({ existed: false });
      expect(evidenceFor(store, d.rowID, [seen[0]!.source!])).toHaveLength(1);
      expect(apply(shown)).toMatchObject({ existed: true });
    });

    it("von Hand zurückgestellt und erneut bestätigt: wieder mit Beleg", () => {
      const d = deal(), before = d.value(P.stage)!, stage = [mail("Angebot")];
      apply(review(stage).actions[0]!);
      dbops.setValue(store, d.rowID, P.stage, before);
      expect(evidenceFor(store, d.rowID, [stage[0]!.source!])).toEqual([]);
      const shown = review(stage).actions[0]!;
      expect(apply(shown)).toMatchObject({ existed: false });
      expect(evidenceFor(store, d.rowID, [stage[0]!.source!])).toHaveLength(1);
      expect(apply(shown)).toMatchObject({ existed: true });
    });
  });

  describe("Eine Suche für Personen und eine für Firmen (6)", () => {
    function ownPeople() {
      const own = createDatabase(store, { parent: "w", title: "Meine Leute" }), column = dbops.addProperty(store, own.databaseID, "email", "E-Mail")!;
      request({ op: "setPeopleSource", source: { databaseID: own.databaseID, columns: { email: column } } });
      const add = (title: string, email: string) => dbops.addRow(store, own.databaseID, { title, values: { [column]: dbops.pv("email", email) } })!;
      return { ...own, add };
    }
    const trashCompanies = () => trashPages(store, [COMPANIES_BLOCK_ID]);
    const companyOf = (id: string) => overview(store).people.find((p) => p.id === id)?.companyID;

    it("derselbe Kontakt privat und im CRM ist unklar, und nichts wird geschrieben", () => {
      const d = deal(), seen = [mail("Angebot")], [shown] = review(seen).actions, own = ownPeople();
      own.add("Ada privat", CONTACTS.purchasing.email);
      const now = review(seen), before = raw(d.rowID);
      expect(now.actions).toEqual([]);
      expect(now.unclear).toMatchObject([{ reason: "person" }]);
      expect(now.unclear[0]!.candidates).toHaveLength(2);
      expect(apply(shown!)).toEqual(OUTDATED);
      expect(raw(d.rowID)).toBe(before);
    });

    it("der private Treffer steht in keiner gespeicherten Entscheidung", () => {
      deal();
      const own = ownPeople(), row = own.add("Ada privat", CONTACTS.purchasing.email);
      expect(dismiss(review([mail("Angebot")]).unclear[0]!)).toEqual({ dismissed: 1 });
      expect(decisions()).toHaveLength(1);
      expect(JSON.stringify(decisions())).not.toContain(row);
      expect(JSON.stringify(decisions())).not.toContain("Ada privat");
      expect(JSON.stringify(decisions())).not.toContain(own.databaseID);
    });

    it("eine gelöschte eigene Datenbank macht niemanden unklar", () => {
      deal();
      const own = ownPeople();
      own.add("Ada privat", CONTACTS.purchasing.email);
      trashPages(store, [own.blockID]);
      const now = review([mail("Angebot")]);
      expect(now.unclear).toEqual([]);
      expect(now.actions).toHaveLength(1);
    });

    describe("gespeichert als „Dana <adresse>“", () => {
      const rawContact = () => dbops.addRow(store, PEOPLE_DB_ID, { title: "Dana", values: { [P.email]: dbops.pv("email", `Dana <${NEWCOMER.email.toUpperCase()}>`) } })!;

      it("legt keinen zweiten Kontakt an und schlägt niemanden vor", () => {
        const id = rawContact();
        expect(review(LAST_MAIL).list).toEqual([]);
        expect(createContact(store, { name: "Dana Neu", email: NEWCOMER.email })).toEqual({ id, existed: true });
      });

      it("eine eingehende Mail vermerkt sich an diesem Kontakt", () => {
        const id = rawContact();
        expect(noteInteraction(store, { email: NEWCOMER.email, atMs: START_MS, sent: false })).toMatchObject({ contactID: id });
      });

      it("der Import erkennt ihn", () => {
        rawContact();
        const before = overview(store).people.length;
        request({ op: "importContacts", rows: [{ name: "Dana Neu", email: NEWCOMER.email }] });
        expect(overview(store).people).toHaveLength(before);
      });
    });

    describe("„Companies“ liegt im Papierkorb", () => {
      it("die Übernahme hängt niemanden an eine gelöschte Firma", () => {
        const found = review(LAST_MAIL).list[0]!;
        trashCompanies();
        const now = review(LAST_MAIL).list[0]!;
        expect(now.companyName).not.toBe(found.companyName);
        const made = accept(now) as { id: string };
        expect(companyOf(made.id)).toBeUndefined();
      });

      it("Kontakt anlegen, ändern und eingehende Mail ebenso", () => {
        trashCompanies();
        const size = [...store.blocks.values()].filter((b) => b.parent === "d:" + COMPANIES_DB_ID).length;
        const made = createContact(store, { name: "Dana Neu", email: NEWCOMER.email });
        expect(companyOf(made.id)).toBeUndefined();
        updateRecord(store, made.id, { email: "dana.zwei@nordhafen-optik.org" });
        expect(companyOf(made.id)).toBeUndefined();
        for (const sent of [true, false]) expect(noteInteraction(store, { email: `post.${sent}@nordhafen-optik.org`, atMs: START_MS, sent }).companyID).toBeUndefined();
        request({ op: "importContacts", rows: [{ name: "Eva Import", email: "eva@nordhafen-optik.org" }, { name: "Jan Import", email: "jan@neue-firma.example" }] });
        for (const email of ["eva@nordhafen-optik.org", "jan@neue-firma.example"]) expect(person(email).companyID).toBeUndefined();
        expect([...store.blocks.values()].filter((b) => b.parent === "d:" + COMPANIES_DB_ID)).toHaveLength(size);
      });

      it("ohne Papierkorb bleibt alles beim Alten", () => {
        const made = createContact(store, { name: "Dana Neu", email: NEWCOMER.email });
        expect(companyOf(made.id)).toBe(overview(store).companies[0]!.id);
        expect(createCompany(store, { domain: COMPANY.domain })).toMatchObject({ existed: true });
      });
    });
  });

  it("der Verlauf einer Firma liest die Entscheidungen nur einmal (7)", () => {
    const company = overview(store).companies[0]!.id, ada = person(CONTACTS.purchasing.email).id;
    const d = deal();
    apply(review([mail("Angebot")]).actions[0]!);
    new WorkspaceTools(store).callSync("crm_note", { id: ada, text: "Messestand besucht", date: "2026-12-07" } as never);
    const scans = vi.spyOn(store, "rootIDs");
    const shown = timeline(store, company);
    expect(scans.mock.calls.filter(([type]) => type === "crmDecision").length).toBeLessThanOrEqual(1);
    scans.mockRestore();
    expect(JSON.stringify(shown)).toContain("Messestand besucht");
    expect(deals(store, START_MS).find((x) => x.rowID === d.rowID)!.stage).toBe("Angebot");
  });

  it("eine berichtigte Adresse ergibt einen Beleg je Quelle (8)", () => {
    const made = accept(review(LAST_MAIL).list[0]!, { email: "dana.richtig@nordhafen-optik.org" }) as { id: string };
    expect(evidenceFor(store, made.id, LAST_MAIL.map((e) => e.source!))).toHaveLength(1);
    // Beide Adressen sind trotzdem entschieden
    expect(review(LAST_MAIL).list).toEqual([]);
    expect(review(LAST_MAIL.map((e) => (e.email === NEWCOMER.email ? { ...e, email: "dana.richtig@nordhafen-optik.org" } : e))).list).toEqual([]);
  });

  describe("Eine Erwähnung ist dieselbe Quelle wie der Link (9)", () => {
    const note = (id: string, text: string, source?: string) => new WorkspaceTools(store).callSync("crm_note", { id, text, date: "2026-12-07", ...(source ? { source } : {}) } as never) as { isError?: boolean };
    const PAGE = "0a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d";

    it.each([["dieselbe Schreibweise", PAGE], ["große Buchstaben", PAGE.toUpperCase()], ["ohne Striche", PAGE.replaceAll("-", "")]])("derselbe Eintrag wird nicht zweimal geschrieben: %s", (_case, again) => {
      const ada = person(CONTACTS.purchasing.email).id;
      note(ada, "Hat zugesagt", `based://page/${PAGE}`);
      note(ada, "Hat zugesagt", `based://page/${again}`);
      expect(historyOf(store, ada).map((e) => e.text)).toHaveLength(1);
    });

    it("eine andere Seite bleibt ein eigener Eintrag, dieselbe am selben Tag nicht", () => {
      const ada = person(CONTACTS.purchasing.email).id;
      note(ada, "Hat zugesagt", `based://page/${PAGE}`);
      note(ada, "Hat zugesagt", `based://page/${PAGE.replace("0a", "1a")}`);
      note(ada, "Hat abgesagt", `based://page/${PAGE}`);
      expect(historyOf(store, ada)).toHaveLength(2);
    });

    it("zwei Blöcke derselben Seite sind zwei Quellen und stehen beide da", () => {
      const ada = person(CONTACTS.purchasing.email).id, block = PAGE.replace("0a", "2a");
      for (const text of ["Hat zugesagt", "Fragt nach dem Termin"]) for (const _again of [1, 2]) note(ada, text, `based://page/${PAGE}${text === "Hat zugesagt" ? "" : `#${block}`}`);
      expect(historyOf(store, ada).map((e) => e.text).sort()).toEqual(["Fragt nach dem Termin", "Hat zugesagt"]);
    });

    it.each([["ein Link", "[Angebot](https://example.org/a)"], ["eine Erwähnung", `[Angebot](based://page/${PAGE})`]])("%s im Satz ist keine Quelle", (_case, inside) => {
      const ada = person(CONTACTS.purchasing.email).id;
      for (const text of [`${inside} geprüft`, `${inside} abgelehnt`]) expect(note(ada, text).isError).toBeFalsy();
      expect(historyOf(store, ada)).toHaveLength(2);
    });
  });
});
