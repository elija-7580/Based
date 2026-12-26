// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, describe, expect, it, vi } from "vitest";
import { nodeFetch } from "../src/contacts-sync.js";
import type { CalDavFetch } from "@based/brain/calendar";
import { allPeople, cardFields, createContact } from "@based/brain/crm";
import { auth, get, post, startApp } from "./helpers.js";

// Kontakte-Abgleich mit dem Handy in beide Richtungen: der Server spricht CardDAV mit iCloud (hier eine Attrappe, die
// wie iCloud antwortet: Principal auf contacts.icloud.com, Adressbuch auf einem anderen Host, CTag, ETags, multiget).
let apps: { close: () => Promise<void> }[] = [];
afterEach(async () => { for (const a of apps) await a.close(); apps = []; });

const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "&#13;");
const ms = (inner: string) => `<?xml version="1.0" encoding="UTF-8"?><multistatus xmlns="DAV:" xmlns:CS="http://calendarserver.org/ns/" xmlns:C="urn:ietf:params:xml:ns:carddav">${inner}</multistatus>`;
const resp = (href: string, props: string) => `<response><href>${href}</href><propstat><prop>${props}</prop><status>HTTP/1.1 200 OK</status></propstat></response>`;

function fakeICloud() {
  const BOOK = "/123/carddavhome/card/";
  const cards = new Map<string, { vcard: string; etag: string }>();
  let n = 0;
  const etag = () => `"x${++n}"`;
  const put = (name: string, vcard: string) => { cards.set(BOOK + name, { vcard, etag: etag() }); };
  const fetch: CalDavFetch = async (url, init) => {
    const u = new URL(url);
    const body = init.body ?? "";
    const reply = (status: number, text = "", headers: Record<string, string> = {}) => ({ status, headers: { get: (k: string) => headers[k.toLowerCase()] ?? null }, text: async () => text });
    if (init.headers.Authorization !== "Basic " + Buffer.from("carddav@example.org:app-pass").toString("base64")) return reply(401);
    if (init.method === "PROPFIND") {
      if (body.includes("current-user-principal") && !body.includes("home-set")) return reply(207, ms(resp(u.pathname, `<current-user-principal><href>/123/principal/</href></current-user-principal>`)));
      if (body.includes("calendar-home-set")) return reply(207, ms(resp(u.pathname, `<C:calendar-home-set xmlns:C="urn:ietf:params:xml:ns:caldav"><href>/123/calendars/</href></C:calendar-home-set>`)));
      if (body.includes("addressbook-home-set")) return reply(207, ms(resp(u.pathname, `<C:addressbook-home-set><href>https://p42-contacts.icloud.com:443/123/carddavhome/</href></C:addressbook-home-set>`)));
      if (u.pathname === "/123/calendars/") return reply(207, ms(resp("/123/calendars/home/", `<resourcetype><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype><displayname>Home</displayname>`)));
      if (u.pathname === "/123/carddavhome/") return reply(207, ms(resp("/123/carddavhome/", `<resourcetype><collection/></resourcetype>`) + resp(BOOK, `<resourcetype><collection/><C:addressbook/></resourcetype><displayname>card</displayname>`)));
      if (u.pathname === BOOK && init.headers.Depth === "0") return reply(207, ms(resp(BOOK, `<CS:getctag>ctag-${n}</CS:getctag>`)));
      if (u.pathname === BOOK) return reply(207, ms(resp(BOOK, `<resourcetype><collection/><C:addressbook/></resourcetype>`) + [...cards].map(([h, c]) => resp(h, `<getetag>${xmlEsc(c.etag)}</getetag><resourcetype/>`)).join("")));
    }
    if (init.method === "REPORT" && u.pathname === BOOK) {
      const hrefs = [...body.matchAll(/<d:href>([^<]+)<\/d:href>/g)].map((m) => m[1]!);
      return reply(207, ms(hrefs.flatMap((h) => { const c = cards.get(h); return c ? [resp(h, `<getetag>${xmlEsc(c.etag)}</getetag><C:address-data>${xmlEsc(c.vcard)}</C:address-data>`)] : []; }).join("")));
    }
    if (init.method === "PUT" && u.pathname.startsWith(BOOK)) {
      const c = cards.get(u.pathname);
      if (init.headers["If-None-Match"] === "*" && c) return reply(412);
      if (init.headers["If-Match"] && c?.etag !== init.headers["If-Match"]) return reply(412);
      const e = etag();
      cards.set(u.pathname, { vcard: body, etag: e });
      return reply(c ? 204 : 201, "", { etag: e });
    }
    if (init.method === "DELETE" && cards.delete(u.pathname)) { n += 1; return reply(204); }
    return reply(404);
  };
  return { fetch, cards, put, BOOK };
}

describe("contacts sync with iCloud", () => {
  it("brings phone contacts into Based and Based people onto the phone, both ways", async () => {
    const cloud = fakeICloud();
    cloud.put("mama.vcf", "BEGIN:VCARD\r\nVERSION:3.0\r\nN:;Mama;;;\r\nFN:Mama\r\nTEL;type=CELL:+43 664 111\r\nPHOTO;ENCODING=b:AAAA\r\nUID:m\r\nEND:VCARD\r\n");
    const app = await startApp({ caldav: { fetch: cloud.fetch } });
    apps.push(app);
    createContact(app.sync.store, { name: "Jane Doe", email: "jane@acme.com", phone: "+1 555 0100" });

    // Konto wie unter Connections (iCloud: Mail und Kalender; hier nur Kalender)
    const acc = await app.caldav.add({ name: "iCloud", server: "https://caldav.icloud.com/", user: "carddav@example.org", password: "app-pass" });
    const off = await (await fetch(`${app.url}/contacts/v1/sync`, { headers: auth })).json() as { accounts: Array<{ id: string; enabled: boolean }> };
    expect(off.accounts).toEqual([expect.objectContaining({ id: acc.account.id, enabled: false })]);

    const on = await fetch(`${app.url}/contacts/v1/sync/${acc.account.id}`, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ enabled: true }) });
    const status = await on.json() as { enabled: boolean; book: string; linked: number; report: { added: number; addedOnPhone: number }; error?: string };
    expect(status).toMatchObject({ enabled: true, book: "card", linked: 2, report: { added: 1, addedOnPhone: 1 } });
    expect(status.error).toBeUndefined();
    expect(allPeople(app.sync.store).find((p) => p.name === "Mama")).toMatchObject({ phone: "+43 664 111" });
    const jane = [...cloud.cards.values()].find((c) => c.vcard.includes("Jane Doe"))!;
    expect(cardFields(jane.vcard)).toMatchObject({ phone: "+1 555 0100", email: "jane@acme.com" });

    // Handy ändert Mamas Nummer → Based; Foto bleibt
    const mama = cloud.cards.get(cloud.BOOK + "mama.vcf")!;
    cloud.cards.set(cloud.BOOK + "mama.vcf", { vcard: mama.vcard.replace("+43 664 111", "+43 664 222"), etag: '"changed"' });
    const ran = await (await fetch(`${app.url}/contacts/v1/sync/${acc.account.id}/run`, { method: "POST", headers: auth })).json() as { report: { updated: number } };
    expect(ran.report.updated).toBe(1);
    expect(allPeople(app.sync.store).find((p) => p.name === "Mama")!.phone).toBe("+43 664 222");
    expect(cloud.cards.get(cloud.BOOK + "mama.vcf")!.vcard).toContain("PHOTO;ENCODING=b:AAAA");

    // falsches Passwort: Fehler im Status, kein Absturz
    expect((await fetch(`${app.url}/contacts/v1/sync/nope`, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ enabled: true }) })).status).toBe(404);
    expect((await fetch(`${app.url}/contacts/v1/sync`)).status).toBe(401);
  });
});

describe("Contacts-only CardDAV sources", () => {
  it.each(["icloud", "infomaniak"])("connects %s separately, pauses at setup and safely disconnects", async (provider) => {
    const cloud = fakeICloud();
    cloud.put("first.vcf", "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Emma\r\nTEL:+1 202 555 0100\r\nUID:first\r\nEND:VCARD\r\n");
    const dav: CalDavFetch = async (url, init) => {
      const host = new URL(url).host;
      if (provider === "infomaniak") expect(host).toBe("sync.infomaniak.com");
      else expect(host).toMatch(/contacts\.icloud\.com/);
      const response = await cloud.fetch(url, init);
      return provider === "icloud" ? response : { ...response,
        text: async () => (await response.text()).replace("p42-contacts.icloud.com:443", "sync.infomaniak.com") };
    };
    const app = await startApp({ caldav: { fetch: dav } });
    apps.push(app);
    const path = app.url + "/contacts/v1";
    const enrollment = { provider, user: "carddav@example.org", password: "app-pass" };
    expect((await post(path + "/sources/carddav", enrollment, {})).status).toBe(401);
    const { body } = await post(path + "/sources/carddav", enrollment);
    expect(body).toMatchObject({ provider, enabled: false, linked: 0 });
    expect(JSON.stringify(body)).not.toContain("app-pass");
    expect(app.caldav.accounts()).toHaveLength(0);
    const id = body!.id as string;
    const enabled = await fetch(path + "/sync/" + id, { headers: auth, method: "PUT", body: JSON.stringify({ enabled: true }) });
    expect(await enabled.json()).toMatchObject({ enabled: true, linked: 1 });
    expect(allPeople(app.sync.store)[0]?.name).toBe("Emma");
    expect((await fetch(path + "/sources/" + id, { method: "DELETE", headers: auth })).ok).toBe(true);
    expect((await get(path + "/sync")).body).toEqual({ accounts: [] });
    expect(allPeople(app.sync.store)[0]?.name).toBe("Emma");
  });
});

it("reads only so much of an address book's answer", async () => {
  let sent = 0;
  vi.stubGlobal("fetch", async () => new Response(new ReadableStream({ pull(c) { if (++sent > 200) c.close(); else c.enqueue(new Uint8Array(1 << 20)); } })));
  try {
    const res = await nodeFetch("https://dav.example/", { method: "REPORT", headers: {} });
    await expect(res.text()).rejects.toThrow("too large");
    expect(sent).toBeLessThan(80);
  } finally { vi.unstubAllGlobals(); }
});
