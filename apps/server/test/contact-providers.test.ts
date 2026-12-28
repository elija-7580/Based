// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kontakte bei Outlook (Microsoft Graph, Anmeldung mit Code) und bei jedem CardDAV-Server (Nextcloud, Fastmail …).
// Kein echtes Konto: die Antworten der Anbieter stehen hier fest.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import type { CalDavFetch } from "@based/brain/calendar";
import { allPeople, createContact, newCard, updateRecord } from "@based/brain/crm";
import { CalDavAccounts } from "../src/caldav.js";
import { davStarts } from "../src/contact-sources.js";
import { ContactsSync } from "../src/contacts-sync.js";
import { silentLogger } from "../src/log.js";
import { MicrosoftContactsBook } from "../src/microsoft-contacts.js";
import { get, post, startApp } from "./helpers.js";

const CLIENT = "11111111-2222-4333-8444-555555555555";
const idToken = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;
const ada = { id: "AAA=", changeKey: "one", displayName: "Ada Jones", givenName: "Ada", surname: "Jones", emailAddresses: [{ address: "Ada@example.org", name: "Ada" }, { address: "ada@home.test", name: "Ada" }],
  mobilePhone: null, businessPhones: ["10000001", "10000002"], homePhones: [], companyName: "Acme", jobTitle: null };

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "based-contact-providers-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const store = () => new WorkspaceStore({ node: "me", persistence: new MemoryPersistence() });

describe("Outlook-Anmeldung mit Code", () => {
  it("wartet auf den Code, startet angehalten, speichert nur verschlüsselt und merkt sich das erneuerte Token", async () => {
    let clock = 1_000_000, polls = 0;
    const refreshed: string[] = [];
    const contacts: (typeof ada)[] = [ada];
    const request: typeof fetch = async (input, init) => {
      const u = new URL(String(input));
      expect(init?.redirect).toBe("error");
      if (u.hostname === "graph.microsoft.com") {
        expect(init?.headers).toMatchObject({ Authorization: "Bearer private-access" });
        return Response.json({ value: contacts, "@odata.count": contacts.length });
      }
      expect(u.origin).toBe("https://login.microsoftonline.com");
      const q = new URLSearchParams(String(init?.body));
      expect(q.get("client_id")).toBe(CLIENT);
      expect(q.has("client_secret")).toBe(false);
      if (u.pathname.endsWith("/devicecode")) {
        expect(q.get("scope")).toContain("https://graph.microsoft.com/Contacts.ReadWrite");
        return Response.json({ user_code: "ABCD1234", device_code: "private-device", verification_uri: "https://www.microsoft.com/link", interval: 5, expires_in: 900 });
      }
      if (q.get("grant_type") === "refresh_token") {
        refreshed.push(q.get("refresh_token")!);
        return Response.json({ access_token: "private-access", refresh_token: `private-refresh-${refreshed.length + 1}` });
      }
      expect(q.get("device_code")).toBe("private-device");
      if (++polls < 3) return Response.json({ error: polls === 1 ? "authorization_pending" : "slow_down" }, { status: 400 });
      return Response.json({ access_token: "a", refresh_token: "private-refresh-1", scope: "openid Contacts.ReadWrite", id_token: idToken({ preferred_username: "you@outlook.com" }) });
    };
    const s = store(), file = join(dir, "t.contacts.json");
    const open = () => new ContactsSync({ store: () => s, caldav: new CalDavAccounts(), googleFetch: request, log: silentLogger, file, now: () => clock });
    const sync = open();
    await expect(sync.sources.beginMicrosoft("nonsense")).rejects.toThrow(/client\) ID/);
    const start = await sync.sources.beginMicrosoft(CLIENT);
    expect(start).toMatchObject({ code: "ABCD1234", url: "https://www.microsoft.com/link", intervalMs: 5000 });
    expect(JSON.stringify(start)).not.toContain("private-device");
    expect(await sync.sources.finishMicrosoft(start.state)).toEqual({ pending: true });
    // Zu früh gefragt: Based fragt Microsoft nicht öfter, als es erlaubt.
    expect(await sync.sources.finishMicrosoft(start.state)).toEqual({ pending: true });
    expect(polls).toBe(1);
    clock += 5000;
    expect(await sync.sources.finishMicrosoft(start.state)).toEqual({ pending: true });
    clock += 5000;
    expect(await sync.sources.finishMicrosoft(start.state), "slow_down verlängert den Abstand").toEqual({ pending: true });
    expect(polls).toBe(2);
    clock += 5000;
    const done = await sync.sources.finishMicrosoft(start.state);
    if ("pending" in done) throw new Error("still pending");
    const added = sync.register(done);
    expect(added).toMatchObject({ provider: "microsoft", name: "Outlook Contacts", user: "you@outlook.com", enabled: false });
    await expect(sync.sources.finishMicrosoft(start.state)).rejects.toThrow(/expired/);
    expect(await sync.setEnabled(added.id, true)).toMatchObject({ enabled: true, linked: 1 });
    expect(allPeople(s)[0]).toMatchObject({ name: "Ada Jones", email: "ada@example.org", phone: "10000001", companyName: "Acme" });
    await open().run(added.id);
    expect(refreshed).toEqual(["private-refresh-1", "private-refresh-2"]);
    expect(readFileSync(file, "utf8")).not.toMatch(/private-/);
  });

  it("abgelehnt oder falsch eingestellt: der Grund steht da, und der Versuch ist vorbei", async () => {
    let answer = "authorization_declined";
    const sync = new ContactsSync({ store, caldav: new CalDavAccounts(), log: silentLogger, file: join(dir, "t.json"), googleFetch: async (input) => String(input).endsWith("devicecode")
      ? Response.json({ user_code: "A", device_code: "b", verification_uri: "https://microsoft.com/devicelogin" }) : Response.json({ error: answer }, { status: 400 }) });
    const one = await sync.sources.beginMicrosoft(CLIENT);
    await expect(sync.sources.finishMicrosoft(one.state)).rejects.toThrow(/cancelled/);
    await expect(sync.sources.finishMicrosoft(one.state)).rejects.toThrow(/expired/);
    answer = "invalid_client";
    await expect(sync.sources.finishMicrosoft((await sync.sources.beginMicrosoft(CLIENT)).state)).rejects.toThrow(/public client flows/);
  });

  it("nur der Besitzer; ein hinterlegter Client erspart die Eingabe", async () => {
    const before = process.env.BASED_MICROSOFT_CLIENT_ID;
    delete process.env.BASED_MICROSOFT_CLIENT_ID;
    const app = await startApp();
    try {
      const at = `${app.url}/contacts/v1/sources/`;
      expect((await get(at + "microsoft/client")).body).toEqual({ configured: false });
      expect((await get(at + "microsoft/client", {})).status).toBe(401);
      expect((await post(at + "microsoft/start", {})).body).toMatchObject({ error: "Enter the application (client) ID of your Microsoft app." });
      expect((await post(at + "carddav", { provider: "constructor", user: "a@b.co", password: "x" })).status).toBe(400);
      process.env.BASED_MICROSOFT_CLIENT_ID = CLIENT;
      expect((await get(at + "microsoft/client")).body).toEqual({ configured: true });
    } finally {
      if (before === undefined) delete process.env.BASED_MICROSOFT_CLIENT_ID; else process.env.BASED_MICROSOFT_CLIENT_ID = before;
      await app.close();
    }
  });
});

describe("Outlook-Kontakte lesen und schreiben", () => {
  const book = (answers: ((url: URL, init: RequestInit) => Response)[]) => {
    const seen: { url: URL; method: string; body: unknown }[] = [];
    const b = new MicrosoftContactsBook("token", async (input, init) => {
      const url = new URL(String(input));
      seen.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      expect(new Headers(init?.headers).get("prefer")).toBe('IdType="ImmutableId"');
      return answers.shift()!(url, init!);
    });
    return { b, seen };
  };
  const list = () => Response.json({ value: [ada], "@odata.count": 1 });

  it("folgt allen Seiten; weitere Adressen und Nummern bleiben, nur Geändertes geht hinaus", async () => {
    const next = "https://graph.microsoft.com/v1.0/me/contacts?$skip=1";
    const { b, seen } = book([
      () => Response.json({ value: [ada], "@odata.count": 2, "@odata.nextLink": next }),
      () => Response.json({ value: [{ ...ada, id: "BBB" }], "@odata.count": 2 }),
      () => Response.json(ada), () => Response.json({ ...ada, changeKey: "two" }),
      () => Response.json({ ...ada, id: "CCC" }),
    ]);
    expect(await b.list()).toEqual([{ href: "AAA=", etag: "one" }, { href: "BBB", etag: "one" }]);
    const card = (await b.fetch(["AAA="]))[0]!;
    expect(await b.put(card.href, card.vcard.replace("10000001", "12345678").replace(/ada@example\.org/gi, "new@example.org"), card.etag)).toBe("two");
    expect(seen[3]).toMatchObject({ method: "PATCH", body: { businessPhones: ["12345678", "10000002"], emailAddresses: [{ address: "new@example.org" }, { address: "ada@home.test" }] } });
    expect(Object.keys(seen[3]!.body as object).sort()).toEqual(["businessPhones", "emailAddresses"]);
    expect(seen[3]!.url.pathname).toContain("AAA%3D");
    await b.create("row", newCard("row", { name: "Mei Lin Chen", email: "", phone: "1", company: "", title: "" }));
    expect(seen[4]!.body).toEqual({ displayName: "Mei Lin Chen", givenName: "Mei Lin", surname: "Chen", mobilePhone: "1" });
  });

  it("inzwischen in Outlook geändert: nichts wird überschrieben oder gelöscht", async () => {
    const { b, seen } = book([list, () => Response.json({ ...ada, changeKey: "newer" }), () => Response.json({ ...ada, changeKey: "newer" })]);
    await b.list();
    const card = (await b.fetch(["AAA="]))[0]!;
    await expect(b.put(card.href, card.vcard, card.etag)).rejects.toThrow(/changed/);
    await expect(b.delete(card.href, card.etag)).rejects.toThrow(/changed/);
    expect(seen.every((x) => x.method === "GET")).toBe(true);
  });

  it("eine halbe Liste gilt nie als gelöscht, und das Token geht an keine andere Adresse", async () => {
    await expect(book([() => Response.json({ value: [ada], "@odata.count": 2 })]).b.list()).rejects.toThrow(/Incomplete/);
    await expect(book([() => Response.json({})]).b.list()).rejects.toThrow(/Incomplete/);
    const other = book([() => Response.json({ value: [ada], "@odata.nextLink": "https://evil.test/x" })]);
    await expect(other.b.list()).rejects.toThrow(/Incomplete/);
    expect(other.seen).toHaveLength(1);
  });
});

describe("Eigener CardDAV-Server", () => {
  const xml = (props: string, href = "/") => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav"><d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`;
  const cloud = (seen: string[], at = "/remote.php/dav/"): CalDavFetch => async (url, init) => {
    const u = new URL(url);
    seen.push(u.pathname);
    const res = (status: number, body = "") => ({ status, headers: new Headers(), text: async () => body });
    if (!String((init.headers as Record<string, string>).Authorization).endsWith(btoa("ann:right"))) return res(401);
    if (u.pathname === at) return res(207, xml("<d:current-user-principal><d:href>/p/ann/</d:href></d:current-user-principal>"));
    if (u.pathname === "/p/ann/") return res(207, xml("<card:addressbook-home-set><d:href>/books/ann/</d:href></card:addressbook-home-set>"));
    if (u.pathname === "/books/ann/") return res(207, xml("<d:displayname>Private</d:displayname><d:resourcetype><d:collection/><card:addressbook/></d:resourcetype>", "/books/ann/private/"));
    return res(404);
  };
  const open = (fetch: CalDavFetch) => new ContactsSync({ store, caldav: new CalDavAccounts(), fetch, log: silentLogger, file: join(dir, "t.contacts.json") });

  it("der Rechnername genügt: Based findet das Adressbuch von Nextcloud selbst", async () => {
    const seen: string[] = [], sync = open(cloud(seen));
    const r = await sync.sources.addDav("carddav", "ann", "right", undefined, "cloud.example.org");
    if ("choices" in r) throw new Error("one book expected");
    expect(seen.slice(0, 2)).toEqual(["/.well-known/carddav", "/remote.php/dav/"]);
    expect(r.source).toMatchObject({ provider: "carddav", server: "https://cloud.example.org/remote.php/dav/" });
    expect(sync.register(r)).toMatchObject({ name: "Contacts (cloud.example.org)", user: "ann", book: "Private", enabled: false });
    expect(readFileSync(join(dir, "t.contacts.json"), "utf8")).not.toContain("right");
    const b = await sync.sources.addDav("carddav", "ann", "right", undefined, "https://other.example.org");
    expect("id" in b && b.id !== r.id, "gleicher Name auf zwei Servern: zwei Konten").toBe(true);
  });

  it("falsches Passwort: ein Versuch, dann Schluss; sonst sagt der Fehler, was fehlt", async () => {
    const seen: string[] = [], sync = open(cloud(seen));
    await expect(sync.sources.addDav("carddav", "ann", "wrong", undefined, "cloud.example.org")).rejects.toThrow(/name or password/);
    expect(seen).toHaveLength(1);
    await expect(open(cloud([], "/nowhere")).sources.addDav("carddav", "ann", "right", undefined, "cloud.example.org")).rejects.toThrow(/Copy the CardDAV address/);
    await expect(sync.sources.addDav("carddav", "ann", "right", undefined, "http://cloud.example.org")).rejects.toThrow(/https/);
  });

  it("das Passwort geht nur an den eingetragenen Server", async () => {
    const seen: string[] = [];
    const sync = open(async (url) => { seen.push(new URL(url).host); return { status: 207, headers: new Headers(), text: async () => xml("<d:current-user-principal><d:href>https://evil.test/p/</d:href></d:current-user-principal>") }; });
    await expect(sync.sources.addDav("carddav", "ann", "right", undefined, "https://cloud.example.org/dav/")).rejects.toThrow();
    expect(new Set(seen)).toEqual(new Set(["cloud.example.org"]));
  });

  it("Adressen: mit Pfad genau diese, ohne Pfad die üblichen Orte", () => {
    expect(davStarts("https://dav.example.org/addressbooks/ann/")).toEqual(["https://dav.example.org/addressbooks/ann/"]);
    expect(davStarts(" cloud.example.org:8443 ")).toEqual(["https://cloud.example.org:8443/.well-known/carddav", "https://cloud.example.org:8443/remote.php/dav/", "https://cloud.example.org:8443/"]);
    for (const bad of ["", "ftp://x.test", "https://a:b@x.test"]) expect(() => davStarts(bad), bad).toThrow(/https/);
  });
});

it("ein in Based geänderter Kontakt geht zu Outlook zurück, ein neuer kommt dort an", async () => {
  const s = store();
  let current = { ...ada };
  const writes: { method: string; body: Record<string, unknown> }[] = [];
  const request: typeof fetch = async (input, init) => {
    const u = new URL(String(input));
    if (u.pathname.endsWith("/devicecode")) return Response.json({ user_code: "A", device_code: "b", verification_uri: "https://microsoft.com/devicelogin" });
    if (u.pathname.endsWith("/token")) return Response.json({ access_token: "t", refresh_token: "r", id_token: idToken({ email: "you@outlook.com" }) });
    if (init?.method === "PATCH") { const body = JSON.parse(String(init.body)); writes.push({ method: "PATCH", body }); current = { ...current, ...body, changeKey: "two" }; return Response.json(current); }
    if (init?.method === "POST") { const body = JSON.parse(String(init.body)); writes.push({ method: "POST", body }); return Response.json({ ...body, id: "NEW", changeKey: "n" }); }
    return Response.json(u.pathname.endsWith("/contacts") ? { value: [current] } : current);
  };
  const sync = new ContactsSync({ store: () => s, caldav: new CalDavAccounts(), googleFetch: request, log: silentLogger, file: join(dir, "t.json") });
  const done = await sync.sources.finishMicrosoft((await sync.sources.beginMicrosoft(CLIENT)).state);
  if ("pending" in done) throw new Error("pending");
  const { id } = sync.register(done);
  await sync.setEnabled(id, true);
  updateRecord(s, allPeople(s)[0]!.id, { title: "Engineer" });
  createContact(s, { name: "Mei Chen", email: "mei@example.org" });
  await sync.run(id);
  expect(sync.status()[0]!.error).toBeUndefined();
  expect(writes).toEqual([
    { method: "PATCH", body: { jobTitle: "Engineer" } },
    { method: "POST", body: expect.objectContaining({ displayName: "Mei Chen" }) },
  ]);
});
