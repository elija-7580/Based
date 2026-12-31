// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Google Calendar mit der Google-Anmeldung des Servers (Abnahme 22.12.2026): der echte Server gegen ein nachgestelltes
// Google (test/google-fake.ts) – Token-Endpunkt, Kontoauskunft und ein CalDAV-Server, der nur Bearer annimmt.
import { afterEach, describe, expect, it } from "vitest";
import type { CalDavFetch } from "@based/brain/calendar";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { consentCode, GOOGLE_FAKE_CLIENT, startGoogleFake } from "./google-fake.js";
import { auth, get, post, startApp } from "./helpers.js";

const EMAIL = "ann@gmail.com";
const MAIL = "https://mail.google.com/";
const CONTACTS = "https://www.googleapis.com/auth/contacts";
const CALENDAR = "https://www.googleapis.com/auth/calendar";
const client = { clientID: GOOGLE_FAKE_CLIENT.id, clientSecret: GOOGLE_FAKE_CLIENT.secret };
const HOUR = 3_600_000;

let closers: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of closers.reverse()) await close(); closers = []; });

async function setup() {
  const google = await startGoogleFake(EMAIL);
  const transport = new FakeMailTransport();
  transport.mailbox(EMAIL, "");
  // Daneben ein gewöhnliches Konto mit Passwort (ein leerer Kalender „Home“), für „eines geht nicht, das andere schon“.
  const ms = (b: string) => `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${b}</d:multistatus>`;
  const one = (href: string, prop: string) => ms(`<d:response><d:href>${href}</d:href><d:propstat><d:prop>${prop}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`);
  const plain: CalDavFetch = async (url, init) => {
    const r = (status: number, body = "") => ({ status, headers: { get: () => null }, text: async () => body });
    if (init.headers.Authorization !== `Basic ${btoa("ann@icloud.com:app-pw")}`) return r(401);
    const path = new URL(url).pathname;
    if (init.method === "PROPFIND" && path === "/") return r(207, one("/", "<d:current-user-principal><d:href>/p/</d:href></d:current-user-principal>"));
    if (init.method === "PROPFIND" && path === "/p/") return r(207, one("/p/", "<c:calendar-home-set><d:href>/h/</d:href></c:calendar-home-set>"));
    if (init.method === "PROPFIND" && path === "/h/") return r(207, one("/h/home/", "<d:displayname>Home</d:displayname><d:resourcetype><d:collection/><c:calendar/></d:resourcetype>"));
    return init.method === "REPORT" ? r(207, ms("")) : init.method === "PUT" ? r(201) : r(405);
  };
  const app = await startApp({ mail: { transport, googleFetch: google.oauthFetch }, caldav: { fetch: (url, init) => (url.startsWith("https://caldav.icloud.com/") ? plain(url, init) : google.caldavFetch(url, init)) } });
  closers.push(() => google.close(), () => app.close());
  const base = app.url + "/mail/v1/gmail/";
  /** Anmelden wie im Browser: start, Zustimmung bei „Google“ (hier: alles Verlangte, außer `deny`), finish. */
  const signIn = async (fields: object, deny: string[] = []) => {
    const start = await post(base + "start", { redirect: app.url + "/oauth/callback", ...fields });
    if (start.status !== 200) return { start, scopes: [] as string[], finish: start };
    const scopes = new URL(String(start.body?.url)).searchParams.get("scope")!.split(" ");
    const finish = await post(base + "finish", { state: start.body?.state, code: consentCode(EMAIL, scopes.filter((s) => !deny.includes(s)).join(" ")) });
    return { start, scopes, finish };
  };
  const now = Date.now();
  const window = `from=${now - 24 * HOUR}&to=${now + 3 * 24 * HOUR}&zone=Europe/Vienna`;
  const events = async () => {
    const res = await fetch(`${app.url}/calendar/v1/events?${window}`, { headers: auth });
    return { status: res.status, body: (await res.json()) as { error?: string; calendars?: Array<{ id: string; name: string; readOnly: boolean }>; events?: Array<{ title: string; ref?: string; etag?: string; calendar?: string }>; problems?: Array<{ account: string; message: string; signIn?: boolean }> } };
  };
  const tool = async (name: string, input: object, view = true) => (await post(app.url + "/calendar/v1/tool", { name, input, ...(view ? { view: true } : {}) })).body as { text: string; isError: boolean };
  return { google, app, base, signIn, events, tool, now };
}

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "+00:00");

describe("Google Calendar über die Google-Anmeldung des Servers", () => {
  it("liest, legt an, ändert und löscht über CalDAV mit Bearer; Agenten-Werkzeuge sehen das Konto nicht", async () => {
    const { google, app, base, signIn, events, tool, now } = await setup();
    google.addEvent({ name: "standup", title: "Weekly sync", startMs: now + 2 * HOUR, endMs: now + 3 * HOUR });
    google.addEvent({ calendar: "Family", name: "dinner", title: "Dinner with Ines", startMs: now + 26 * HOUR, endMs: now + 28 * HOUR });

    const signed = await signIn({ ...client, includeCalendar: true });
    expect(signed.scopes).toEqual(["openid", "email", MAIL, CALENDAR]);
    expect(signed.finish.status).toBe(200);
    expect(JSON.stringify(signed.finish.body)).not.toMatch(/fake-refresh|fake-client-secret|ya29/);
    const mailbox = (await app.mail.accounts())[0]!.id;
    expect((await post(base + "config", { accountID: mailbox })).body).toMatchObject({ calendarAvailable: true, includeCalendar: true });

    // Ein Konto in der Liste der Kalender – ohne Eintrag in der Datei der Passwort-Konten, ohne Kontakte-Abgleich.
    const listed = (await get(app.url + "/calendar/v1/accounts")).body?.accounts as Array<Record<string, unknown>>;
    expect(listed).toEqual([{ id: "google-" + mailbox, name: "Google Calendar", user: EMAIL, server: "https://apidata.googleusercontent.com/caldav/v2/ann%40gmail.com/user", auth: "google", mailbox }]);
    expect(app.caldav.accounts()).toEqual([]);
    expect((await get(app.url + "/contacts/v1/sync")).body?.accounts).toEqual([]);

    const first = await events();
    expect(first.status).toBe(200);
    expect(first.body.calendars!.map((c) => c.name)).toEqual([EMAIL, "Family", "Holidays in Austria"]);
    expect(first.body.events!.map((e) => `${e.title} [${e.calendar}]`)).toEqual([`Weekly sync [${EMAIL}]`, "Dinner with Ines [Family]"]);
    expect(first.body.problems).toBeUndefined();
    expect(google.requests.every((r) => r.auth === "Bearer")).toBe(true);

    // Anlegen: kommt am Hauptkalender an, ohne `If-None-Match` (Google kennt nur `If-Match`).
    const made = await tool("calendar_create_event", { title: "Lunch with Jonas", start: iso(now + 5 * HOUR), end: iso(now + 6 * HOUR) });
    expect(made).toMatchObject({ isError: false });
    expect(made.text).toMatch(new RegExp(`^Created "Lunch with Jonas" in ${EMAIL}\\.`));
    const lunch = google.event("Lunch with Jonas")!;
    expect(lunch.path).toMatch(/^\/caldav\/v2\/ann%40gmail\.com\/events\/.+\.ics$/);
    expect(google.requests.filter((r) => r.method === "PUT").at(-1)!.headers).toEqual({ "if-match": undefined, "if-none-match": undefined });

    // Ändern mit der gesehenen Fassung; eine fremde Änderung dazwischen wird nicht überschrieben.
    const seen = (await events()).body.events!.find((e) => e.title === "Lunch with Jonas")!;
    expect(google.editEvent("Lunch with Jonas", "Lunch with Jonas (moved by phone)")).toBe(true);
    const stale = await tool("calendar_update_event", { id: seen.ref, title: "Lunch", ifVersion: seen.etag });
    expect(stale).toMatchObject({ isError: true });
    expect(stale.text).toMatch(/changed in another app/);
    expect(google.event("Lunch with Jonas (moved by phone)")).toBeDefined();
    const again = (await events()).body.events!.find((e) => e.title === "Lunch with Jonas (moved by phone)")!;
    expect(await tool("calendar_update_event", { id: again.ref, title: "Lunch at noon", ifVersion: again.etag })).toMatchObject({ isError: false });
    expect(google.event("Lunch at noon")).toBeDefined();
    expect(google.requests.filter((r) => r.method === "PUT").at(-1)!.headers["if-match"]).toBe(again.etag);

    const last = (await events()).body.events!.find((e) => e.title === "Lunch at noon")!;
    expect(await tool("calendar_delete_event", { id: last.ref, ifVersion: last.etag })).toMatchObject({ isError: false, text: 'Deleted "Lunch at noon".' });
    expect(google.event("Lunch at noon")).toBeUndefined();

    // Ein abonnierter Kalender: Google meldet keine Rechte, das Schreiben scheitert mit einem Satz statt einem Code.
    const holidays = first.body.calendars!.find((c) => c.name === "Holidays in Austria")!;
    const refused = await tool("calendar_create_event", { calendar: holidays.id, title: "Not mine", start: iso(now + 7 * HOUR) });
    expect(refused).toMatchObject({ isError: true });
    expect(refused.text).toMatch(/may be read-only/);

    // Ohne `view` (Chat, Läufe, MCP-Clients): Google Calendar ist dort nicht zu erreichen, nur über Googles MCP-Server.
    const agent = await tool("calendar_find", {}, false);
    expect(agent.text).toMatch(/Google Calendar comes through its own connection/);
    expect((await tool("calendar_create_event", { title: "By an agent", start: iso(now + 8 * HOUR) }, false)).text).not.toMatch(/^Created/);
    expect(google.event("By an agent")).toBeUndefined();
    expect((await app.caldav.tools.call("calendar_list", {})).text).toMatch(/own connection/);
  });

  it("erneuert ein abgelaufenes Token und sagt nach widerrufener Zustimmung, dass neu angemeldet werden muss", async () => {
    const { google, app, signIn, events, tool, now } = await setup();
    google.addEvent({ name: "standup", title: "Weekly sync", startMs: now + 2 * HOUR, endMs: now + 3 * HOUR });
    expect((await signIn({ ...client, includeCalendar: true })).finish.status).toBe(200);
    expect((await events()).body.events).toHaveLength(1);
    const refreshes = () => google.tokenCalls.filter((c) => c.grant_type === "refresh_token").length;
    expect(refreshes()).toBe(0);

    // Google lehnt das gemerkte Token ab, obwohl es nach der Uhr des Servers noch gilt: einmal erneuern, wiederholen.
    google.expireAccess();
    const after = await events();
    expect(after.status).toBe(200);
    expect(after.body.events!.map((e) => e.title)).toEqual(["Weekly sync"]);
    expect(refreshes()).toBe(1);
    expect(await tool("calendar_create_event", { title: "After renewal", start: iso(now + 4 * HOUR) })).toMatchObject({ isError: false });
    expect(refreshes()).toBe(1);

    // Zustimmung im Google-Konto entzogen: ein Satz, der sagt, was zu tun ist – und `signIn` für den Knopf.
    google.revoke();
    const gone = await events();
    expect(gone.status).toBe(502);
    expect(gone.body.error).toBe("Google no longer lets Based use this calendar. Sign in again to bring it back.");
    const mailbox = (await app.mail.accounts())[0]!.id;
    expect(gone.body.problems).toEqual([{ account: "google-" + mailbox, message: gone.body.error, signIn: true }]);
    const write = await tool("calendar_create_event", { title: "Too late", start: iso(now + 4 * HOUR) });
    expect(write).toMatchObject({ isError: true });
    expect(write.text).toMatch(/Sign in again/);

    // Neu anmelden (dieselbe Zeile, kein zweites Konto): der Kalender ist wieder da.
    expect((await signIn({ accountID: mailbox, keep: true })).finish.status).toBe(200);
    expect(await app.mail.accounts()).toHaveLength(1);
    expect((await events()).body.events!.map((e) => e.title).sort()).toEqual(["After renewal", "Weekly sync"]);
  });

  it("ein Google-Konto, das nicht geht, hält ein anderes Kalender-Konto nicht auf (und umgekehrt die Buchung schon)", async () => {
    const { google, app, signIn, events, tool, now } = await setup();
    expect((await signIn({ ...client, includeCalendar: true })).finish.status).toBe(200);
    google.revoke();
    expect((await events()).status).toBe(502);
    // Ein zweites Konto mit Passwort: seine Kalender antworten weiter, der Grund für das andere steht dabei.
    expect((await post(app.url + "/calendar/v1/accounts", { server: "https://caldav.icloud.com/", user: "ann@icloud.com", password: "app-pw", name: "iCloud" })).status).toBe(201);
    const mixed = await events();
    expect(mixed.status).toBe(200);
    expect(mixed.body.problems).toHaveLength(1);
    expect(mixed.body.problems![0]).toMatchObject({ signIn: true });
    expect(mixed.body.calendars).toEqual([{ id: "https://caldav.icloud.com/h/home/", account: app.caldav.accounts()[0]!.id, name: "Home", readOnly: false }]);
    // Die Werkzeuge der Ansicht gehen für das gesunde Konto weiter.
    expect(await tool("calendar_create_event", { title: "Still works", start: iso(now + HOUR) })).toMatchObject({ isError: false, text: expect.stringMatching(/^Created "Still works" in Home\./) });
    await expect(app.caldav.events(now, now + HOUR, undefined, { strict: true })).rejects.toThrow(/Sign in again/);
  });

  it("nimmt den Kalender zu einer bestehenden Anmeldung dazu: eine Zustimmung, dasselbe Konto, Kontakte bleiben", async () => {
    const { google, app, base, signIn, events } = await setup();
    const mailOnly = await signIn({ ...client, includeContacts: true });
    expect(mailOnly.scopes).toEqual(["openid", "email", MAIL, CONTACTS]);
    expect(mailOnly.finish.status).toBe(200);
    const mailbox = (await app.mail.accounts())[0]!.id;
    const contacts = app.mail.gmailContacts()[0]!.id;
    expect((await get(app.url + "/calendar/v1/accounts")).body?.accounts).toEqual([]);
    expect((await post(base + "config", { accountID: mailbox })).body).toMatchObject({ calendarAvailable: true, includeCalendar: false, includeContacts: true });

    // „Google Calendar“ im Marktplatz: `keep` behält, was nicht genannt ist; der Client steht schon am Konto.
    const added = await signIn({ accountID: mailbox, includeCalendar: true, keep: true });
    expect(added.scopes).toEqual(["openid", "email", MAIL, CONTACTS, CALENDAR]);
    expect(new URL(String(added.start.body?.url)).searchParams.get("login_hint")).toBe(EMAIL);
    expect(added.finish.status).toBe(200);
    expect(await app.mail.accounts()).toHaveLength(1);
    expect(app.mail.gmailContacts().map((c) => c.id)).toEqual([contacts]);
    expect((await get(app.url + "/calendar/v1/accounts")).body?.accounts).toMatchObject([{ id: "google-" + mailbox, auth: "google" }]);
    expect((await events()).status).toBe(200);
    expect(google.grants).toHaveLength(2);

    // Eine ältere App, die den Kalender nicht kennt, meldet sich nicht still ohne ihn neu an.
    const old = await post(base + "start", { accountID: mailbox, includeContacts: true, redirect: app.url + "/oauth/callback" });
    expect(old.status).toBe(409);
    expect(old.body?.error).toMatch(/keep Google Calendar/);
    // Trennen an der Zeile: ohne neue Anmeldung, das Postfach und die Kontakte bleiben; ein erneuertes Token bringt
    // den Kalender nicht zurück.
    expect((await fetch(`${app.url}/calendar/v1/accounts/google-${mailbox}`, { method: "DELETE", headers: auth })).status).toBe(200);
    expect((await get(app.url + "/calendar/v1/accounts")).body?.accounts).toEqual([]);
    expect(app.mail.gmailContacts().map((c) => c.id)).toEqual([contacts]);
    expect((await post(base + "config", { accountID: mailbox })).body).toMatchObject({ includeCalendar: false, includeContacts: true });
    expect((await fetch(`${app.url}/calendar/v1/accounts/google-${mailbox}`, { method: "DELETE", headers: auth })).status).toBe(404);
    expect((await signIn({ accountID: mailbox, includeCalendar: true, keep: true })).finish.status).toBe(200);
    // Ausdrücklich ohne Kalender: er verschwindet aus der Liste, das Postfach bleibt.
    expect((await signIn({ accountID: mailbox, includeContacts: true, includeCalendar: false })).finish.status).toBe(200);
    expect((await get(app.url + "/calendar/v1/accounts")).body?.accounts).toEqual([]);
    expect(await app.mail.accounts()).toHaveLength(1);
  });

  it("speichert nichts, wenn Google den Kalender nicht mit freigibt", async () => {
    const { app, signIn } = await setup();
    const partial = await signIn({ ...client, includeCalendar: true }, [CALENDAR]);
    expect(partial.finish.status).toBe(400);
    expect(partial.finish.body?.error).toBe("Grant both Gmail and Calendar access, or turn off Calendar and try again.");
    expect(await app.mail.accounts()).toHaveLength(0);
    expect(app.mail.gmailCalendars()).toHaveLength(0);
    const off = await startApp({ caldav: false });
    closers.push(() => off.close());
    expect((await post(off.url + "/mail/v1/gmail/config", {})).body).not.toHaveProperty("calendarAvailable");
    expect((await post(off.url + "/mail/v1/gmail/start", { ...client, redirect: off.url + "/oauth/callback", includeCalendar: true })).status).toBe(400);
  });
});
