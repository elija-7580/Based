// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich Customers: Anlegen, E-Mail-Regel, Pipelines, Import – auf einem Store im Speicher.
import { MemoryPersistence, WorkspaceStore, buildOutline, createPage, isTrashed } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  COMPANIES_DB_ID, CRM_BLOCK_ID, PEOPLE_DB_ID, addEntry, createCompany, createContact, createPipeline, customersRequest, ensureSpace, hasSpace,
  importCompanies, importContacts, listPipelines, noteInteraction, overview, recordDetail, updateRecord, type CustomersOverview,
} from "./customers.js";

const fresh = (node = "t") => new WorkspaceStore({ node, persistence: new MemoryPersistence() });

describe("Customers: Aufbau", () => {
  it("lesen legt nichts an; die erste Änderung legt Markierung, Companies und People mit festen IDs an", () => {
    const store = fresh();
    expect(overview(store)).toEqual({ companies: [], people: [], pipelines: [] });
    expect(hasSpace(store)).toBe(false);
    expect(store.canUndo).toBe(false);
    ensureSpace(store);
    expect(hasSpace(store)).toBe(true);
    expect(store.blocks.get(CRM_BLOCK_ID)?.type).toBe("crm");
    expect(store.databases.get(COMPANIES_DB_ID)?.properties.map((p) => p.name)).toEqual(["Name", "Domain", "Description", "Last interaction", "Archived", "People"]);
    expect(store.databases.get(PEOPLE_DB_ID)?.properties.map((p) => p.name)).toEqual(["Name", "Email", "Phone", "LinkedIn", "Company", "Last contacted", "Archived", "Job title", "Stay in touch"]);
    // kein Undo-Schritt, und nichts davon steht oben im Seitenbaum
    expect(store.canUndo).toBe(false);
    expect(store.children("w").filter((id) => ["page", "databasePage"].includes(store.blocks.get(id)!.type))).toEqual([]);
  });

  it("Seitenbaum: Companies, People und Pipelines erscheinen nicht – nur die eigenen Seiten", () => {
    const store = fresh();
    const page = createPage(store, { title: "My page" });
    createCompany(store, { name: "Acme", domain: "acme.com" });
    createPipeline(store, "Sales", "company");
    expect(Object.keys(buildOutline(store).nodes)).toEqual([page]);
  });

  it("zwei Geräte legen dieselben Records an (feste IDs): nach dem Zusammenführen gibt es eine Firmenliste mit allen Firmen", () => {
    const a = fresh("a"), b = fresh("b");
    createCompany(a, { name: "Acme", domain: "acme.com" });
    createCompany(b, { name: "Globex", domain: "globex.com" });
    a.applyRemote(b.exportRecords?.() ?? [...b.allRecords()]);
    const names = overview(a).companies.map((c) => c.name).sort();
    expect(names).toEqual(["Acme", "Globex"]);
    expect([...a.databases.keys()].filter((id) => id === COMPANIES_DB_ID).length).toBe(1);
  });
});

describe("Customers: Firmen und Personen", () => {
  it("Pipeline für Firmen nimmt keine Person (und umgekehrt)", () => {
    const store = fresh();
    const company = createCompany(store, { name: "Acme", domain: "acme.com" });
    const person = createContact(store, { name: "Anna", email: "anna@gmail.com" });
    const sales = createPipeline(store, "Sales", "company"), hiring = createPipeline(store, "Hiring", "contact");
    expect(addEntry(store, sales.id, (person as { id: string }).id)).toEqual({ error: "missing" });
    expect(addEntry(store, hiring.id, company.id)).toEqual({ error: "missing" });
    expect(addEntry(store, hiring.id, (person as { id: string }).id)).not.toHaveProperty("error");
    expect(listPipelines(store).map((p) => [p.name, p.count])).toEqual([["Sales", 0], ["Hiring", 1]]);
  });

  it("Firma mit Domain; dieselbe Domain legt keine zweite an; Privat-Anbieter sind keine Firmen-Domain", () => {
    const store = fresh();
    const a = createCompany(store, { domain: "https://www.acme-labs.com/pricing" });
    expect(a.existed).toBe(false);
    expect(createCompany(store, { name: "Other", domain: "acme-labs.com" })).toEqual({ id: a.id, existed: true });
    const c = overview(store).companies[0]!;
    expect(c).toMatchObject({ name: "Acme Labs", domains: ["acme-labs.com"], archived: false });
    expect(c.lastMs).toBeGreaterThan(0);
    const g = createCompany(store, { name: "Freelancer", domain: "gmail.com" });
    expect(overview(store).companies.find((x) => x.id === g.id)?.domains).toEqual([]);
  });

  it("E-Mail-Regel: Arbeitsadresse verbindet mit der Firma der Domain und legt sie an; gmail.com legt keine Firma an", () => {
    const store = fresh();
    const jane = createContact(store, { name: "Jane Doe", email: "Jane@Acme.com" });
    let o = overview(store);
    expect(o.companies.map((c) => c.name)).toEqual(["Acme"]);
    expect(o.people[0]).toMatchObject({ name: "Jane Doe", email: "jane@acme.com", companyName: "Acme" });
    expect(o.companies[0]!.people).toBe(1);
    createContact(store, { email: "omar.haddad@acme.com" });
    createContact(store, { name: "Sam", email: "sam@gmail.com" });
    o = overview(store);
    expect(o.companies.length).toBe(1);
    expect(o.companies[0]!.people).toBe(2);
    expect(o.people.map((p) => p.name)).toEqual(["Jane Doe", "Omar Haddad", "Sam"]);
    expect(o.people[2]!.companyID).toBeUndefined();
    // dieselbe Adresse noch einmal: dieselbe Person
    expect(createContact(store, { email: "jane@acme.com" })).toEqual({ id: jane.id, existed: true });
    // nachträglich eine Arbeitsadresse eintragen verbindet auch
    const sam = o.people[2]!.id;
    updateRecord(store, sam, { email: "sam@globex.com" });
    expect(overview(store).people.find((p) => p.id === sam)?.companyName).toBe("Globex");
  });

  it("ändern, archivieren (Firma nimmt ihre Personen mit), löschen landet im Papierkorb", () => {
    const store = fresh();
    const jane = createContact(store, { name: "Jane", email: "jane@acme.com" });
    const acme = overview(store).companies[0]!.id;
    updateRecord(store, acme, { name: "Acme Corp", domains: "acme.com acme.io, gmail.com", description: "Anvils" });
    expect(overview(store).companies[0]).toMatchObject({ name: "Acme Corp", domains: ["acme.com", "acme.io"], description: "Anvils" });
    updateRecord(store, jane.id, { phone: "+43 1 234", linkedin: "https://www.linkedin.com/in/jane" });
    updateRecord(store, acme, { archived: true });
    let o = overview(store);
    expect(o.companies[0]!.archived).toBe(true);
    expect(o.people[0]).toMatchObject({ archived: true, phone: "+43 1 234", linkedin: "https://www.linkedin.com/in/jane" });
    updateRecord(store, acme, { archived: false });
    o = overview(store);
    expect([o.companies[0]!.archived, o.people[0]!.archived]).toEqual([false, false]);
    updateRecord(store, jane.id, { companyID: null });
    expect(overview(store).companies[0]!.people).toBe(0);
    customersRequest(store, { op: "remove", id: jane.id });
    expect(overview(store).people).toEqual([]);
    expect(isTrashed(store, jane.id)).toBe(true);
    // Rückgängig holt die Person zurück
    store.undo();
    expect(overview(store).people.length).toBe(1);
  });
});

describe("Customers: Pipelines", () => {
  it("neue Pipeline: Stufen in fester Reihenfolge, Board nach Stage und Tabelle; Deals stehen an der Firma", () => {
    const store = fresh();
    const acme = createCompany(store, { domain: "acme.com" }).id;
    const p = createPipeline(store, "Sales", "company");
    expect(p.stages.map((s) => s.name)).toEqual(["Lead", "Qualified", "Demo", "Trial", "Negotiation", "Customer", "Churned"]);
    const views = [...store.views.values()].filter((v) => v.databaseID === p.id).sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1));
    expect(views.map((v) => [v.name, v.type, v.groupBy?.propertyID])).toEqual([["Board", "board", "crmStage"], ["Table", "table", undefined]]);
    expect(addEntry(store, p.id, acme)).toHaveProperty("rowID");
    expect(addEntry(store, p.id, acme, p.stages[2]!.id)).toHaveProperty("rowID");
    expect(listPipelines(store)).toMatchObject([{ name: "Sales", tracks: "company", count: 2 }]);
    const d = recordDetail(store, acme)!;
    expect(d.kind).toBe("company");
    expect(d.entries.map((e) => [e.pipelineName, e.title, e.stage, e.outcome])).toEqual([["Sales", "Acme", "Lead", "Open"], ["Sales", "Acme", "Demo", "Open"]]);
  });

  it("eine Person steht in einer Pipeline nur einmal; unbekannte Pipeline oder Zeile wird abgelehnt", () => {
    const store = fresh();
    const jane = createContact(store, { name: "Jane", email: "jane@gmail.com" }).id;
    const p = createPipeline(store, "Hiring", "contact");
    expect(addEntry(store, p.id, jane)).toHaveProperty("rowID");
    expect(addEntry(store, p.id, jane)).toEqual({ error: "exists" });
    expect(addEntry(store, "nope", jane)).toEqual({ error: "missing" });
    expect(addEntry(store, p.id, "nope")).toEqual({ error: "missing" });
    expect(recordDetail(store, jane)).toMatchObject({ kind: "person", entries: [{ pipelineName: "Hiring", stage: "Lead" }] });
  });
});

describe("Customers: Import", () => {
  it("Firmen: bekannte Domains und Zeilen ohne Firmen-Domain werden übersprungen", () => {
    const store = fresh();
    createCompany(store, { domain: "acme.com" });
    const r = importCompanies(store, [{ name: "Acme again", domains: ["acme.com"] }, { domains: ["globex.com", "globex.io"] }, { name: "Mail", domains: ["gmail.com"] }, { name: "Initech", domains: ["initech.com"] }, { domains: ["initech.com"] }]);
    expect(r).toEqual({ added: 2, skipped: 3 });
    expect(overview(store).companies.map((c) => [c.name, c.domains.join(" ")])).toEqual([["Acme", "acme.com"], ["Globex", "globex.com globex.io"], ["Initech", "initech.com"]]);
  });

  it("Personen: Arbeitsadressen verbinden mit ihrer Firma (eine je Domain), doppelte Adressen fallen weg", () => {
    const store = fresh();
    const r = importContacts(store, [
      { name: "Jane Doe", email: "jane@acme.com", phone: "+1 555 0100" }, { email: "omar@acme.com" }, { name: "Sam", email: "sam@gmail.com" },
      { name: "Jane twice", email: "JANE@acme.com" }, { name: "" }, { name: "No Mail" },
    ]);
    expect(r).toEqual({ added: 4, skipped: 2 });
    const o: CustomersOverview = overview(store);
    expect(o.companies.map((c) => [c.name, c.people])).toEqual([["Acme", 2]]);
    expect(o.people.map((p) => [p.name, p.companyName, p.phone])).toEqual([["Jane Doe", "Acme", "+1 555 0100"], ["Omar", "Acme", undefined], ["Sam", undefined, undefined], ["No Mail", undefined, undefined]]);
  });

  it("dieselbe Datei zweimal: auch Personen ohne Adresse kommen nicht doppelt, eine Firma ohne Domain wird wiederverwendet", () => {
    const store = fresh();
    const rows = [{ name: "Nora", phone: "+49 30 765", company: "Weiß" }, { name: "Jörg", email: "joerg@weiss.de", company: "Weiß" }, { name: "Nora", phone: "+49 30 999", company: "Weiß" }];
    expect(importContacts(store, rows)).toEqual({ added: 3, skipped: 0 });
    expect(importContacts(store, rows)).toEqual({ added: 0, skipped: 3 });
    expect(overview(store).companies.map((c) => [c.name, c.domains, c.people])).toEqual([["Weiß", ["weiss.de"], 3]]);
    store.undo();
    expect(overview(store).people).toHaveLength(0);
  });

  it("1 200 Firmen als Testdaten: Übersicht bleibt schnell", () => {
    const store = fresh();
    customersRequest(store, { op: "seed", companies: 1200 });
    const t = performance.now();
    const o = overview(store);
    expect(performance.now() - t).toBeLessThan(500);
    expect(o.companies.length).toBe(1200);
    expect(o.pipelines.map((p) => [p.name, p.tracks, p.count])).toEqual([["Sales", "company", 12], ["Hiring", "contact", 0]]);
  });
});

describe("Customers: noteInteraction (Mail → Customers)", () => {
  const T = Date.UTC(2026, 11, 1, 10);

  it("gesendete Mail an eine Arbeitsadresse legt Firma und Person an", () => {
    const store = fresh();
    const r = noteInteraction(store, { email: "Jane Doe <jane@acme.com>", name: "Jane Doe", atMs: T, sent: true });
    const o = overview(store);
    expect(o.companies).toMatchObject([{ id: r.companyID, name: "Acme", lastMs: T, people: 1 }]);
    expect(o.people).toMatchObject([{ id: r.contactID, name: "Jane Doe", email: "jane@acme.com", companyID: r.companyID, lastMs: T }]);
  });

  it("empfangene Mail legt nie eine Firma an; gibt es die Firma, kommt die Person dazu", () => {
    const store = fresh();
    expect(noteInteraction(store, { email: "omar@globex.com", atMs: T, sent: false })).toEqual({});
    expect(overview(store).companies).toEqual([]);
    noteInteraction(store, { email: "jane@globex.com", atMs: T, sent: true });
    const r = noteInteraction(store, { email: "omar@globex.com", name: "Omar H.", atMs: T + 1000, sent: false });
    const o = overview(store);
    expect(o.companies.length).toBe(1);
    expect(o.companies[0]).toMatchObject({ lastMs: T + 1000, people: 2 });
    expect(o.people.find((p) => p.id === r.contactID)).toMatchObject({ name: "Omar H.", companyName: "Globex" });
  });

  it("letzte Interaktion wandert nur vorwärts; der zuerst bekannte Name bleibt", () => {
    const store = fresh();
    noteInteraction(store, { email: "jane@acme.com", name: "Jane", atMs: T, sent: true });
    noteInteraction(store, { email: "jane@acme.com", name: "J. Doe", atMs: T - 5000, sent: false });
    let o = overview(store);
    expect([o.companies[0]!.lastMs, o.people[0]!.lastMs, o.people[0]!.name]).toEqual([T, T, "Jane"]);
    noteInteraction(store, { email: "jane@acme.com", atMs: T + 5000, sent: false });
    o = overview(store);
    expect([o.companies[0]!.lastMs, o.people[0]!.lastMs]).toEqual([T + 5000, T + 5000]);
    expect(o.people.length).toBe(1);
  });

  it("Privat-Anbieter: Person ohne Firma, nur bei gesendeter Mail neu; noreply, eigene Domain und Ungültiges zählen nicht", () => {
    const store = fresh();
    expect(noteInteraction(store, { email: "sam@gmail.com", atMs: T, sent: false })).toEqual({});
    const r = noteInteraction(store, { email: "sam@gmail.com", atMs: T, sent: true });
    expect(r.companyID).toBeUndefined();
    expect(overview(store)).toMatchObject({ companies: [], people: [{ id: r.contactID, name: "Sam", email: "sam@gmail.com" }] });
    for (const email of ["noreply@acme.com", "newsletter@acme.com", "colleague@mine.com", "not an address", "x@localhost"]) {
      expect(noteInteraction(store, { email, atMs: T, sent: true, ownDomain: "mine.com" }), email).toEqual({});
    }
    expect(overview(store).companies).toEqual([]);
  });
});
