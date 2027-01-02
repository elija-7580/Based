// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { personVCard } from "@based/brain/crm";
import { describe, expect, it } from "vitest";
import type { CallListItem } from "../worker/calls.js";
import type { CompanyItem, PersonItem } from "../worker/customers.js";
import { companiesCSV, companiesFromCSV, contactsFromCSV, dealsCSV, dealsFromCSV, decodeText, mappedCSV, parseCSV, peopleCSV, toCSV } from "./csv.js";
import { companyNameFromDomain, isCompanyDomain, isPersonalDomain, isRoleAddress, normalizeDomain, normalizeEmail, parseDomains, personNameFromEmail } from "./domains.js";
import { DEFAULT_SORT, bestToKeep, durationLabel, filterCompanies, filterPeople, initial, matchCalls, mergedFields, parseView, relativeTime, sortCompanies, sortPeople, toggleSort, viewFor, webAddress } from "./model.js";

const co = (id: string, name: string, domain: string, lastMs?: number, archived = false): CompanyItem => ({ id, name, domains: domain ? [domain] : [], archived, people: 0, ...(lastMs !== undefined ? { lastMs } : {}) });
const pe = (id: string, name: string, email?: string, companyName?: string, lastMs?: number): PersonItem => ({ id, name, archived: false, ...(email ? { email } : {}), ...(companyName ? { companyName } : {}), ...(lastMs !== undefined ? { lastMs } : {}) });

describe("Domains und Adressen", () => {
  it("Domain aus Adresse, Link oder E-Mail", () => {
    expect(normalizeDomain("https://www.Acme.com/pricing?x=1")).toBe("acme.com");
    expect(normalizeDomain("jane@mail.acme.co.uk")).toBe("mail.acme.co.uk");
    expect(normalizeDomain(" acme.com. ")).toBe("acme.com");
    expect(normalizeDomain("acme.com:8080/x")).toBe("acme.com");
    for (const bad of ["", "acme", "not a domain", "127.0.0.1", "http://"]) expect(normalizeDomain(bad), bad).toBeUndefined();
    expect(parseDomains("acme.com; www.acme.io, acme.com nonsense")).toEqual(["acme.com", "acme.io"]);
  });

  it("Adressen, Privat-Anbieter, automatische Absender", () => {
    expect(normalizeEmail("Jane Doe <Jane@Acme.com>")).toBe("jane@acme.com");
    expect(normalizeEmail("jane@acme")).toBeUndefined();
    expect(normalizeEmail("jane acme.com")).toBeUndefined();
    expect(isPersonalDomain("gmail.com") && isPersonalDomain("GMX.de") && isPersonalDomain("icloud.com")).toBe(true);
    expect(isPersonalDomain("acme.com")).toBe(false);
    expect(isCompanyDomain("acme.com")).toBe(true);
    for (const d of ["gmail.com", "printer.local", "example.com", "localhost"]) expect(isCompanyDomain(d), d).toBe(false);
    for (const a of ["noreply@acme.com", "no-reply+x@acme.com", "newsletter@acme.com", "notifications-1@acme.com"]) expect(isRoleAddress(a), a).toBe(true);
    for (const a of ["jane@acme.com", "systems.eng@acme.com", "alertsmith@acme.com"]) expect(isRoleAddress(a), a).toBe(false);
  });

  it("Namen aus Domain und Adresse", () => {
    expect(companyNameFromDomain("acme-labs.co.uk")).toBe("Acme Labs");
    expect(companyNameFromDomain("mail.globex.com")).toBe("Globex");
    expect(personNameFromEmail("jane.doe+crm@acme.com")).toBe("Jane Doe");
    expect(personNameFromEmail("omar_haddad2@acme.com")).toBe("Omar Haddad2");
  });
});

describe("Listen", () => {
  const NOW = Date.UTC(2026, 11, 11, 12);
  const companies = [co("1", "Globex", "globex.com", NOW - 5000), co("2", "acme", "acme.com", NOW - 1000), co("3", "", "zeta.io"), co("4", "Initech", "initech.com", NOW - 9000, true), co("5", "Acme 10", "acme10.com", NOW - 2000), co("6", "Acme 2", "acme2.com", NOW - 3000)];

  it("sortieren: neueste zuerst als Vorgabe; Klick auf dieselbe Spalte dreht um; ohne Name bzw. Datum steht am Ende", () => {
    expect(sortCompanies(companies, DEFAULT_SORT).map((c) => c.id)).toEqual(["2", "5", "6", "1", "4", "3"]);
    const rev = toggleSort(DEFAULT_SORT, "last");
    expect(rev).toEqual({ key: "last", reversed: true });
    expect(sortCompanies(companies, rev).map((c) => c.id)).toEqual(["4", "1", "6", "5", "2", "3"]);
    const name = toggleSort(rev, "name");
    expect(name).toEqual({ key: "name", reversed: false });
    expect(sortCompanies(companies, name).map((c) => c.id)).toEqual(["2", "6", "5", "1", "4", "3"]);
    expect(sortCompanies(companies, toggleSort(name, "name")).map((c) => c.id)).toEqual(["4", "1", "5", "6", "2", "3"]);
    expect(sortPeople([pe("a", "", "zed@x.com"), pe("b", "Bo"), pe("c", "", "amy@x.com")], { key: "name", reversed: false }).map((p) => p.id)).toEqual(["b", "c", "a"]);
  });

  it("filtern: sichtbar oder archiviert, Name, Domain, eingefügte Adresse", () => {
    const f = (query: string, archived = false) => filterCompanies(companies, { query, archived }).map((c) => c.id);
    expect(f("")).toEqual(["1", "2", "3", "5", "6"]);
    expect(f("", true)).toEqual(["4"]);
    expect(f("ACME")).toEqual(["2", "5", "6"]);
    expect(f("zeta")).toEqual(["3"]);
    expect(f("https://www.globex.com/pricing")).toEqual(["1"]);
    expect(f("jane@mail.acme.com")).toEqual(["2"]);
    expect(f("nothing")).toEqual([]);
    const people = [pe("a", "Jane Doe", "jane@acme.com", "Acme"), pe("b", "Omar", "omar@globex.com", "Globex")];
    expect(filterPeople(people, { query: "glob", archived: false }).map((p) => p.id)).toEqual(["b"]);
    expect(filterPeople(people, { query: "JANE@", archived: false }).map((p) => p.id)).toEqual(["a"]);
    expect(filterPeople(people, { query: "", archived: true })).toEqual([]);
  });

  it("Zeiten, Kachel-Buchstabe, Dauer, Ansicht aus der Route", () => {
    expect(relativeTime(NOW - 20_000, NOW)).toBe("Just now");
    expect(relativeTime(NOW + 45_000, NOW)).toBe("Just now");
    expect(relativeTime(NOW + 5 * 3_600_000, NOW)).not.toBe("Just now");
    expect(relativeTime(NOW - 5 * 60_000, NOW)).toBe("5 min ago");
    expect(relativeTime(NOW - 3 * 3_600_000, NOW)).toBe("3 h ago");
    expect(relativeTime(NOW - 30 * 3_600_000, NOW)).toBe("Yesterday");
    expect(relativeTime(NOW - 4 * 86_400_000, NOW)).toBe("4 days ago");
    expect(relativeTime(Date.UTC(2026, 10, 2, 12), NOW)).toBe("2 Nov");
    expect(relativeTime(Date.UTC(2025, 10, 2, 12), NOW)).toBe("2 Nov 2025");
    expect(relativeTime(undefined, NOW)).toBe("");
    expect([initial("acme"), initial("", "zeta.io"), initial("  „Über“ GmbH"), initial("")]).toEqual(["A", "Z", "Ü", "?"]);
    expect([durationLabel(42), durationLabel(125), durationLabel(3900), durationLabel(undefined)]).toEqual(["42 s", "2 min", "1 h 5 min", ""]);
    expect(parseView(undefined)).toEqual({ list: "people" });
    expect(parseView("people")).toEqual({ list: "people" });
    expect(parseView("companies")).toEqual({ list: "companies" });
    expect(parseView("pipeline-AB-1")).toEqual({ list: "pipelines", pipelineID: "AB-1" });
    expect([viewFor("companies"), viewFor("people"), viewFor("pipelines"), viewFor("pipelines", "X")]).toEqual(["companies", "people", "pipelines", "pipeline-X"]);
  });

  it("Aufnahmen einer Person oder Firma: über Sprecher und Teilnehmer, Name genau oder Adresse", () => {
    const call = (id: string, atMs: number, speakers: string[], attendees: string[] = []): CallListItem => ({ id, pageID: "p" + id, title: "Call " + id, kind: "meeting", status: "done", atMs, speakers, attendees });
    const calls = [call("1", 100, ["Me", "Jane Doe"]), call("2", 300, ["Speaker 1"], ["omar@acme.com"]), call("3", 200, ["Samantha"]), call("4", 400, ["Me"], ["Omar Haddad <omar@acme.com>"])];
    expect(matchCalls(calls, [{ name: "Jane Doe" }]).map((c) => c.id)).toEqual(["1"]);
    expect(matchCalls(calls, [{ name: "Omar", email: "omar@acme.com" }]).map((c) => c.id)).toEqual(["4", "2"]);
    expect(matchCalls(calls, [{ name: "Sam" }])).toEqual([]);
    expect(matchCalls(calls, [{ name: "jane doe" }, { name: "samantha" }]).map((c) => c.id)).toEqual(["3", "1"]);
    expect(matchCalls(calls, [])).toEqual([]);
  });
});

describe("CSV", () => {
  it("lesen: Anführungszeichen, Zeilenumbrüche in Zellen, Strichpunkt als Trennzeichen, BOM", () => {
    expect(parseCSV('﻿a,b\r\n"x, y","say ""hi"""\n\n"line\nbreak",z')).toEqual([["a", "b"], ["x, y", 'say "hi"'], ["line\nbreak", "z"]]);
    expect(parseCSV("Name;Website\nAcme;acme.com")).toEqual([["Name", "Website"], ["Acme", "acme.com"]]);
  });

  it("Firmen: Domain ist Pflicht, Zeilen ohne Domain werden übersprungen", () => {
    expect(companiesFromCSV("Company Name,Website,Notes\nAcme,https://www.acme.com/about,x\n,globex.com; globex.io,\nNo domain,,\n")).toEqual({ rows: [{ name: "Acme", domains: ["acme.com"] }, { domains: ["globex.com", "globex.io"] }], skipped: 1 });
    expect(companiesFromCSV("Name,Notes\nAcme,x")).toEqual({ error: "Add a Domain column with values like acme.com." });
    expect(companiesFromCSV("Name,Domain\nAcme,none")).toEqual({ error: "No row has a domain like acme.com." });
    expect(companiesFromCSV("")).toEqual({ error: "This file is empty." });
  });

  it("Personen: Name, Vor- und Nachname, Adresse, Telefon", () => {
    expect(contactsFromCSV("First Name,Last Name,Email Address,Mobile Phone\nJane,Doe,jane@acme.com,+1 555 0100; +1 555 0101\n,,omar@acme.com,\n,,,x\n")).toEqual({
      rows: [{ name: "Jane Doe", email: "jane@acme.com", phone: "+1 555 0100" }, { email: "omar@acme.com" }], skipped: 1,
    });
    expect(contactsFromCSV("Company\nAcme")).toEqual({ error: "Add a Name or an Email column." });
  });

  it("Outlook-Spalten und mehrere Adressen in einer Zelle", () => {
    expect(contactsFromCSV("First Name,Last Name,E-mail Address,Business Phone\nJane,Doe,jane@acme.com,+1 555 0100\nOmar,Reed,omar@acme.com ::: omar@home.org,+1 555 0101 ::: +1 555 0102\n")).toEqual({
      rows: [{ name: "Jane Doe", email: "jane@acme.com", phone: "+1 555 0100" }, { name: "Omar Reed", email: "omar@acme.com", phone: "+1 555 0101" }], skipped: 0,
    });
  });

  it("Dateien aus Excel (Windows-1252, UTF-16) behalten ihre Umlaute", () => {
    expect(decodeText(new Uint8Array([0x4a, 0xf6, 0x72, 0x67]))).toBe("Jörg");
    expect(decodeText(new TextEncoder().encode("Jörg"))).toBe("Jörg");
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x4a, 0, 0xf6, 0]))).toBe("Jö");
  });

  it("schreiben: Zellen mit Komma, Anführungszeichen oder Umbruch werden eingefasst; was geschrieben wird, lässt sich wieder lesen", () => {
    expect(toCSV(["a", "b"], [["x, y", 'q"'], ["1", "2"]])).toBe('a,b\r\n"x, y","q"""\r\n1,2\r\n');
    const csv = companiesCSV([{ id: "1", name: "Acme, Inc.", domains: ["acme.com", "acme.io"], archived: false, people: 0, lastMs: Date.UTC(2026, 0, 2) }]);
    expect(parseCSV(csv)).toEqual([["Company", "Domains", "Last interaction", "Description", "Archived"], ["Acme, Inc.", "acme.com; acme.io", "2026-01-02T00:00:00.000Z", "", ""]]);
    expect(companiesFromCSV(csv.replace("Company,Domains", "Company,Domains"))).toMatchObject({ rows: [{ name: "Acme, Inc.", domains: ["acme.com", "acme.io"] }] });
    expect(parseCSV(peopleCSV([pe("a", "Jane", "jane@example.org", "Acme")]))[1]).toEqual(["Jane", "jane@example.org", "", "Acme", "", "", "", ""]);
  });

  it("Export: jede Textzelle bleibt in Excel Text, und nach dem Import steht wieder der alte Wert da", () => {
    const risky = ["=1+1", "+1+1", "-1+1", "@SUM(1)", "  =1+1"];
    for (const v of risky) {
      const company = companiesCSV([{ id: "1", name: v, domains: ["acme.com"], description: v, archived: false, people: 0 }]);
      const person = peopleCSV([{ ...pe("a", v, "jane@example.org", v), title: v, externalID: v }]);
      const deal = dealsCSV([{ externalID: v, title: v, customer: v, stage: v, amount: "-5", owner: v, currency: "EUR" }]);
      for (const csv of [company, person, deal]) expect(parseCSV(csv)[1]!.filter((c) => /^\s*[=+@-]/.test(c) && c !== "-5")).toEqual([]);
      const t = v.trim();
      expect(companiesFromCSV(company)).toMatchObject({ rows: [{ name: t, description: t }] });
      expect(contactsFromCSV(person)).toMatchObject({ rows: [{ name: t, company: t, title: t, externalID: t }] });
      expect(dealsFromCSV(deal)[0]).toMatchObject({ externalID: t, title: t, customer: t, stage: t, amount: "-5", owner: t });
    }
  });

  it("Export: auch nach einem Trennzeichen im Wert beginnt nichts mit einem Formelzeichen, und der Import stellt ihn her", () => {
    for (const v of ["x;=1+1", "x; =1+1", "x\t@A", "x\n-1+1", "x\r\n+A1", 'x;"=1+1;y', "＝1+1", "x;＝1+1", "'=1+1", "x;'=1+1", "''-5", "Ziele:\n- Wien\n- Graz"]) {
      const company = companiesCSV([{ id: "1", name: v, domains: ["acme.com"], description: v, archived: false, people: 0 }]);
      for (const cell of parseCSV(company)[1]!) expect(cell.split(/[;\t\r\n]/).filter((part) => /^[\s"]*[=+@＝＋－＠-]/.test(part)), v).toEqual([]);
      expect(companiesFromCSV(company), v).toMatchObject({ rows: [{ name: v, description: v }] });
    }
  });

  it("Export: eine Nummer verschmilzt nicht mit der Zelle dahinter, wenn nur am Strichpunkt getrennt wird", () => {
    const line = (deal: Partial<Parameters<typeof dealsCSV>[0][number]>) => dealsCSV([{ externalID: "", title: "", customer: "", stage: "", amount: "", owner: "", currency: "EUR", ...deal }]).split("\r\n")[1]!;
    expect(line({ title: "x;+1", customer: "5+A1" })).toContain('"x;+1",5+A1');
    expect(line({ externalID: "+1", title: "5+A1" })).toMatch(/^'\+1,5\+A1/);
  });

  it("Zuordnen und danach Einlesen verändert keinen Wert", () => {
    const person = peopleCSV([{ ...pe("a", "'=1+1", "jane@example.org"), title: "=2+2" }]);
    expect(contactsFromCSV(mappedCSV(person, { Name: "0", Email: "1", "Job title": "7" }))).toMatchObject({ rows: [{ name: "'=1+1", title: "=2+2" }] });
  });

  it("Export: eine Telefonnummer bleibt für andere Programme lesbar, anderes im Telefonfeld wird Text", () => {
    const phone = (v: string) => parseCSV(peopleCSV([{ ...pe("a", "Jane", "jane@example.org"), phone: v }]))[1]![2];
    expect(phone("+43 (660) 123-45")).toBe("+43 (660) 123-45");
    expect(phone(" +43 660 123")).toBe(" +43 660 123");
    expect(phone("+43 660 123; +43 1 234")).toBe("+43 660 123; +43 1 234");
    expect(phone("+1+A1")).toBe("'+1+A1");
    expect(contactsFromCSV("Name,Phone\nJane,'+43 660 123")).toMatchObject({ rows: [{ phone: "+43 660 123" }] });
  });
});

describe("Fälligkeit und Anteil", () => {
  it("dueLabel zählt in ganzen Tagen", async () => {
    const { dueLabel, percent, parseView, viewFor } = await import("./model.js");
    const now = new Date(2026, 11, 11, 15, 0).getTime();
    expect(dueLabel(new Date(2026, 11, 11, 8, 0).getTime(), now)).toBe("due today");
    expect(dueLabel(new Date(2026, 11, 10, 23, 0).getTime(), now)).toBe("1 day overdue");
    expect(dueLabel(new Date(2026, 11, 1, 9, 0).getTime(), now)).toBe("10 days overdue");
    expect(dueLabel(new Date(2026, 11, 14, 9, 0).getTime(), now)).toBe("in 3 days");
    const old = process.env.TZ;
    process.env.TZ = "Europe/Vienna";
    try {
      const at = (month: number, day: number) => new Date(2027, month, day, 9, 0).getTime();
      expect(dueLabel(at(2, 29), at(2, 28))).toBe("in 1 day");
      expect(dueLabel(at(9, 31), at(10, 1))).toBe("1 day overdue");
    } finally { process.env.TZ = old; }
    expect(percent(0.25)).toBe("25%");
    expect(parseView("sales")).toEqual({ list: "sales" });
    expect(viewFor("sales")).toBe("sales");
  });
});

describe("Netz einer Person", () => {
  it("Mitte, Ring, außen in Richtung der Verbindung; alles bleibt in der Fläche", async () => {
    const { networkLayout } = await import("./model.js");
    const nodes = [{ id: "me", ring: 0 as const }, ...["a", "b", "c", "d"].map((id) => ({ id, ring: 1 as const })), { id: "a1", ring: 2 as const, via: "a" }, { id: "a2", ring: 2 as const, via: "a" }, { id: "c1", ring: 2 as const, via: "c" }];
    const at = new Map(networkLayout(nodes).map((p) => [p.id, p]));
    expect(at.get("me")).toEqual({ id: "me", x: 50, y: 50 });
    expect(at.get("a")).toEqual({ id: "a", x: 50, y: 26 });
    expect(at.get("c")).toEqual({ id: "c", x: 50, y: 74 });
    expect(at.get("a1")!.y).toBeLessThan(at.get("a")!.y);
    expect(at.get("a1")!.x).toBeLessThan(50);
    expect(at.get("a2")!.x).toBeGreaterThan(50);
    expect(at.get("c1")).toEqual({ id: "c1", x: 50, y: 91 });
    for (const p of at.values()) expect(p.x > 5 && p.x < 95 && p.y > 5 && p.y < 95).toBe(true);
    expect(networkLayout([{ id: "me", ring: 0 }, { id: "a", ring: 1 }, { id: "b", ring: 1 }]).map((p) => [p.x, p.y])).toEqual([[50, 50], [16, 50], [84, 50]]);
  });
});

describe("vCard", () => {
  it("round trips the public CRM fields through vCard and CSV, skipping groups", async () => {
    const { contactsFromVCard } = await import("./vcard.js");
    const props = { title: "Design", phone: "+1 202 555 0101", linkedin: "https://www.linkedin.com/in/example-test-contact" };
    const person = { ...pe("a", "Jörg", "joerg@example.org", "A; GmbH"), ...props };
    const rows = [{ name: "Jörg", email: "joerg@example.org", company: "A; GmbH", ...props }];
    expect(contactsFromCSV(peopleCSV([person]))).toEqual({ rows, skipped: 0 });
    const group = "BEGIN:VCARD\nKIND:group\nFN:Friends\nEND:VCARD";
    expect(contactsFromVCard(personVCard(person) + group)).toEqual({ rows, skipped: 1 });
    expect(personVCard({ ...person, phone: "+43123\r\nNOTE:private" })).not.toContain("\nNOTE:");
  });
  it("recognizes Google numbered columns and phone-only contacts", async () => {
    const { contactsFromVCard } = await import("./vcard.js");
    const text = "First Name,Last Name,E-mail 1 - Value,E-mail 2 - Value,Phone 1 - Value,Organization 1 - Title,Organization 1 - Name\nA,Doe,,a@example.com,123456,Owner,Acme\n,,,,654321,,";
    const phone = { name: "654321", phone: "654321" };
    expect(contactsFromCSV(text)).toEqual({ rows: [{ name: "A Doe", email: "a@example.com", phone: "123456", title: "Owner", company: "Acme" }, phone], skipped: 0 });
    expect(contactsFromVCard("BEGIN:VCARD\nTEL:tel:654321\nEND:VCARD")).toEqual({ rows: [phone], skipped: 0 });
  });
  it("liest Name, erste Adresse, Nummer, Firma, Rolle, LinkedIn – aus iCloud- und Google-Exporten", async () => {
    const { contactsFromVCard } = await import("./vcard.js");
    const text = [
      "BEGIN:VCARD", "VERSION:3.0", "N:Doe;Jane;;Dr.;", "FN:Dr. Jane Doe", "ORG:Acme\\, Inc.;Sales", "TITLE:Head of Sales",
      "item1.EMAIL;type=INTERNET;type=pref:jane@acme.com", "EMAIL;type=HOME:jane@gmail.com", "TEL;type=CELL:+43 660 1234567", "item2.URL;type=pref:https://www.linkedin.com/in/jane", "END:VCARD",
      "BEGIN:VCARD", "VERSION:2.1", "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:M=C3=BCller;J=C3=B6rg", "TEL;CELL:+49 170 0000000", "END:VCARD",
      "BEGIN:VCARD", "VERSION:4.0", "FN:Folded Na", " me", "EMAIL:folded@example.org", "END:VCARD",
      "BEGIN:VCARD", "VERSION:3.0", "ORG:Only Org", "END:VCARD",
    ].join("\r\n");
    expect(contactsFromVCard(text)).toEqual({
      rows: [
        { name: "Dr. Jane Doe", company: "Acme, Inc.", title: "Head of Sales", email: "jane@acme.com", phone: "+43 660 1234567", linkedin: "https://www.linkedin.com/in/jane" },
        { name: "Jörg Müller", phone: "+49 170 0000000" },
        { name: "Folded Name", email: "folded@example.org" },
      ],
      skipped: 1,
    });
    expect(contactsFromVCard("Name,Email")).toEqual({ error: "This file has no contacts. Export a vCard (.vcf) from your address book." });
  });
});

describe("Filter und Zusammenführen (28.12.2026)", () => {
  const DAY = 86_400_000, now = 1000 * DAY;
  const a: PersonItem = { ...pe("a", "Ann", "ann@acme.com", "Acme", now - 5 * DAY), title: "Head of Sales" };
  const b: PersonItem = { ...pe("b", "Ben", undefined, undefined, now - 200 * DAY), phone: "+43 660 123 45 67" };
  const c = pe("c", "Cem");
  const ids = (f: Partial<Parameters<typeof filterPeople>[1]>) => filterPeople([a, b, c], { query: "", archived: false, now, ...f }).map((p) => p.id);

  it("findet Rolle und Nummer, bei der Nummer zählen nur Ziffern", () => {
    expect(ids({ query: "head of" })).toEqual(["a"]);
    expect(ids({ query: "660 12345" })).toEqual(["b"]);
    expect(ids({ query: "+43 (660) 123" })).toEqual(["b"]);
    expect(ids({ query: "66" })).toEqual([]);
  });

  it("letzter Kontakt: vor Kurzem, länger nicht, nie", () => {
    expect(ids({ contacted: "any" })).toEqual(["a", "b", "c"]);
    expect(ids({ contacted: "recent" })).toEqual(["a"]);
    expect(ids({ contacted: "quiet" })).toEqual(["b"]);
    expect(ids({ contacted: "never" })).toEqual(["c"]);
  });

  it("schlägt den vollsten Record vor und nennt, was in die Notizen kommt", () => {
    expect(bestToKeep([c, b, a])?.id).toBe("a");
    expect(mergedFields(a, [b, { ...c, email: "ann@home.example" }])).toEqual([
      { label: "Name", value: "Ann", also: ["Ben", "Cem"] }, { label: "Email", value: "ann@acme.com", also: ["ann@home.example"] },
      { label: "Phone", value: "+43 660 123 45 67", also: [] }, { label: "Role", value: "Head of Sales", also: [] }, { label: "Company", value: "Acme", also: [] },
    ]);
    expect(mergedFields(co("x", "Acme", "acme.com"), [co("y", "ACME", "acme.at")])).toEqual([
      { label: "Name", value: "Acme", also: [] }, { label: "Domains", value: "acme.com, acme.at", also: [] },
    ]);
  });

  it("liest LinkedIns Connections.csv: Absatz über der Kopfzeile, Profil in „URL“, alte und neue Spalten", () => {
    const notes = 'Notes:\n"When exporting your connection data, you may notice that some addresses are missing."\n\n';
    expect(contactsFromCSV(`${notes}First Name,Last Name,URL,Connected On\nNia,Okoro,https://www.linkedin.com/in/nia,03 Dec 2026\n`)).toEqual({ rows: [{ name: "Nia Okoro", linkedin: "https://www.linkedin.com/in/nia" }], skipped: 0 });
    expect(contactsFromCSV(`${notes}First Name,Last Name,URL,Email Address,Company,Position,Connected On\nNia,Okoro,https://www.linkedin.com/in/nia,nia@acme.com,Acme,CTO,03 Dec 2026\n`)).toMatchObject({ rows: [{ name: "Nia Okoro", email: "nia@acme.com", company: "Acme", title: "CTO", linkedin: "https://www.linkedin.com/in/nia" }] });
  });

  it("LinkedIn-Feld wird nur als Web-Adresse geöffnet", () => {
    expect(webAddress("linkedin.com/in/ann")).toBe("https://linkedin.com/in/ann");
    expect(webAddress("https://linkedin.com/in/ann")).toBe("https://linkedin.com/in/ann");
    expect(webAddress("javascript:alert(1)")).toBeUndefined();
    expect(webAddress("ann")).toBeUndefined();
    expect(webAddress("")).toBeUndefined();
  });
});
