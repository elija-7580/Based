// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { addProperty, createDatabase, createPage, dbops, MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { createContact, customersRequest, guessColumns, overview, PEOPLE_SOURCE_ID, peopleSource, personByEmail, recordDetail, setPeopleSource, updateRecord, type PeopleSourceState } from "../src/crm/index.js";
import { WorkspaceTools } from "../src/tools.js";

// Etappe 4b: deine eigene Personen-Datenbank, verknüpft statt kopiert.
describe("people database of your own", () => {
  const fresh = () => new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  function myContacts(store: WorkspaceStore) {
    const page = createPage(store, { title: "Notes" });
    const db = createDatabase(store, { parent: page, title: "Kontakte" }).databaseID;
    const mail = addProperty(store, db, "E-Mail", "email")!;
    const tel = addProperty(store, db, "Telefon", "phone")!;
    const firma = addProperty(store, db, "Firma", "text")!;
    const row = (name: string, values: Record<string, unknown>) => dbops.addRow(store, db, { title: name, values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, dbops.pv(k === mail ? "email" : k === tel ? "phone" : "text", v)])) })!;
    const anna = row("Anna Berger", { [mail]: "Anna@Berger.at", [tel]: "+43 660 1234567", [firma]: "Berger GmbH" });
    const max = row("Max Huber", { [tel]: "+43 664 7654321" });
    return { db, mail, tel, firma, anna, max };
  }

  it("guesses the columns and reads the rows as people next to the CRM list", () => {
    const store = fresh();
    const c = myContacts(store);
    const lena = createContact(store, { name: "Lena Haddad", email: "lena@example.com" }).id;
    const state = customersRequest(store, { op: "peopleSource" }) as PeopleSourceState;
    const choice = state.choices.find((x) => x.databaseID === c.db)!;
    expect(choice).toMatchObject({ title: "Kontakte", rows: 2, guess: { email: c.mail, phone: c.tel, company: c.firma } });
    expect(state.choices.some((x) => x.title === "People")).toBe(false);

    customersRequest(store, { op: "setPeopleSource", source: { databaseID: c.db, columns: choice.guess } });
    expect(store.blocks.get(PEOPLE_SOURCE_ID)?.parent).toBe("w");
    const people = overview(store).people;
    expect(people.map((p) => p.name)).toEqual(["Lena Haddad", "Anna Berger", "Max Huber"]);
    expect(people.find((p) => p.id === c.anna)).toMatchObject({ email: "anna@berger.at", phone: "+43 660 1234567", companyName: "Berger GmbH", source: "Kontakte" });
    expect(recordDetail(store, c.max)).toMatchObject({ kind: "person", person: { name: "Max Huber", phone: "+43 664 7654321" }, entries: [] });
    expect(personByEmail(store, "anna@berger.at")?.id).toBe(c.anna);
    // keine Dublette beim Anlegen
    expect(createContact(store, { email: "anna@berger.at" })).toEqual({ id: c.anna, existed: true });
    expect(recordDetail(store, lena)?.kind).toBe("person");
  });

  it("edits go into your row, only into mapped text-like columns", () => {
    const store = fresh();
    const c = myContacts(store);
    setPeopleSource(store, { databaseID: c.db, columns: guessColumns(store.databases.get(c.db)!.properties) });
    updateRecord(store, c.max, { phone: "+43 1 999", email: "MAX@huber.at", rhythm: "monthly" });
    expect(overview(store).people.find((p) => p.id === c.max)).toMatchObject({ phone: "+43 1 999", email: "max@huber.at" });
    expect(store.blocks.get(c.max)?.values?.crmRhythm).toBeUndefined();
  });

  it("a person with the same email in both lists shows once, as the CRM row; unlinking brings back the list alone", () => {
    const store = fresh();
    const c = myContacts(store);
    const crm = createContact(store, { name: "Anna (CRM)", email: "anna@berger.at" }).id;
    setPeopleSource(store, { databaseID: c.db, columns: { email: c.mail } });
    expect(overview(store).people.filter((p) => p.email === "anna@berger.at").map((p) => p.id)).toEqual([crm]);
    setPeopleSource(store, undefined);
    expect(peopleSource(store)).toBeUndefined();
    expect(overview(store).people.map((p) => p.id)).toEqual([crm]);
  });

  it("person_context finds people from your database", async () => {
    const store = fresh();
    const c = myContacts(store);
    setPeopleSource(store, { databaseID: c.db, columns: { phone: c.tel } });
    const r = await new WorkspaceTools(store).host().call("person_context", { person: "Max Huber" });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("Max Huber");
  });
});
