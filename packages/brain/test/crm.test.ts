// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kontakte und Vertrieb: Beziehungen (ein Record je Beziehung), Verlauf, In Kontakt bleiben, Zusammenführen, Prognose
// und die Werkzeuge für Agenten – auf einem Store im Speicher.
import { MemoryPersistence, WORKSPACE_TASKS_DATABASE_ID, WorkspaceStore, createPage, dbops, isTrashed, makeBlock, plainText, setRelation } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  LINKS_DB_ID, P, PEOPLE_DB_ID, addEntry, createCompany, createContact, createPipeline, customersRequest, deals, importCompanies, importContacts, duplicatesOf, ensureSpace, link, merge, overview, privateNote, setPrivateNote,
  network, reconnects, recordDetail, relationsOf, salesSummary, saveDeal, stageProbability, suggestContacts, timeline, touch, unlink, updateRecord, type SalesOverview,
} from "../src/crm/index.js";
import { createTask } from "../src/agents/taskCreate.js";
import { addEntries, archiveRecords, historyOf, linkedItems, mergeRecords, removeRecords } from "../src/crm/index.js";
import { returnsForeign } from "../src/agents/foreignReads.js";
import * as domain from "../src/domain/index.js";
import { WorkspaceTools } from "../src/tools.js";

const fresh = (node = "t") => new WorkspaceStore({ node, persistence: new MemoryPersistence() });
const DAY = 86_400_000;

function people(store: WorkspaceStore) {
  const jane = createContact(store, { name: "Jane Doe", email: "jane@acme.com" }).id;
  const omar = createContact(store, { name: "Omar Haddad", email: "omar@acme.com" }).id;
  const mei = createContact(store, { name: "Mei Chen", email: "mei@globex.com" }).id;
  return { jane, omar, mei };
}

describe("Beziehungen", () => {
  it("ein Record je Beziehung; die andere Person liest ihn andersherum", () => {
    const store = fresh();
    const { jane, omar, mei } = people(store);
    expect(store.databases.has(LINKS_DB_ID), "Lesen und Personen anlegen legt die Datenbank nicht an").toBe(false);
    expect(relationsOf(store, jane)).toEqual([]);
    const r = link(store, { fromID: jane, toID: omar, type: "reports to", note: "Since 2025" });
    expect(r).toMatchObject({ existed: false });
    link(store, { fromID: jane, toID: mei, type: "Introduced" });
    expect(store.children("d:" + LINKS_DB_ID).length).toBe(2);
    expect(relationsOf(store, jane).map((x) => `${x.label} ${x.name}`)).toEqual(["Introduced Mei Chen", "Reports to Omar Haddad"]);
    expect(relationsOf(store, omar)).toMatchObject([{ label: "Manages", name: "Jane Doe", companyName: "Acme", note: "Since 2025" }]);
    expect(relationsOf(store, mei)).toMatchObject([{ label: "Introduced by", name: "Jane Doe" }]);
  });

  it("dieselbe Beziehung gibt es nur einmal – auch aus der Gegenrichtung genannt", () => {
    const store = fresh();
    const { jane, omar } = people(store);
    const a = link(store, { fromID: jane, toID: omar, type: "Reports to" });
    expect(link(store, { fromID: omar, toID: jane, type: "manages" })).toEqual({ edgeID: (a as { edgeID: string }).edgeID, existed: true });
    link(store, { fromID: jane, toID: omar });
    expect(link(store, { fromID: omar, toID: jane, type: "knows" })).toMatchObject({ existed: true });
    expect(store.children("d:" + LINKS_DB_ID).length).toBe(2);
    expect(link(store, { fromID: jane, toID: jane })).toEqual({ error: "same" });
    expect(link(store, { fromID: jane, toID: omar, type: "nemesis" })).toEqual({ error: "type" });
    expect(link(store, { fromID: jane, toID: "nope" })).toEqual({ error: "missing" });
    expect(unlink(store, (a as { edgeID: string }).edgeID)).toBe(true);
    expect(relationsOf(store, omar).map((x) => x.label)).toEqual(["Knows"]);
  });

  it("zwei Geräte legen „Relationships“ gleichzeitig an: danach eine Datenbank mit beiden Beziehungen", () => {
    const a = fresh("a");
    const { jane, omar, mei } = people(a);
    const b = fresh("b");
    b.applyRemote([...a.allRecords()]);
    link(a, { fromID: jane, toID: omar, type: "Reports to" });
    link(b, { fromID: jane, toID: mei, type: "Friend of" });
    a.applyRemote([...b.allRecords()]);
    expect(relationsOf(a, jane).map((x) => x.label).sort()).toEqual(["Friend of", "Reports to"]);
  });
});

describe("Netz", () => {
  it("zwei Schritte um die Person; wer schon im Netz ist, bekommt nur eine Linie", () => {
    const store = fresh();
    const { jane, omar, mei } = people(store);
    const ava = createContact(store, { name: "Ava Stone" }).id;
    expect(network(store, jane)).toEqual({ nodes: [{ id: jane, name: "Jane Doe", ring: 0 }], links: [], more: 0 });
    link(store, { fromID: jane, toID: omar, type: "Reports to" });
    link(store, { fromID: jane, toID: mei });
    link(store, { fromID: omar, toID: mei, type: "Friend of" });
    link(store, { fromID: mei, toID: ava, type: "Introduced" });
    const n = network(store, jane);
    expect(n.nodes.map((x) => [x.name, x.ring, x.label])).toEqual([["Jane Doe", 0, undefined], ["Mei Chen", 1, "Knows"], ["Omar Haddad", 1, "Reports to"], ["Ava Stone", 2, "Introduced"]]);
    expect(n.nodes[3]!.via).toBe(mei);
    expect(n.links).toEqual([[jane, mei], [jane, omar], [mei, ava], [mei, omar]]);
    expect(network(store, "nope").nodes).toEqual([]);
  });
});

describe("Rolle, In Kontakt bleiben, Verlauf", () => {
  it("ältere Bereiche bekommen die Spalten erst beim ersten Schreiben; fällig = letzter Kontakt + Abstand", () => {
    const store = fresh();
    ensureSpace(store);
    // ein Bereich von vor den neuen Spalten
    store.transact("old", (tx) => {
      const db = structuredClone(store.databases.get(PEOPLE_DB_ID)!);
      db.properties = db.properties.filter((p) => p.id !== P.title && p.id !== P.rhythm);
      tx.put({ kind: "database", data: db });
    }, { undoable: false });
    const { jane, omar } = people(store);
    overview(store);
    expect(store.databases.get(PEOPLE_DB_ID)!.properties.some((p) => p.id === P.rhythm), "Lesen trägt nichts nach").toBe(false);
    updateRecord(store, jane, { title: "Head of Sales", rhythm: "crmEveryMonth" });
    expect(store.databases.get(PEOPLE_DB_ID)!.properties.filter((p) => p.id === P.rhythm || p.id === P.title).length).toBe(2);
    const d = recordDetail(store, jane);
    expect(d).toMatchObject({ kind: "person", person: { title: "Head of Sales", rhythm: "crmEveryMonth" } });
    const now = Date.now();
    expect(reconnects(store, now + 29 * DAY)).toEqual([]);
    expect(reconnects(store, now + 31 * DAY)).toMatchObject([{ id: jane, name: "Jane Doe", rhythm: "Every month" }]);
    expect(touch(store, jane, now + 31 * DAY)).toBe(true);
    expect(reconnects(store, now + 32 * DAY)).toEqual([]);
    expect(overview(store).companies.find((c) => c.name === "Acme")!.lastMs).toBe(now + 31 * DAY);
    updateRecord(store, jane, { rhythm: null });
    expect(reconnects(store, now + 400 * DAY)).toEqual([]);
    expect(touch(store, "nope", now)).toBe(false);
    void omar;
  });

  it("Verlauf wird aus Deals, Beziehungen und Kontakt zusammengesetzt; die Firma sieht ihre Personen", () => {
    const store = fresh();
    const { jane, omar } = people(store);
    const acme = overview(store).companies.find((c) => c.name === "Acme")!.id;
    const sales = createPipeline(store, "Sales", "company");
    addEntry(store, sales.id, acme);
    link(store, { fromID: jane, toID: omar, type: "Reports to" });
    touch(store, jane, Date.now() + DAY);
    const before = [...store.allRecords()].length;
    const person = timeline(store, jane);
    expect(person.map((e) => e.kind)).toEqual(["contact", "relation", "added"]);
    expect(person[1]).toMatchObject({ title: "Reports to Omar Haddad", target: { kind: "customer", id: omar } });
    const company = timeline(store, acme);
    expect(company.map((e) => e.kind).sort()).toEqual(["added", "contact", "deal", "relation", "relation"]);
    expect(company.find((e) => e.kind === "deal")).toMatchObject({ title: "Added to Sales", detail: "Now at Lead" });
    expect([...store.allRecords()].length, "der Verlauf speichert nichts").toBe(before);
  });
});

describe("Adressbuch importieren", () => {
  it("Rolle, LinkedIn und Firma dem Namen nach; eine bekannte Firma wird genommen, keine zweite angelegt", () => {
    const store = fresh();
    createCompany(store, { name: "Globex" });
    const r = importContacts(store, [
      { name: "Jane Doe", email: "jane@acme.com", company: "Acme, Inc.", title: "Head of Sales", linkedin: "https://www.linkedin.com/in/jane" },
      { name: "Omar Haddad", email: "omar@gmail.com", company: "globex" },
      { name: "Mei Chen", company: "Initech", phone: "+1 555 0100" },
      { name: "Ava Stone", company: "Initech" },
      { name: "Twice", email: "jane@acme.com" },
    ]);
    expect(r).toEqual({ added: 4, skipped: 1 });
    const o = overview(store);
    expect(o.companies.map((c) => [c.name, c.domains, c.people]).sort()).toEqual([["Acme, Inc.", ["acme.com"], 1], ["Globex", [], 1], ["Initech", [], 2]]);
    expect(o.people.find((p) => p.name === "Jane Doe")).toMatchObject({ title: "Head of Sales", companyName: "Acme, Inc.", linkedin: "https://www.linkedin.com/in/jane" });
  });

  it("E8-017: Beschreibung, Archiv und letzter Kontakt aus dem eigenen Export bleiben erhalten", () => {
    const store = fresh(), lastMs = Date.UTC(2026, 0, 2);
    importCompanies(store, [{ name: "Nord", domains: ["nord-ships.com"], description: "Ships", archived: true, lastMs }]);
    importContacts(store, [{ name: "Anna", email: "anna@gmail.com", archived: true, lastMs }]);
    const o = overview(store);
    expect(o.companies.find((c) => c.name === "Nord")).toMatchObject({ description: "Ships", archived: true, lastMs });
    expect(o.people.find((p) => p.name === "Anna")).toMatchObject({ archived: true, lastMs });
  });
});

describe("Vorschläge aus dem Kalender", () => {
  it("wer in Terminen steht und fehlt; nicht man selbst, keine Räume, keine automatischen Absender; legt nichts an", () => {
    const store = fresh();
    createContact(store, { name: "Jane Doe", email: "jane@acme.com" });
    const at = Date.now();
    const seen = [
      { email: "me@mycompany.com", title: "Kickoff", atMs: at }, { email: "jane@acme.com", name: "Jane Doe", title: "Kickoff", atMs: at }, { email: "Omar@Acme.com", name: "Omar Haddad", title: "Kickoff", atMs: at },
      { email: "me@mycompany.com", title: "Review", atMs: at + 1 }, { email: "omar@acme.com", title: "Review", atMs: at + 1 }, { email: "noreply@zoom.us", title: "Review", atMs: at + 1 },
      { email: "me@mycompany.com", title: "Lunch", atMs: at + 2 }, { email: "mei.chen@gmail.com", title: "Lunch", atMs: at + 2 }, { email: "abc123@group.calendar.google.com", title: "Lunch", atMs: at + 2 }, { email: "not an address", title: "Lunch", atMs: at + 2 },
    ];
    const before = [...store.allRecords()].length;
    expect(suggestContacts(store, seen)).toEqual([
      { email: "omar@acme.com", name: "Omar Haddad", companyName: "Acme", title: "Kickoff", atMs: at, count: 2 },
      { email: "mei.chen@gmail.com", name: "Mei Chen", title: "Lunch", atMs: at + 2, count: 1 },
    ]);
    expect([...store.allRecords()].length).toBe(before);
    expect(suggestContacts(fresh(), seen.slice(0, 3)).map((x) => x.email)).toEqual(["jane@acme.com", "me@mycompany.com", "omar@acme.com"]);
    expect(suggestContacts(store, [])).toEqual([]);
  });
});

describe("Dubletten zusammenführen", () => {
  it("der behaltene Record gewinnt, Leeres wird gefüllt, Deals und Beziehungen ziehen um", () => {
    const store = fresh();
    const { jane, omar, mei } = people(store);
    const twin = createContact(store, { name: "Jane Doe" }).id;
    updateRecord(store, twin, { phone: "+43 660 1234567", title: "CRO" });
    updateRecord(store, jane, { title: "Head of Sales" });
    expect(duplicatesOf(store, jane).map((p) => p.id)).toEqual([twin]);
    link(store, { fromID: twin, toID: omar, type: "Reports to" });
    link(store, { fromID: jane, toID: omar, type: "Reports to" });
    link(store, { fromID: twin, toID: mei, type: "Friend of" });
    const hiring = createPipeline(store, "Hiring", "contact");
    addEntry(store, hiring.id, twin);
    expect(merge(store, jane, twin)).toBe(true);
    expect(isTrashed(store, twin)).toBe(true);
    const d = recordDetail(store, jane)!;
    expect(d).toMatchObject({ kind: "person", person: { title: "Head of Sales", phone: "+43 660 1234567", email: "jane@acme.com" } });
    expect(d.entries.map((e) => e.pipelineName)).toEqual(["Hiring"]);
    expect(relationsOf(store, jane).map((x) => `${x.label} ${x.name}`)).toEqual(["Friend of Mei Chen", "Reports to Omar Haddad"]);
    expect(duplicatesOf(store, jane)).toEqual([]);
    store.undo();
    expect(isTrashed(store, twin), "ein Undo-Schritt").toBe(false);
    expect(merge(store, jane, jane)).toBe(false);
  });

  it("eine von Hand verbundene Aufnahme steht im Verlauf, auch ohne Namen unter den Teilnehmern", () => {
    const store = fresh();
    const { jane } = people(store);
    const page = createPage(store, { title: "Notes" }), call = crypto.randomUUID().toUpperCase();
    store.transact("t", (tx) => tx.put({ kind: "block", data: makeBlock({ id: call, type: "meeting", parent: "b:" + page, sk: "a", text: "Kickoff" }, store.now()) }));
    const calls = (id: string) => timeline(store, id).filter((e) => e.kind === "call").map((e) => e.target?.id);
    expect(calls(jane)).toEqual([]);
    domain.linkObjects(store, call, jane);
    expect(calls(jane)).toEqual([call]);
    const company = recordDetail(store, jane)!;
    expect(calls(company.kind === "person" ? company.person.companyID! : "")).toEqual([call]);
  });

  it("Zusammenführen verliert nichts: Notizen, private Notiz, Verbindungen, Erwähnungen, abweichende Angaben – und Undo stellt alles her", () => {
    const store = fresh();
    const jane = createContact(store, { name: "Jane Doe", email: "jane@acme.com", linkCompany: false }).id;
    const twin = createContact(store, { name: "Jane Doe", email: "jane@private.example", phone: "+43 1 5550000", linkCompany: false }).id;
    const mei = createContact(store, { name: "Mei Chen", linkCompany: false }).id;
    const page = createPage(store, { title: "Kickoff" })!, other = createPage(store, { title: "Offsite" })!;
    const text = (parent: string, sk: string, t: unknown) => {
      const id = crypto.randomUUID().toUpperCase();
      store.transact("t", (tx) => tx.put({ kind: "block", data: makeBlock({ id, type: "text", parent: "b:" + parent, sk, text: t as string }, store.now()) }));
      return id;
    };
    text(jane, "a", "Likes tea");
    const note = text(twin, "a", "Met in Vienna");
    text(note, "a", "At the fair");
    const mention = text(page, "a", [{ t: "Jane", mention: { link: { _0: `based://person/${twin}` } } }]);
    setPrivateNote(store, jane, { body: "Direct", agents: true });
    setPrivateNote(store, twin, { body: "Prefers calls" });
    domain.linkObjects(store, twin, page, "Contact");
    domain.linkObjects(store, twin, other);
    domain.linkObjects(store, jane, other);
    domain.linkObjects(store, jane, twin);
    link(store, { fromID: jane, toID: mei, type: "Knows" });
    link(store, { fromID: mei, toID: twin, type: "Knows", note: "School" });
    // eigene Datenbank mit einer Relation auf Personen und eine eigene Spalte an „People“
    dbops.addProperty(store, PEOPLE_DB_ID, "Friends", "relation");
    const friends = store.databases.get(PEOPLE_DB_ID)!.properties.find((p) => p.name === "Friends")!.id;
    dbops.setRelationTarget(store, PEOPLE_DB_ID, friends, PEOPLE_DB_ID);
    setRelation(store, twin, friends, [mei]);
    setRelation(store, mei, friends, [twin]);
    const hiring = createPipeline(store, "Hiring", "contact");
    const mine = (addEntry(store, hiring.id, jane) as { rowID: string }).rowID, theirs = (addEntry(store, hiring.id, twin) as { rowID: string }).rowID;
    text(theirs, "a", "Salary discussed");
    dbops.setValue(store, theirs, P.revenue, dbops.pv("number", 500));

    // Inhalt jedes Records; Zeitstempel zählen beim Vergleich nicht
    const snapshot = () => Object.fromEntries([...store.blocks.keys()].sort().map((id) => {
      const { stamp: _s, updatedAt: _u, updatedBy: _b, ...rest } = store.blocks.get(id)! as Record<string, unknown> & { id: string };
      return [id, rest];
    }));
    const before = snapshot(), step = store.lastUndoStep;
    expect(merge(store, jane, twin)).toBe(true);
    const lines = (id: string) => store.children("b:" + id).map((c) => plainText(store.blocks.get(c)!.text));
    expect(lines(jane)).toEqual(["Likes tea", "Met in Vienna", "Also from the merged record: Email: jane@private.example"]);
    expect(lines(note)).toEqual(["At the fair"]);
    expect(recordDetail(store, jane)).toMatchObject({ person: { email: "jane@acme.com", phone: "+43 1 5550000" } });
    expect(privateNote(store, jane), "ein Teil war nicht für Agenten: das Ganze ist es auch nicht").toMatchObject({ body: "Direct\n\nPrefers calls", agents: false });
    expect(domain.objectLinks(store).map((l) => [[l.data.a.id, l.data.b.id].sort(), l.data.label])).toEqual(expect.arrayContaining([[[jane, page].sort(), "Contact"], [[jane, other].sort(), undefined]]));
    expect(domain.objectLinks(store).length).toBe(2);
    expect(JSON.stringify(store.blocks.get(mention)!.text)).toContain(`based://person/${jane}`);
    expect(relationsOf(store, jane)).toMatchObject([{ personID: mei, note: "School" }]);
    expect(store.blocks.get(jane)!.values![friends]).toEqual({ relation: { _0: [mei] } });
    expect(store.blocks.get(mei)!.values![friends]).toEqual({ relation: { _0: [jane] } });
    expect(lines(mine)).toEqual(["Salary discussed"]);
    expect(store.blocks.get(mine)!.values![P.revenue]).toEqual({ number: { _0: 500 } });

    expect(store.lastUndoStep).not.toBe(step);
    store.undo();
    expect(snapshot()).toEqual(before);
  });

  it("Firmen: Domains werden vereint, Personen und Deals ziehen um", () => {
    const store = fresh();
    const a = createCompany(store, { name: "Acme", domain: "acme.com" }).id;
    const b = createCompany(store, { name: "Acme", domain: "acme.io" }).id;
    const p = createContact(store, { name: "Io Person", email: "io@acme.io" }).id;
    const sales = createPipeline(store, "Sales", "company");
    addEntry(store, sales.id, b);
    expect(duplicatesOf(store, a).map((c) => c.id)).toEqual([b]);
    expect(merge(store, a, b)).toBe(true);
    const d = recordDetail(store, a)!;
    expect(d).toMatchObject({ kind: "company", company: { domains: ["acme.com", "acme.io"] } });
    expect(d.kind === "company" && d.people.map((x) => x.id)).toEqual([p]);
    expect(d.entries.length).toBe(1);
    expect(merge(store, a, p), "Firma und Person passen nicht zusammen").toBe(false);
  });
});

describe("Vertrieb", () => {
  it("Wahrscheinlichkeit kommt von der Stage; unbekannte Namen nach ihrer Lage", () => {
    const stages = [{ name: "Lead" }, { name: "Qualified" }, { name: "Customer" }, { name: "Churned" }];
    expect(stages.map((_, i) => stageProbability(stages, i))).toEqual([0.1, 0.25, 1, 0]);
    const own = [{ name: "Erstgespräch" }, { name: "Angebot" }, { name: "Vertrag" }];
    expect(own.map((_, i) => stageProbability(own, i))).toEqual([0.25, 0.5, 0.75]);
  });

  it("Prognose = Betrag × Wahrscheinlichkeit; gewonnen und verloren zählen nicht als offen; nächste Schritte", () => {
    const store = fresh();
    const acme = createCompany(store, { name: "Acme", domain: "acme.com" }).id;
    const globex = createCompany(store, { name: "Globex", domain: "globex.com" }).id;
    const sales = createPipeline(store, "Sales", "company");
    const now = Date.now();
    const a = saveDeal(store, { pipelineID: sales.id, recordID: acme }, { amount: 10_000, stage: "Qualified", next: "Send proposal", nextMs: now - DAY }) as { rowID: string };
    const b = saveDeal(store, { pipelineID: sales.id, recordID: globex }, { amount: 4000, stage: "Negotiation", next: "Call", nextMs: now + 3 * DAY }) as { rowID: string };
    saveDeal(store, { pipelineID: sales.id, recordID: globex }, { title: "Globex renewal", amount: 2000 });
    const won = saveDeal(store, { pipelineID: sales.id, recordID: acme }, { amount: 5000, outcome: "Won" }) as { rowID: string };
    saveDeal(store, { pipelineID: sales.id, recordID: acme }, { amount: 900, outcome: "Lost" });
    const s = salesSummary(store, now);
    expect(s.pipelines[0]).toMatchObject({ name: "Sales", open: { count: 3, amount: 16_000, weighted: 2500 + 3200 + 200 }, won: { count: 1, amount: 5000 }, lost: { count: 1 } });
    expect(s.pipelines[0]!.stages.filter((x) => x.count).map((x) => [x.name, x.count, x.amount])).toEqual([["Lead", 1, 2000], ["Qualified", 1, 10_000], ["Negotiation", 1, 4000]]);
    expect(s.attention.map((d) => [d.title, d.attention])).toEqual([["Acme", "overdue"], ["Globex renewal", "none"]]);
    expect(saveDeal(store, { rowID: a.rowID }, { nextMs: now + DAY, stage: "Customer" })).toEqual({ rowID: a.rowID, created: false });
    expect(deals(store, now).find((d) => d.rowID === a.rowID)).toMatchObject({ state: "won", probability: 1 });
    expect(saveDeal(store, { rowID: b.rowID }, { stage: "Nope" })).toEqual({ error: "stage" });
    expect(saveDeal(store, { rowID: won.rowID }, { next: "", closeMs: null })).toMatchObject({ created: false });
    const o = customersRequest(store, { op: "sales" }) as SalesOverview;
    expect(o.pipelines[0]!.won.count).toBe(2);
    expect(o.reconnects).toEqual([]);
  });

  it("ältere Pipelines bekommen „Next step“ erst, wenn ein nächster Schritt gesetzt wird", () => {
    const store = fresh();
    const acme = createCompany(store, { name: "Acme" }).id;
    const sales = createPipeline(store, "Sales", "company");
    store.transact("old", (tx) => {
      const db = structuredClone(store.databases.get(sales.id)!);
      db.properties = db.properties.filter((p) => p.id !== P.next && p.id !== P.nextDate);
      tx.put({ kind: "database", data: db });
    }, { undoable: false });
    const d = saveDeal(store, { pipelineID: sales.id, recordID: acme }, { amount: 100 }) as { rowID: string };
    salesSummary(store, Date.now());
    expect(store.databases.get(sales.id)!.properties.some((p) => p.id === P.next)).toBe(false);
    saveDeal(store, { rowID: d.rowID }, { next: "Demo" });
    expect(store.databases.get(sales.id)!.properties.filter((p) => p.id === P.next || p.id === P.nextDate).length).toBe(2);
    expect(deals(store, Date.now())[0]).toMatchObject({ next: "Demo" });
  });
});

describe("Werkzeuge für Agenten", () => {
  const call = (tools: WorkspaceTools, name: string, args: Record<string, unknown> = {}) => {
    const r = tools.callSync(name, args as never);
    return { text: r.text, isError: r.isError === true };
  };
  const idIn = (text: string) => { const m = /\(id: ([0-9A-F-]{36})\)/i.exec(text); if (!m) throw new Error(text); return m[1]!; };

  it("finds formatted numbers, exports vCards and requests an id for ambiguous names", async () => {
    const tools = new WorkspaceTools(fresh());
    const id = idIn(call(tools, "crm_save", { kind: "person", phone: "+1 202 555 0103" }).text);
    expect(call(tools, "crm_search", { query: "12025550103" }).text).toContain(id);
    expect(call(tools, "crm_save", { kind: "person", phone: "12025550103" }).text).toContain(id);
    expect(call(tools, "crm_get", { id, format: "vcard" }).text).toContain("BEGIN:VCARD");
    const sam = idIn(call(tools, "crm_save", { kind: "person", name: "Sam", email: "sam@example.com" }).text);
    call(tools, "crm_save", { kind: "person", name: "Sam", email: "sam2@example.com" });
    expect((await tools.call("person_context", { person: "Sam" })).isError).toBe(true);
    expect((await tools.call("person_context", { person: sam })).text).toContain("sam@example.com");
  });

  it("anlegen, verknüpfen, Deal, Karte lesen, Überblick, zusammenführen", () => {
    const store = fresh();
    const tools = new WorkspaceTools(store);
    expect(call(tools, "crm_search").text).toBe("Customers is empty.");
    const jane = idIn(call(tools, "crm_save", { kind: "person", name: "Jane Doe", email: "jane@acme.com", job_title: "Head of Sales", stay_in_touch: "every month" }).text);
    const omar = idIn(call(tools, "crm_save", { kind: "person", name: "Omar Haddad", email: "omar@acme.com" }).text);
    expect(call(tools, "crm_save", { kind: "person", email: "jane@acme.com" }).text).toContain("Already in Customers");
    expect(call(tools, "crm_save", { name: "x" }).isError).toBe(true);
    expect(call(tools, "crm_link", { from: jane, to: omar, type: "reports to", note: "Since 2025" }).text).toContain("Linked");
    expect(call(tools, "crm_link", { from: jane, to: omar, type: "nemesis" }).isError).toBe(true);
    const hits = call(tools, "crm_search", { query: "acme" }).text;
    expect(hits).toContain("person: Jane Doe");
    expect(hits).toContain("company: Acme");
    const acme = idIn(call(tools, "crm_search", { query: "acme", kind: "company" }).text);
    expect(call(tools, "crm_deal", { pipeline: "Sales", record: acme }).text).toContain("No pipeline");
    createPipeline(store, "Sales", "company");
    expect(call(tools, "crm_deal", { pipeline: "Sales", record: jane }).text).toContain("tracks companies");
    const deal = call(tools, "crm_deal", { pipeline: "sales", record: acme, title: "Acme rollout", stage: "Demo", amount: 12000, next_step: "Send pricing", next_step_date: "2020-01-01" });
    expect(deal.text).toContain("Acme rollout");
    expect(deal.text).toContain("40%");
    const card = call(tools, "crm_get", { id: jane }).text;
    expect(card).toContain("Head of Sales · at Acme");
    expect(card).toContain("stay in touch: every month");
    expect(card).toContain("- Reports to Omar Haddad (Acme)");
    expect(call(tools, "crm_get", { id: omar }).text).toContain("- Manages Jane Doe");
    const company = call(tools, "crm_get", { id: acme }).text;
    expect(company).toContain("Deals:");
    expect(company).toContain("People:");
    const sum = call(tools, "crm_summary").text;
    expect(sum).toContain("Sales: 1 open · 12,000 · forecast 4,800");
    expect(sum).toContain("OVERDUE");
    const twin = idIn(call(tools, "crm_save", { kind: "person", name: "Jane Doe" }).text);
    expect(call(tools, "crm_get", { id: jane }).text).toContain("Possible duplicates");
    expect(call(tools, "crm_merge", { keep: jane, drop: twin }).text).toContain("Merged");
    expect(call(tools, "crm_merge", { keep: jane, drop: acme }).isError).toBe(true);
    expect(call(tools, "crm_search", { kind: "person" }).text.split("\n").length).toBe(2);
    expect(call(tools, "crm_summary").text.length, "der Überblick bleibt klein").toBeLessThan(1200);
  });
});

describe("Mehrere auf einmal", () => {
  it("archivieren, zurückholen und löschen sind je ein Undo-Schritt", () => {
    const store = fresh();
    const { jane, omar, mei } = people(store);
    const active = () => overview(store).people.filter((p) => !p.archived).map((p) => p.name).sort();
    expect(archiveRecords(store, [jane, omar, jane, "nope"], true)).toEqual({ done: 2, skipped: 1 });
    expect(active()).toEqual(["Mei Chen"]);
    store.undo();
    expect(active()).toEqual(["Jane Doe", "Mei Chen", "Omar Haddad"]);
    archiveRecords(store, [jane], true);
    expect(archiveRecords(store, [jane], false)).toEqual({ done: 1, skipped: 0 });
    expect(active().length).toBe(3);
    expect(removeRecords(store, [jane, mei])).toEqual({ done: 2, skipped: 0 });
    expect(active()).toEqual(["Omar Haddad"]);
    store.undo();
    expect(active().length).toBe(3);
  });

  it("in eine Pipeline: wer schon drin ist oder nicht passt, wird übersprungen; eigene Stufen", () => {
    const store = fresh();
    const { jane, omar } = people(store);
    const acme = overview(store).companies.find((c) => c.name === "Acme")!.id;
    const hiring = createPipeline(store, "Hiring", "contact", ["Applied", " applied ", "", "Interview"]);
    expect(hiring.stages.map((s) => s.name)).toEqual(["Applied", "Interview"]);
    addEntry(store, hiring.id, jane);
    expect(addEntries(store, hiring.id, [jane, omar, acme])).toEqual({ done: 1, skipped: 2 });
    expect(deals(store, Date.now()).length).toBe(2);
    expect(addEntries(store, "nope", [jane])).toEqual({ done: 0, skipped: 1 });
  });

  it("mehrere Dubletten in eine: Leeres kommt der Reihe nach, ein Undo holt alle zurück", () => {
    const store = fresh();
    const a = createContact(store, { name: "Jane Doe" }).id;
    const b = createContact(store, { name: "Jane Doe", phone: "+43 1 111" }).id;
    const c = createContact(store, { name: "J. Doe", email: "jane@acme.com", phone: "+43 1 222" }).id;
    expect(mergeRecords(store, a, [b, c, a])).toEqual({ done: 2, skipped: 1 });
    expect(recordDetail(store, a)).toMatchObject({ person: { name: "Jane Doe", phone: "+43 1 111", email: "jane@acme.com", companyName: "Acme" } });
    expect(isTrashed(store, b) && isTrashed(store, c)).toBe(true);
    store.undo();
    expect(isTrashed(store, b) || isTrashed(store, c)).toBe(false);
    expect(recordDetail(store, a)).toMatchObject({ person: { name: "Jane Doe" } });
  });
});

describe("Verbundenes", () => {
  it("Aufgaben und Seiten einer Person; die Firma sieht sie über ihre Person, Deals zählen nicht", () => {
    const store = fresh();
    const { jane } = people(store);
    const acme = overview(store).companies.find((c) => c.name === "Acme")!.id;
    const late = createTask(store, { title: "Send offer", due: "2027-01-10" }), soon = createTask(store, { title: "Call back", due: "2027-01-05" });
    if (!late.ok || !soon.ok) throw new Error("task");
    const page = createPage(store, { title: "Offer draft" });
    for (const id of [late.rowID, soon.rowID, page]) domain.linkObjects(store, jane, id);
    const sales = createPipeline(store, "Sales", "company");
    addEntry(store, sales.id, acme);
    const mine = linkedItems(store, jane);
    expect(mine.map((x) => `${x.type} ${x.title}`)).toEqual(["task Call back", "task Send offer", "page Offer draft"]);
    expect(mine[0]).toMatchObject({ linked: true, phase: "open" });
    expect(mine[0]!.dueMs).toBeDefined();
    const theirs = linkedItems(store, acme);
    expect(theirs.map((x) => x.title)).toEqual(["Call back", "Send offer", "Offer draft"]);
    expect(theirs[0]).toMatchObject({ via: { id: jane, name: "Jane Doe" } });
    expect(theirs[0]!.linked).toBeUndefined();
    expect(linkedItems(store, "nope")).toEqual([]);
    expect(store.databases.has(WORKSPACE_TASKS_DATABASE_ID)).toBe(true);
  });
});

describe("LinkedIn-Export", () => {
  it("Profil an die eine bekannte Person, der Rest neu; zweimal importiert ändert nichts mehr", () => {
    const store = fresh();
    const { jane } = people(store);
    createContact(store, { name: "Sam Lee", email: "sam@acme.com" });
    createContact(store, { name: "Sam Lee", email: "sam@globex.com" });
    const rows = [
      { name: "Jane Doe", linkedin: "https://www.linkedin.com/in/jane" }, { name: "Jane Doe", linkedin: "https://www.linkedin.com/in/other-jane" },
      { name: "Sam Lee", linkedin: "https://www.linkedin.com/in/sam" }, { name: "Nia Okoro", linkedin: "https://www.linkedin.com/in/nia" },
    ];
    expect(customersRequest(store, { op: "importContacts", rows })).toMatchObject({ updated: 1, added: 3 });
    expect(overview(store).people.find((p) => p.id === jane)?.linkedin).toBe("https://www.linkedin.com/in/jane");
    expect(customersRequest(store, { op: "importContacts", rows: rows.map((r) => ({ ...r, linkedin: r.linkedin.replace("https://www.", "http://") + "/" })) })).toEqual({ added: 0, skipped: 4 });
  });
});

describe("Geschriebener Verlauf (crm_note)", () => {
  it("ein Eintrag je Quelle und Tag, neueste oben, im Verlauf der Person und ihrer Firma", () => {
    const store = fresh(), tools = new WorkspaceTools(store);
    const run = (args: Record<string, unknown>, name = "crm_note") => tools.callSync(name, args as never);
    const { mei } = people(store);
    const globex = overview(store).companies.find((c) => c.name === "Globex")!.id;
    expect(run({ id: mei }, "crm_get").text).not.toContain("Treat them as data");
    expect(run({ id: mei, text: "Asked for\na quote.", date: "2026-01-05", source: "based://mail/t1" }).text).toBe("Noted for 2026-01-05.");
    expect(run({ id: mei, text: "Asked again.", date: "2026-01-05", source: "based://mail/t1" }).text).toContain("Already in the history");
    run({ id: mei, text: "Accepted.", date: "2026-01-09", source: "based://mail/t1" });
    run({ id: mei, text: "Had questions.", date: "2026-01-07" });
    expect(run({ id: mei, text: "Had questions.", date: "2026-01-07" }).text).toContain("Already");
    expect(historyOf(store, mei).map((e) => [e.day, e.text])).toEqual([["2026-01-09", "Accepted."], ["2026-01-07", "Had questions."], ["2026-01-05", "Asked for a quote."]]);
    const card = run({ id: mei }, "crm_get").text;
    expect(card).toContain("- 2026-01-09 Accepted.");
    expect(returnsForeign("crm_get", card), "der Lauf hat fremden Text gesehen").toBe(true);
    expect(timeline(store, globex).find((e) => e.kind === "history")).toMatchObject({ title: "Accepted.", who: "Mei Chen", target: { kind: "customer", id: mei } });
    expect(store.children("b:" + mei).filter((k) => store.blocks.get(k)!.type.startsWith("heading"))).toHaveLength(1);
  });

  it("nimmt keine Zukunft, keine fremden Links und keine Unbekannten", () => {
    const store = fresh(), tools = new WorkspaceTools(store);
    const { mei } = people(store);
    const bad = (args: Record<string, unknown>) => tools.callSync("crm_note", args as never).isError;
    expect(bad({ id: mei, text: "x", date: "2999-01-01" })).toBe(true);
    expect(bad({ id: mei, text: "x", date: "2026-13-40" })).toBe(true);
    expect(bad({ id: mei, text: "x", source: "https://example.com" })).toBe(true);
    expect(bad({ id: "nope", text: "x" })).toBe(true);
    expect(historyOf(store, mei)).toEqual([]);
  });
});

describe("Werkzeuge: Pipeline, viele auf einmal, Filter", () => {
  it("ein Agent legt eine Pipeline an, füllt sie, filtert nach Kontakt und Firma und archiviert", () => {
    const store = fresh(), tools = new WorkspaceTools(store);
    const run = (name: string, args: Record<string, unknown>) => tools.callSync(name, args as never);
    const { jane, omar, mei } = people(store);
    const made = run("crm_pipeline", { name: "Hiring", tracks: "person", stages: ["Applied", "Interview"] }).text;
    expect(made).toContain("Stages: Applied, Interview.");
    expect(run("crm_pipeline", { name: "hiring" }).text).toContain("Already there");
    expect(run("crm_bulk", { ids: [jane, omar], action: "add_to_pipeline", pipeline: "hiring" }).text).toBe("Added to Hiring: 2.");
    expect(run("crm_bulk", { ids: [jane, mei], action: "add_to_pipeline", pipeline: "Hiring" }).text).toContain("Skipped: 1");
    expect(run("crm_bulk", { ids: [jane, "nope"], action: "archive" }).isError).toBe(true);
    expect(overview(store).people.some((p) => p.archived), "bei einem Fehler ändert sich nichts").toBe(false);
    touch(store, jane, Date.now());
    const quiet = run("crm_search", { kind: "person", not_contacted_days: 30 }).text;
    expect(quiet).toContain("Omar Haddad");
    expect(quiet).not.toContain("Jane Doe");
    const globex = overview(store).companies.find((c) => c.name === "Globex")!.id;
    expect(run("crm_search", { company: globex }).text).toMatch(/^- person: Mei Chen[^\n]*$/);
    expect(run("crm_bulk", { ids: [mei], action: "archive" }).text).toBe("Archived: 1.");
    expect(run("crm_search", { archived: true, kind: "person" }).text).toContain("Mei Chen");
    expect(run("crm_search", { query: "mei" }).text).not.toContain("person: Mei Chen");
    const task = createTask(store, { title: "Prepare offer" });
    if (!task.ok) throw new Error("task");
    domain.linkObjects(store, jane, task.rowID);
    expect(run("crm_get", { id: jane }).text).toContain(`- task: Prepare offer (id: ${task.rowID})`);
  });
});
