// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, describe, expect, it } from "vitest";
import { createContact, updateRecord } from "@based/brain/crm";
import { CardDav, carddavPassword, vcardOf } from "../src/carddav.js";
import { auth, get, startApp, TOKEN } from "./helpers.js";

// Telefonregister fürs iPhone: Personen als CardDAV-Adressbuch (nur Lesen, nur im Tailnet, eigenes Passwort).
let apps: { close: () => Promise<void> }[] = [];
afterEach(async () => { for (const a of apps) await a.close(); apps = []; });

const basic = (pass: string) => ({ Authorization: "Basic " + Buffer.from(`based:${pass}`).toString("base64") });
const dav = (url: string, method: string, headers: Record<string, string>, body = "") => fetch(url, { method, headers: { "Content-Type": "application/xml", ...headers }, ...(body ? { body } : {}) });

describe("CardDAV phone directory", () => {
  it("serves people with a phone or email as vCards, read-only, with its own password", async () => {
    const app = await startApp({ shareURL: "https://box.ts.net:8443" });
    apps.push(app);
    const store = app.sync.store;
    const anna = createContact(store, { name: "Anna Berger", email: "anna@berger.at", phone: "+43 660 1234567" }).id;
    createContact(store, { name: "No Number" });
    const pass = carddavPassword(TOKEN);
    expect(pass).not.toBe(TOKEN);

    // Einrichtung über die App (Besitzer)
    const setup = await get(`${app.url}/contacts/v1/phone`);
    expect(setup.headers.get("cache-control")).toContain("no-store");
    expect((await dav(`${app.url}/carddav/principal/`, "PROPFIND", basic(pass), "<!DOCTYPE propfind><propfind/>")).status).toBe(400);
    expect(setup.body).toMatchObject({ username: "based", password: pass, people: 1 });
    const profile = await fetch(String(setup.body!.profile));
    expect(profile.headers.get("content-type")).toBe("application/x-apple-aspen-config");
    expect(await profile.text()).toContain("<string>com.apple.carddav.account</string>");
    expect((await fetch(`${app.url}/contacts/v1/profile/wrong.mobileconfig`)).status).toBe(404);

    // Entdeckung wie iOS
    expect((await fetch(`${app.url}/.well-known/carddav`, { method: "PROPFIND", redirect: "manual" })).status).toBe(301);
    expect((await dav(`${app.url}/carddav/principal/`, "PROPFIND", {})).status).toBe(401);
    expect((await dav(`${app.url}/carddav/principal/`, "PROPFIND", { Authorization: `Bearer ${TOKEN}` })).status).toBe(401);
    const principal = await (await dav(`${app.url}/carddav/principal/`, "PROPFIND", { ...basic(pass), Depth: "0" })).text();
    expect(principal).toContain("<card:addressbook-home-set><d:href>/carddav/books/</d:href>");
    const home = await (await dav(`${app.url}/carddav/books/`, "PROPFIND", { ...basic(pass), Depth: "1" })).text();
    expect(home).toContain("<card:addressbook/>");
    const list = await (await dav(`${app.url}/carddav/books/people/`, "PROPFIND", { ...basic(pass), Depth: "1" })).text();
    expect(list).toContain(`/carddav/books/people/${anna}.vcf`);
    expect(list.match(/\.vcf/g)?.length).toBe(1);
    const ctag = /<cs:getctag>([^<]+)</.exec(list)![1];

    const multi = await (await dav(`${app.url}/carddav/books/people/`, "REPORT", basic(pass),
      `<card:addressbook-multiget xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav"><d:prop><d:getetag/><card:address-data/></d:prop><d:href>/carddav/books/people/${anna}.vcf</d:href></card:addressbook-multiget>`)).text();
    expect(multi).toContain("TEL;TYPE=CELL:+43 660 1234567");
    const card = await fetch(`${app.url}/carddav/books/people/${anna}.vcf`, { headers: basic(pass) });
    expect(card.headers.get("cache-control")).toContain("no-store");
    expect(await card.text()).toContain("FN:Anna Berger");
    expect((await fetch(`${app.url}/carddav/books/people/${anna}.vcf`, { method: "PUT", headers: basic(pass), body: "x" })).status).toBe(403);

    // Änderung → neuer CTag (iOS holt nach)
    createContact(store, { name: "Max Huber", phone: "+43 664 7654321" });
    const after = await (await dav(`${app.url}/carddav/books/people/`, "PROPFIND", { ...basic(pass), Depth: "0" })).text();
    expect(/<cs:getctag>([^<]+)</.exec(after)![1]).not.toBe(ctag);
    void auth;
  });

  it("is not reachable through the public share gate", async () => {
    const app = await startApp();
    apps.push(app);
    const gate = await app.listenPublic(0);
    const r = await dav(`http://127.0.0.1:${gate.port}/carddav/principal/`, "PROPFIND", basic(carddavPassword(TOKEN)));
    expect(r.status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${gate.port}/contacts/v1/profile/${carddavPassword(TOKEN)}.mobileconfig`)).status).toBe(404);
  });

  it("builds the cards once per change, not once per request", async () => {
    const app = await startApp();
    apps.push(app);
    const store = app.sync.store, id = createContact(store, { name: "Anna", phone: "+43 660 1" }).id;
    const book = new CardDav({ store: () => store, ownerToken: TOKEN, guard: undefined as never });
    const first = book.cards();
    expect(book.cards()).toBe(first);
    updateRecord(store, id, { phone: "+43 660 2" });
    expect(book.cards()[0]!.vcard).toContain("TEL;TYPE=CELL:+43 660 2");
    updateRecord(store, id, { archived: true });
    expect(book.cards()).toHaveLength(0);
  });

  it("escapes vCard text", () => {
    expect(vcardOf({ id: "1", name: "Doe; John, Jr.", archived: false, companyName: "A\\B" })).toContain("FN:Doe\\; John\\, Jr.");
  });
});
