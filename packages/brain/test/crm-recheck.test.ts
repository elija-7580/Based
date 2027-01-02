// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Strenge Regeln im CRM (#727), je Regel die gemeldeten Fälle und ihre Nachbarn, in beiden Datenformaten:
// Bestätigt wird nur, was dieselbe Quelle heute noch genauso vorschlägt. Ohne Vorschlag gilt der genaue Treffer.
// Weitere Fälle: crm-confirm.test.ts
import { createDatabase, createMeeting, dbops, isTrashed, MemoryPersistence, trashPages, updateMeeting, WorkspaceStore } from "@based/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listRecords, putRecord } from "../src/agents/records.js";
import {
  COMPANIES_BLOCK_ID, createCompany, createContact, createPipeline, customersRequest, deals, evidenceFor, historyOf, link, LINKS_DB_ID, merge, overview, P, PEOPLE_DB_ID, relationsOf, saveDeal,
  timeline, unlink, updateRecord,
  type ContactSuggestion, type CustomersQuery, type Encounter, type ReviewAction, type UnclearMatch,
} from "../src/crm/index.js";
import { newID } from "../src/crm/customers.js";
import { decide, relationOf } from "../src/crm/decisions.js";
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
  /** Deine eigene Personen-Datenbank neben dem CRM. */
  function ownPeople() {
    const own = createDatabase(store, { parent: "w", title: "Meine Leute" });
    const column = dbops.addProperty(store, own.databaseID, "E-Mail", "email")!, phone = dbops.addProperty(store, own.databaseID, "Telefon", "phone")!;
    request({ op: "setPeopleSource", source: { databaseID: own.databaseID, columns: { email: column, phone } } });
    const add = (title: string, email: string) => dbops.addRow(store, own.databaseID, { title, values: { [column]: dbops.pv("email", email) } })!;
    return { ...own, column, add };
  }
  const ownerColumn = (databaseID: string) => {
    const id = dbops.addProperty(store, databaseID, "Owner", "select")!;
    dbops.addOption(store, databaseID, id, "Jo");
    return id;
  };
  /** Zwei Zeilen zwischen denselben Personen, die zweite in Gegenrichtung. */
  function pair(kind: string) {
    const a = person(CONTACTS.purchasing.email).id, b = person(CONTACTS.technology.email).id;
    link(store, { fromID: a, toID: b, type: "crmRelKnows" });
    for (const r of relationsOf(store, a)) unlink(store, r.edgeID);
    const row = (from: string, to: string) => dbops.addRow(store, LINKS_DB_ID, { title: "", values: { [P.from]: dbops.pv("relation", [from]), [P.to]: dbops.pv("relation", [to]), ...(kind ? { [P.kind]: dbops.pv("select", kind) } : {}) } })!;
    return { a, b, first: row(a, b), second: row(b, a) };
  }
  const gone = (t: { first: string; second: string }) => [t.first, t.second].map((id) => isTrashed(store, id));

  describe("Dieselbe Beziehung erscheint einmal (1)", () => {
    it.each([
      ["eine beidseitige Art", "crmRelColleague", 1], ["eine gerichtete Art", "crmRelMentor", 2], ["eine eigene Art", "Betreut", 2], ["eine Zeile ohne Art", "", 2],
    ] as const)("%s in beide Richtungen", (_case, kind, shown) => {
      pair(""); // legt „Relationships“ an, damit es eigene Arten geben kann
      const t = pair(kind === "Betreut" ? dbops.addOption(store, LINKS_DB_ID, P.kind, kind)! : kind);
      expect(relationsOf(store, t.a).filter((r) => [t.first, t.second].includes(r.edgeID))).toHaveLength(shown);
    });

    it("eine umbenannte Auswahl gilt als eigene Art", () => {
      const t = pair("crmRelColleague");
      dbops.updateOption(store, LINKS_DB_ID, P.kind, "crmRelColleague", (o) => { o.name = "Betreut"; });
      expect(relationsOf(store, t.a)).toHaveLength(2);
    });

    it("beim Zusammenführen zweier Personen ziehen Notiz und Beleg an die bleibende Zeile", () => {
      const t = pair("crmRelKnows"), c = person(CONTACTS.management.email).id;
      for (const id of [t.first, t.second]) unlink(store, id);
      const row = (from: string, title: string) => dbops.addRow(store, LINKS_DB_ID, { title, values: { [P.from]: dbops.pv("relation", [from]), [P.to]: dbops.pv("relation", [c]), [P.kind]: dbops.pv("select", "crmRelKnows") } })!;
      const first = row(t.a, "Messe"), second = row(t.b, "Studium"), source = { kind: "mail" as const, id: "mail-studium" };
      decide(store, [relationOf(t.b, c)], [{ ...mail("Studium"), source }], { target: second });
      merge(store, t.a, t.b);
      expect(gone({ first, second })).toEqual([false, true]);
      expect(relationsOf(store, t.a)).toMatchObject([{ edgeID: first, note: "Messe · Studium" }]);
      expect(evidenceFor(store, first, [source])).toHaveLength(1);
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

  describe("Vorschläge suchen Personen auch in der eigenen Datenbank (6)", () => {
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

    it("wer als „Dana <adresse>“ gespeichert ist, wird nicht noch einmal vorgeschlagen", () => {
      dbops.addRow(store, PEOPLE_DB_ID, { title: "Dana", values: { [P.email]: dbops.pv("email", `Dana <${NEWCOMER.email.toUpperCase()}>`) } });
      expect(review(LAST_MAIL).list).toEqual([]);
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

      it("ohne Papierkorb bleibt alles beim Alten", () => {
        const made = createContact(store, { name: "Dana Neu", email: NEWCOMER.email });
        expect(companyOf(made.id)).toBe(overview(store).companies[0]!.id);
        expect(createCompany(store, { domain: COMPANY.domain })).toMatchObject({ existed: true });
      });
    });
  });

  describe("Direkt geschrieben wird an den genauen Treffer, wie auf main (Runde 6, 1)", () => {
    const SHARED = "post@weide-labor.org";
    const crmRow = (name: string, email: string, phone: string) => dbops.addRow(store, PEOPLE_DB_ID, { title: name, values: { [P.email]: dbops.pv("email", email), [P.phone]: dbops.pv("phone", phone) } })!;
    const save = (name: string, phone: string) => new WorkspaceTools(store).callSync("crm_save", { kind: "person", name, email: SHARED, phone } as never).text;

    it("crm_save ändert den privaten Kontakt, nicht die CRM-Zeile mit formatierter Adresse", () => {
      const lea = crmRow("Lea", `Lea <${SHARED}>`, "11111"), own = ownPeople(), secret = own.add("Interner Name", SHARED), before = raw(lea);
      save("Interner Name", "33333");
      expect(raw(lea)).toBe(before);
      expect(raw(secret)).toContain("33333");
    });

    it("crm_save ändert von zwei CRM-Zeilen die mit genau dieser Adresse", () => {
      const lea = crmRow("Lea", `Lea <${SHARED}>`, "11111"), exact = crmRow("Mara", SHARED, "22222"), before = raw(lea);
      save("Mara", "33333");
      expect(raw(lea)).toBe(before);
      expect(raw(exact)).toContain("33333");
    });

    it("ein Vorschlag schreibt nur bei genau einem Treffer über CRM und eigene Datenbank zusammen", () => {
      const corrected = { email: `dana.neumann@${COMPANY.domain}` }, [found] = review(LAST_MAIL).list;
      const row = crmRow("Dana", `Dana <${corrected.email}>`, "11111"), size = overview(store).people.length;
      const own = ownPeople(), twin = own.add("Dana privat", corrected.email), before = [raw(row), raw(twin)];
      expect(accept(found!, corrected)).toEqual(OUTDATED);
      dbops.setValue(store, twin, own.column, null);
      expect(accept(found!, corrected)).toEqual({ id: row, existed: true });
      expect(raw(row)).toBe(before[0]);
      expect(overview(store).people.filter((p) => !p.source)).toHaveLength(size);
    });
  });

  describe("Lösen entfernt genau die angezeigte Zeile (Runde 6, 2 und 3)", () => {
    it.each(["leer", "in einer Textzelle genannt"])("das Doppel bleibt, wird sichtbar und geht erst im zweiten Schritt: %s", (way) => {
      const t = pair("crmRelKnows");
      if (way !== "leer") {
        const column = dbops.addProperty(store, LINKS_DB_ID, "Siehe", "text")!;
        dbops.setValue(store, dbops.addRow(store, LINKS_DB_ID, { title: "Merkzettel" })!, column, dbops.pv("text", `based://page/${t.second.replaceAll("-", "")}`));
      }
      const shown = relationsOf(store, t.a);
      expect(shown).toHaveLength(1);
      expect(unlink(store, shown[0]!.edgeID)).toBe(true);
      expect(gone(t).filter(Boolean)).toHaveLength(1);
      const [next, ...more] = relationsOf(store, t.a);
      expect(more).toEqual([]);
      unlink(store, next!.edgeID);
      expect(gone(t)).toEqual([true, true]);
      expect(relationsOf(store, t.a)).toEqual([]);
    });
  });

  describe("Ist ein Beteiligter unklar, gibt es aus dieser Quelle keinen Deal-Vorschlag (Runde 6, 4)", () => {
    const OTHER = { name: "Nils Weide", email: "nils@weide-labor.org" };
    /** Zwei Beteiligte verschiedener Firmen, je Firma ein offener Deal. */
    function twoFirms() {
      const first = deal(), firm = createCompany(store, { name: "Weide Labor", domain: "weide-labor.org" }).id;
      const second = saveDeal(store, { pipelineID: first.pipeline.id, recordID: firm }, { title: "Proben", stage: "Anfrage", amount: 50 });
      if ("error" in second) throw new Error(second.error);
      const nils = createContact(store, { ...OTHER, companyID: firm }).id;
      const seen = [CONTACTS.purchasing.email, OTHER.email].map((email): Encounter => ({ email, title: "Angebot", atMs: START_MS, source: { kind: "mail", id: "thread-vertrag" } }));
      return { rowID: first.rowID, nils, seen };
    }

    it.each(["privat", "im CRM"])("die zweite Person steht %s noch einmal", (where) => {
      const { rowID, seen } = twoFirms(), before = raw(rowID);
      expect(review(seen)).toMatchObject({ actions: [], unclear: [] });
      if (where === "privat") ownPeople().add("Nils privat", OTHER.email);
      else dbops.addRow(store, PEOPLE_DB_ID, { title: "Nils doppelt", values: { [P.email]: dbops.pv("email", OTHER.email) } });
      for (const order of [seen, [...seen].reverse()]) {
        const now = review(order);
        expect(now.actions).toEqual([]);
        expect(now.unclear).toMatchObject([{ reason: "person", event: { email: OTHER.email } }]);
      }
      // Auch wenn die unklare Zuordnung schon abgelehnt ist
      dismiss(review(seen).unclear[0]!);
      expect(review(seen)).toMatchObject({ actions: [], unclear: [] });
      expect(raw(rowID)).toBe(before);
    });

    it("wird die zweite Person nach der Vorschau unklar, schreibt die Übernahme nichts", () => {
      const { rowID, nils, seen } = twoFirms(), firm = overview(store).people.find((p) => p.id === nils)!.companyID!;
      updateRecord(store, nils, { companyID: person(CONTACTS.purchasing.email).companyID! });
      updateRecord(store, nils, { email: `nils@${COMPANY.domain}` });
      const same = seen.map((e) => (e.email === OTHER.email ? { ...e, email: `nils@${COMPANY.domain}` } : e));
      const shown = review(same).actions.find((x) => x.deal)!, before = raw(rowID);
      expect(shown.deal).toMatchObject({ rowID });
      updateRecord(store, nils, { companyID: firm });
      ownPeople().add("Nils privat", `nils@${COMPANY.domain}`);
      expect(apply(shown)).toEqual(OUTDATED);
      expect(raw(rowID)).toBe(before);
    });
  });

  describe("Ein früheres Ergebnis gehört zu genau diesem Vorschlag (Runde 6, 5)", () => {
    const LEON = { name: "Leon Weide", email: "leon@weide-labor.org" }, NATALIA = { name: "Natalia Weide", email: "natalia@weide-labor.org" };
    const seen = thread(LEON, NATALIA);
    const offers = () => [LEON, NATALIA].map(({ email }) => review(seen).list.find((x) => x.email === email)!);

    it("die Korrektur auf Leons frühere Adresse meint die Person, die sie heute trägt", () => {
      const [leon, natalia] = offers(), made = accept(leon!) as { id: string };
      updateRecord(store, made.id, { email: "leon.neu@weide-labor.org" });
      const id = createContact(store, { name: NATALIA.name, email: LEON.email }).id;
      expect(accept(natalia!, { email: LEON.email })).toEqual({ id, existed: true });
      // Leons Vorschlag meint weiterhin Leon, Natalias ihre Zeile, gleich welche Adresse dabei steht
      expect(accept(leon!)).toEqual({ id: made.id, existed: true });
      expect(accept(natalia!)).toEqual({ id, existed: true });
    });

    it("niemand trägt die frühere Adresse mehr: Natalia wird neu angelegt", () => {
      const [leon, natalia] = offers(), made = accept(leon!) as { id: string };
      updateRecord(store, made.id, { email: "leon.neu@weide-labor.org" });
      const other = accept(natalia!, { email: LEON.email });
      expect(other).toMatchObject({ existed: false });
      expect(other.id).not.toBe(made.id);
      expect(accept(leon!)).toEqual({ id: made.id, existed: true });
    });

    it("Natalias Ablehnung gilt trotz Leons früherer Annahme", () => {
      const [leon, natalia] = offers();
      accept(leon!);
      expect(dismiss(natalia!)).toEqual({ dismissed: 1 });
      expect(accept(natalia!, { email: LEON.email })).toEqual(OUTDATED);
    });

    it("liegen zu demselben Vorschlag Annahme und Ablehnung vor, gewinnt die Ablehnung", () => {
      const [leon] = offers();
      accept(leon!);
      // So kommt die Ablehnung von einem anderen Gerät an: derselbe Prüfwert in einem eigenen Record
      const [yes] = listRecords<{ key: string }>(store, "crmDecision");
      store.transact("t", (tx) => putRecord(store, tx, "crmDecision", newID(), "", { v: 1, state: "dismissed", key: yes!.data.key }));
      expect(accept(leon!)).toEqual(OUTDATED);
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
    // Die vorgeschlagene Adresse ist entschieden, die berichtigte gehört jetzt dieser Person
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
