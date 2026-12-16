// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kontakte-Abgleich mit dem Handy in beide Richtungen: vCard gezielt ändern (Rest bleibt) und der Abgleich gegen ein
// Adressbuch im Speicher (wie iCloud: ETags, CTag, Gruppenkarten, 412 bei fremder Änderung).
import { MemoryPersistence, WorkspaceStore, isTrashed } from "@based/core";
import { describe, expect, it } from "vitest";
import { CalDavError } from "../src/calendar/caldav.js";
import {
  allPeople, cardFields, createContact, isGroupCard, newCard, patchCard, syncContacts, updateRecord,
  type Card, type CardRef, type ContactBook, type ContactsSyncState,
} from "../src/crm/index.js";

const fresh = () => new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });

const APPLE = [
  "BEGIN:VCARD", "VERSION:3.0", "PRODID:-//Apple Inc.//iPhone OS 18.0//EN", "N:Berger;Anna;;;", "FN:Anna Berger",
  "ORG:Berger GmbH;Vertrieb", "item1.EMAIL;type=INTERNET;type=pref:anna@berger.at", "item1.X-ABLabel:_$!<Other>!$_",
  "TEL;type=HOME;type=VOICE:+43 1 234", "TEL;type=CELL;type=VOICE;type=pref:+43 660 1234567",
  "item2.ADR;type=HOME;type=pref:;;Hauptstraße 1;Wien;;1010;Österreich", "PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDA",
  " UQDQwLCwwZEhMPFB0aHx4dGhwcICQuJyAiLCMcHCg3KSwwMTQ0NB8nOT04MjwuMzQy", "BDAY:1990-04-01", "UID:apple-uid-1", "REV:2026-12-01T10:00:00Z", "END:VCARD", "",
].join("\r\n");

describe("vCard", () => {
  it("liest Name, Handynummer, E-Mail, Firma und Rolle einer Apple-Karte", () => {
    expect(cardFields(APPLE)).toEqual({ name: "Anna Berger", phone: "+43 660 1234567", email: "anna@berger.at", company: "Berger GmbH", title: "" });
  });

  it("ändert nur, was sich geändert hat; Foto, Adresse, weitere Nummer und Gruppen bleiben", () => {
    const out = patchCard(APPLE, { name: "Anna Maria Berger", phone: "+43 660 7654321", email: "anna@berger.at", company: "Berger GmbH", title: "CEO" });
    expect(cardFields(out)).toEqual({ name: "Anna Maria Berger", phone: "+43 660 7654321", email: "anna@berger.at", company: "Berger GmbH", title: "CEO" });
    expect(out).toContain("N:Berger;Anna Maria;;;");
    expect(out).toContain("TEL;type=CELL;type=VOICE;type=pref:+43 660 7654321");
    expect(out).toContain("TEL;type=HOME;type=VOICE:+43 1 234");
    expect(out).toContain("item2.ADR;type=HOME;type=pref:;;Hauptstraße 1;Wien;;1010;Österreich");
    expect(out).toContain("PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDA\r\n UQDQwLCwwZ");
    expect(out).toContain("ORG:Berger GmbH;Vertrieb");
    expect(out).toContain("BDAY:1990-04-01");
    expect(out).not.toContain("REV:2026-12-01T10:00:00Z");
    expect(patchCard(APPLE, cardFields(APPLE))).toBe(APPLE);
  });

  it("leeres Feld löscht nur die gezeigte Zeile; Sonderzeichen werden maskiert und zurückgelesen", () => {
    const out = patchCard(APPLE, { name: "Anna Berger", phone: "", email: "", company: "Müller, Söhne; Co", title: "" });
    expect(out).toContain("TEL;type=HOME;type=VOICE:+43 1 234");
    expect(out).not.toContain("anna@berger.at");
    expect(cardFields(out)).toMatchObject({ phone: "+43 1 234", email: "", company: "Müller, Söhne; Co" });
    const made = newCard("U1", { name: "Jörg", phone: "+49 1", email: "", company: "", title: "" });
    expect(cardFields(made)).toEqual({ name: "Jörg", phone: "+49 1", email: "", company: "", title: "" });
    expect(isGroupCard("BEGIN:VCARD\r\nVERSION:3.0\r\nX-ADDRESSBOOKSERVER-KIND:group\r\nFN:Family\r\nEND:VCARD\r\n")).toBe(true);
    expect(isGroupCard(APPLE)).toBe(false);
  });
});

/** Adressbuch im Speicher, wie ein CardDAV-Server es zeigt. */
class FakeBook implements ContactBook {
  cards = new Map<string, { vcard: string; etag: string }>();
  version = 0;
  calls = { list: 0, put: 0 };
  private tick() { this.version += 1; return `"e${this.version}"`; }
  add(name: string, vcard: string) { this.cards.set(`https://dav.test/book/${name}.vcf`, { vcard, etag: this.tick() }); return `https://dav.test/book/${name}.vcf`; }
  edit(href: string, f: (v: string) => string) { const c = this.cards.get(href)!; this.cards.set(href, { vcard: f(c.vcard), etag: this.tick() }); }
  async ctag() { return `c${this.version}`; }
  async list(): Promise<CardRef[]> { this.calls.list += 1; return [...this.cards].map(([href, c]) => ({ href, etag: c.etag })); }
  async fetch(hrefs: readonly string[]): Promise<Card[]> { return hrefs.flatMap((href) => { const c = this.cards.get(href); return c ? [{ href, ...c }] : []; }); }
  async put(href: string, vcard: string, etag?: string) {
    this.calls.put += 1;
    const c = this.cards.get(href);
    if (!c) throw new CalDavError("gone", 404);
    if (etag && c.etag !== etag) throw new CalDavError("changed", 412);
    const e = this.tick();
    this.cards.set(href, { vcard, etag: e });
    return e;
  }
  async create(uid: string, vcard: string) { const href = `https://dav.test/book/${uid}.vcf`; const e = this.tick(); this.cards.set(href, { vcard, etag: e }); return { href, etag: e }; }
  async delete(href: string) { this.cards.delete(href); this.tick(); }
}

const person = (store: WorkspaceStore, name: string) => allPeople(store).find((p) => p.name === name);

describe("Abgleich", () => {
  it("keeps namesakes and ambiguous shared phone numbers separate", async () => {
    const store = fresh(), book = new FakeBook();
    createContact(store, { name: "Sam", email: "one@example.com", phone: "+1 202 555 0102" });
    createContact(store, { name: "Kim", email: "two@example.com", phone: "+1 202 555 0102" });
    book.add("a", newCard("a", { name: "Sam", phone: "+1 202 555 0102", email: "three@example.com", company: "", title: "" }));
    book.add("b", newCard("b", { name: "Office", phone: "001 202 555 0102", email: "", company: "", title: "" }));
    const { report, state } = await syncContacts(store, book, { cards: {} });
    expect(report).toMatchObject({ linked: 0, added: 2, addedOnPhone: 2 });
    expect(allPeople(store)).toHaveLength(4);
    expect((await syncContacts(store, book, state)).report).toMatchObject({ added: 0, addedOnPhone: 0 });
  });

  it("bringt Handy-Kontakte nach Based und Based-Personen aufs Handy; führt gleiche E-Mail zusammen", async () => {
    const store = fresh();
    createContact(store, { name: "Jane Doe", email: "jane@acme.com", phone: "+1 555 0100" });
    createContact(store, { name: "Anna B.", email: "anna@berger.at" });
    createContact(store, { name: "Only Name" });
    const book = new FakeBook();
    const anna = book.add("anna", APPLE);
    book.add("mama", newCard("m", { name: "Mama", phone: "+43 664 111", email: "", company: "", title: "" }));
    book.add("group", "BEGIN:VCARD\r\nVERSION:3.0\r\nX-ADDRESSBOOKSERVER-KIND:group\r\nFN:Family\r\nUID:g\r\nEND:VCARD\r\n");

    const { state, report } = await syncContacts(store, book, { cards: {} });
    expect(report).toMatchObject({ added: 1, linked: 1, addedOnPhone: 1 });
    // Anna: Name und Nummer vom Handy, Person bleibt dieselbe
    expect(person(store, "Anna Berger")).toMatchObject({ email: "anna@berger.at", phone: "+43 660 1234567", companyName: "Berger GmbH" });
    expect(person(store, "Mama")).toMatchObject({ phone: "+43 664 111" });
    expect(person(store, "Family")).toBeUndefined();
    // Jane steht jetzt im Adressbuch; „Only Name“ (weder Nummer noch E-Mail) nicht
    const vcards = [...book.cards.values()].map((c) => cardFields(c.vcard));
    expect(vcards).toContainEqual({ name: "Jane Doe", phone: "+1 555 0100", email: "jane@acme.com", company: "Acme", title: "" });
    expect(vcards.some((v) => v.name === "Only Name")).toBe(false);
    // Annas Karte am Handy blieb unberührt (nichts in Based war anders, außer leeren Feldern)
    expect(book.cards.get(anna)!.vcard).toBe(APPLE);

    // Zweiter Lauf: alles gleich, keine Liste nötig
    const listed = book.calls.list;
    const again = await syncContacts(store, book, state);
    expect(again.report).toMatchObject({ added: 0, addedOnPhone: 0, updated: 0, updatedOnPhone: 0 });
    const third = await syncContacts(store, book, again.state);
    expect(third.report.unchanged).toBe(true);
    expect(book.calls.list).toBe(listed + 1);
  });

  it("Änderungen laufen in beide Richtungen, Feld für Feld; gleiches Feld: das Handy gewinnt", async () => {
    const store = fresh();
    const book = new FakeBook();
    const anna = book.add("anna", APPLE);
    let { state } = await syncContacts(store, book, { cards: {} });
    const id = person(store, "Anna Berger")!.id;

    // Based ändert die Rolle, das Handy die Nummer
    updateRecord(store, id, { title: "CEO" });
    book.edit(anna, (v) => v.replace("+43 660 1234567", "+43 660 999"));
    ({ state } = await syncContacts(store, book, state));
    expect(person(store, "Anna Berger")).toMatchObject({ title: "CEO", phone: "+43 660 999" });
    expect(cardFields(book.cards.get(anna)!.vcard)).toMatchObject({ title: "CEO", phone: "+43 660 999" });
    expect(book.cards.get(anna)!.vcard).toContain("item2.ADR");

    // beide ändern die E-Mail: Handy gewinnt
    updateRecord(store, id, { email: "based@berger.at" });
    book.edit(anna, (v) => v.replace("anna@berger.at", "phone@berger.at"));
    ({ state } = await syncContacts(store, book, state));
    expect(person(store, "Anna Berger")!.email).toBe("phone@berger.at");
    expect(cardFields(book.cards.get(anna)!.vcard).email).toBe("phone@berger.at");

    // nichts mehr zu tun
    const r = await syncContacts(store, book, state);
    expect(r.report).toMatchObject({ updated: 0, updatedOnPhone: 0 });
  });

  it("Löschen: am Handy → in Based archiviert; in Based archiviert → Karte gelöscht", async () => {
    const store = fresh();
    const book = new FakeBook();
    const anna = book.add("anna", APPLE);
    const jane = createContact(store, { name: "Jane Doe", phone: "+1 555 0100" }).id;
    for (let i = 0; i < 6; i++) book.add(`p${i}`, newCard(`p${i}`, { name: `Person ${i}`, phone: `+43 1 00${i}`, email: "", company: "", title: "" }));
    let { state } = await syncContacts(store, book, { cards: {} });
    expect(Object.keys(state.cards)).toHaveLength(8);

    book.cards.delete(anna);
    updateRecord(store, jane, { archived: true });
    const r = await syncContacts(store, book, state);
    state = r.state;
    expect(r.report).toMatchObject({ archived: 1, deletedOnPhone: 1 });
    expect(allPeople(store).find((p) => p.name === "Anna Berger")?.archived).toBe(true);
    expect([...book.cards.values()].some((c) => c.vcard.includes("Jane Doe"))).toBe(false);
    expect(Object.keys(state.cards)).toHaveLength(6);
  });

  it("hält viele Löschungen auf einmal zurück, bis sie bestätigt sind", async () => {
    const store = fresh();
    const book = new FakeBook();
    for (let i = 0; i < 12; i++) book.add(`p${i}`, newCard(`p${i}`, { name: `Person ${i}`, phone: `+43 1 00${i}`, email: "", company: "", title: "" }));
    let { state } = await syncContacts(store, book, { cards: {} });
    book.cards.clear();
    book.version += 1;
    const r = await syncContacts(store, book, state);
    expect(r.report.held).toEqual({ inBased: 12, onPhone: 0 });
    expect(allPeople(store).filter((p) => !p.archived)).toHaveLength(12);
    state = r.state;
    const ok = await syncContacts(store, book, state, { allowDeletes: true });
    expect(ok.report.archived).toBe(12);
    expect(allPeople(store).filter((p) => !p.archived)).toHaveLength(0);
  });

  it("eine Karte, die sich zwischendurch ändert (412), holt der nächste Lauf", async () => {
    const store = fresh();
    const book = new FakeBook();
    const anna = book.add("anna", APPLE);
    let { state } = await syncContacts(store, book, { cards: {} });
    const id = person(store, "Anna Berger")!.id;
    updateRecord(store, id, { title: "CEO" });
    const put = book.put.bind(book);
    let once = true;
    book.put = async (href, vcard, etag) => {
      if (once) { once = false; book.edit(anna, (v) => v.replace("FN:Anna Berger", "FN:Anna Berger")); }
      return put(href, vcard, etag);
    };
    ({ state } = await syncContacts(store, book, state));
    expect(cardFields(book.cards.get(anna)!.vcard).title).toBe("");
    ({ state } = await syncContacts(store, book, state));
    expect(cardFields(book.cards.get(anna)!.vcard).title).toBe("CEO");
    expect(isTrashed(store, id)).toBe(false);
  });
});

export type { ContactsSyncState };
