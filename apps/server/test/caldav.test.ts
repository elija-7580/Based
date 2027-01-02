// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CALDAV_PRESETS, CalDavClient, type CalDavFetch } from "@based/brain/calendar";
import { CalDavAccounts, limitedText } from "../src/caldav.js";
import { auth, startApp } from "./helpers.js";

/** Kleinster CalDAV-Server: ein Kalender „Home“, Dateien im Speicher. */
function fake(authorization = `Basic ${btoa("me@icloud.com:app-pw")}`) {
  const files = new Map<string, string>();
  const ms = (b: string) => `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${b}</d:multistatus>`;
  const r = (status: number, body = "") => ({ status, headers: { get: () => null }, text: async () => body });
  const fetch: CalDavFetch = async (url, init) => {
    if (init.headers.Authorization !== authorization) return r(401);
    const path = new URL(url).pathname;
    if (init.method === "PROPFIND" && (path === "/" || path === "/dav/")) return r(207, ms(`<d:response><d:href>${path}</d:href><d:propstat><d:prop><d:current-user-principal><d:href>/p/</d:href></d:current-user-principal></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
    if (init.method === "PROPFIND" && path === "/p/") return r(207, ms(`<d:response><d:href>/p/</d:href><d:propstat><d:prop><c:calendar-home-set><d:href>/h/</d:href></c:calendar-home-set></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
    if (init.method === "PROPFIND" && path === "/h/") return r(207, ms(`<d:response><d:href>/h/home/</d:href><d:propstat><d:prop><d:displayname>Home</d:displayname><d:resourcetype><d:collection/><c:calendar/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
    if (init.method === "REPORT") return r(207, ms([...files].map(([u, ics]) => `<d:response><d:href>${new URL(u).pathname}</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><c:calendar-data>${ics.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("")));
    if (init.method === "GET" && files.has(url)) return { ...r(200, files.get(url)), headers: { get: (name: string) => name === "etag" ? '"1"' : null } };
    if (init.method === "PUT") { files.set(url, init.body ?? ""); return r(201); }
    return r(405);
  };
  return { fetch, files };
}

let dirs: string[] = [];
let apps: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const a of apps) await a.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  apps = []; dirs = [];
});

describe("CalDAV am Server", () => {
  it.each([
    [CALDAV_PRESETS.icloud.server, "apple-id@example.org"],
    [CALDAV_PRESETS.fastmail.server, "team@example.org"],
    [CALDAV_PRESETS.infomaniak.server, "XX12345"],
    ["https://calendar.example.org/", "plan"],
  ] as const)(
    "keeps one account and reads the moved event after restart (%s)", async (server, user) => {
      const dir = mkdtempSync(join(tmpdir(), "based-calendar-"));
      dirs.push(dir);
      const provider = fake(`Basic ${btoa(user + ":app-pw")}`);
      const options = { file: join(dir, "accounts.json"), keyFile: join(dir, "calendar.key"), fetch: provider.fetch };
      const dav = new CalDavAccounts(options);
      const login = { server, user, password: "app-pw" };
      await expect(dav.add({ ...login, password: "rejected" })).rejects.toThrow();
      expect(dav.listed()).toHaveLength(0);
      const { account } = await dav.add(login);
      expect((await dav.add(login)).account.id).toBe(account.id);
      expect(dav.listed()).toHaveLength(1);
      const from = Date.parse("2026-03-28T00:00:00Z");
      const read = (store: CalDavAccounts) => store.events(from, from + 3 * 86_400_000, "Europe/Vienna");
      const title = "Team planning";
      expect(await dav.viewTools.call("calendar_create_event", { title, start: "2026-03-28T10:00:00+01:00" })).toMatchObject({ isError: false });
      const before = await read(dav);
      expect(before.events).toMatchObject([{ title, startMs: Date.parse("2026-03-28T09:00:00Z") }]);
      const event = before.events[0]!;
      expect(await dav.viewTools.call("calendar_update_event", { id: event.ref!, ifVersion: event.etag!, start: "2026-03-29T10:00:00+02:00", end: "2026-03-29T11:00:00+02:00" })).toMatchObject({ isError: false });
      const restarted = new CalDavAccounts(options);
      const after = await read(restarted);
      expect(after.events).toMatchObject([{ title, startMs: Date.parse("2026-03-29T08:00:00Z"), ref: event.ref }]);
      expect(after.calendars).toMatchObject([{ account: account.id, name: "Home" }]);
    });

  it("rechecks the list immediately when the same account reconnects", async () => {
    const provider = fake();
    let name = "Home";
    const dav = new CalDavAccounts({ fetch: async (url, init) => {
      const response = await provider.fetch(url, init);
      return { ...response, text: async () => (await response.text()).replace("Home", name) };
    } });
    const login = { server: CALDAV_PRESETS.icloud.server, user: "me@icloud.com", password: "app-pw" };
    const { account } = await dav.add(login);
    expect((await dav.events(0, 1000)).calendars).toMatchObject([{ account: account.id, name }]);
    name = "Team";
    await dav.add(login);
    expect((await dav.events(0, 1000)).calendars).toMatchObject([{ account: account.id, name }]);
  });

  it("reads a recurring event over the existing Google sign-in without a second calendar account", async () => {
    const user = "plan@example.org";
    const provider = fake("Bearer example");
    provider.files.set("https://apidata.googleusercontent.com/caldav/v2/plan%40example.org/events/meeting.ics", [
      "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:meeting", "SUMMARY:Standup",
      "DTSTART;TZID=Europe/Vienna:20260328T100000", "DTEND;TZID=Europe/Vienna:20260328T103000",
      "RRULE:FREQ=DAILY;COUNT=2", "END:VEVENT", "END:VCALENDAR", "",
    ].join("\r\n"));
    const dav = new CalDavAccounts({
      google: () => [{ user, id: "google-mail", mailbox: "mail", token: async () => "example", remove() {} }],
      fetch: provider.fetch,
    });
    expect(dav.accounts()).toEqual([]);
    expect(dav.listed()).toMatchObject([{ user, auth: "google", mailbox: "mail" }]);
    const result = await dav.events(Date.parse("2026-03-28"), Date.parse("2026-03-30"), "Europe/Vienna");
    expect(result.calendars).toMatchObject([{ account: "google-mail", name: user }]);
    expect(result.events).toMatchObject([
      { title: "Standup", startMs: Date.parse("2026-03-28T09:00:00Z") },
      { title: "Standup", startMs: Date.parse("2026-03-29T08:00:00Z") },
    ]);
  });

  it("uses only the agent's calendar accounts for a briefing", async () => {
    const f = fake(), now = Date.UTC(2026, 11, 13, 9);
    let tokens = 0;
    const accounts = new CalDavAccounts({ fetch: f.fetch, google: () => [{ id: "google", mailbox: "owner", user: "owner@example.org",
      token: async () => { tokens++; throw new Error("not permitted"); }, remove() {} }] });
    expect(await accounts.briefing(now, "UTC")).toEqual([]);
    await accounts.add({ server: "https://stub.test/", user: "me@icloud.com", password: "app-pw" });
    f.files.set("https://stub.test/h/home/event.ics", ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:event", "SUMMARY:Planning",
      "DESCRIPTION:PRIVATE", "DTSTART:20261213T140000Z", "DTEND:20261213T150000Z", "END:VEVENT", "END:VCALENDAR"].join("\r\n"));
    const sources = await accounts.briefing(now, "UTC");
    expect(sources).toHaveLength(1);
    expect(sources[0]?.items.map(i => i.title)).toEqual(["Planning"]);
    expect(JSON.stringify(sources)).not.toMatch(/PRIVATE|app-pw|owner|\.ics/);
    expect(tokens).toBe(0);
  });

  it("die Anmeldung geht nur an https-Adressen, auch wenn der Server eine andere nennt; Antworten sind begrenzt", async () => {
    const asked: string[] = [];
    const client = new CalDavClient({ server: "https://cal.example/", user: "me", password: "pw" }, async (url) => {
      asked.push(url);
      return { status: 207, headers: { get: () => null }, text: async () => `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/</d:href><d:propstat><d:prop><d:current-user-principal><d:href>http://cal.example/p/</d:href></d:current-user-principal></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>` };
    });
    await expect(client.calendars()).rejects.toThrow(/not secure/);
    expect(asked).toEqual(["https://cal.example/"]);
    expect(await limitedText(new Response("Größe"), 10)).toBe("Größe");
    await expect(limitedText(new Response("x".repeat(11)), 10)).rejects.toThrow(/too large/);
  });

  it("Konto hinzufügen prüft die Anmeldung; Werkzeug über /calendar/v1/tool legt Termine an", async () => {
    const f = fake();
    const app = await startApp({ caldav: { fetch: f.fetch, allowHttp: true } });
    apps.push(app);
    const post = async (path: string, body: unknown) => {
      const res = await fetch(`${app.url}${path}`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: res.status, data: (await res.json()) as Record<string, unknown> };
    };
    const wrong = await post("/calendar/v1/accounts", { server: "https://caldav.icloud.com/", user: "me@icloud.com", password: "x" });
    expect(wrong.status).toBe(422);
    expect(wrong.data.error).toMatch(/app-specific password/);
    expect((await post("/calendar/v1/accounts", { server: "ftp://x", user: "me@icloud.com", password: "app-pw" })).status).toBe(400);

    const added = await post("/calendar/v1/accounts", { server: "https://caldav.icloud.com", user: "me@icloud.com", password: "app-pw", name: "iCloud" });
    expect(added.status).toBe(201);
    expect(added.data.calendars).toBe(1);
    expect(JSON.stringify(added.data)).not.toContain("app-pw");

    const made = await post("/calendar/v1/tool", { name: "calendar_create_event", input: { title: "Call Mom", start: "2026-12-13T18:00:00+01:00" } });
    expect(made.data).toMatchObject({ isError: false });
    expect(String(made.data.text)).toMatch(/^Created "Call Mom" in Home\. id: https:\/\/caldav\.icloud\.com\/h\/home\//);
    expect([...f.files.values()][0]).toContain("SUMMARY:Call Mom");

    const found = await post("/calendar/v1/tool", { name: "calendar_find", input: { from: "2026-12-13", days: 1 } });
    expect(String(found.data.text)).toContain("Call Mom");

    const from = Date.parse("2026-12-13T00:00:00Z");
    const ev = await (await fetch(`${app.url}/calendar/v1/events?from=${from}&to=${from + 86_400_000}&zone=Europe/Berlin`, { headers: auth })).json() as { calendars: unknown[]; events: Array<{ title: string; ref?: string; locked?: boolean; calendar?: string; etag?: string }> };
    expect(ev.calendars).toEqual([{ id: "https://caldav.icloud.com/h/home/", account: app.caldav.accounts()[0]!.id, name: "Home", readOnly: false }]);
    expect(ev.events).toMatchObject([{ title: "Call Mom", calendar: "Home" }]);
    expect(ev.events[0]!.ref).toMatch(/^https:\/\/caldav\.icloud\.com\/h\/home\//);
    expect(ev.events[0]!.locked).toBeUndefined();
    // Die Fassung geht mit an die Ansicht: der Dialog gibt sie beim Speichern zurück (ifVersion), damit eine
    // Änderung von einem anderen Gerät nicht still überschrieben wird.
    expect(ev.events[0]!.etag).toBe('"1"');
    expect((await fetch(`${app.url}/calendar/v1/events?from=1&to=0`, { headers: auth })).status).toBe(400);

    const list = await (await fetch(`${app.url}/calendar/v1/accounts`, { headers: auth })).json() as { accounts: Array<{ id: string }> };
    expect(list.accounts).toHaveLength(1);
    expect((await fetch(`${app.url}/calendar/v1/accounts/${list.accounts[0]!.id}`, { method: "DELETE", headers: auth })).status).toBe(200);
    expect((await post("/calendar/v1/tool", { name: "calendar_find", input: {} })).data.text).toMatch(/Connections/);
  });

  it("Passwort liegt versiegelt in der Datei und gilt nach Neustart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "caldav-"));
    dirs.push(dir);
    const f = fake();
    const file = join(dir, "w.caldav.json"), keyFile = join(dir, "w.caldav.key");
    await new CalDavAccounts({ file, keyFile, fetch: f.fetch }).add({ server: "https://caldav.icloud.com/", user: "me@icloud.com", password: "app-pw" });
    expect(readFileSync(file, "utf8")).not.toContain("app-pw");
    const again = new CalDavAccounts({ file, keyFile, fetch: f.fetch });
    expect((await again.tools.call("calendar_list", {})).text).toContain("Home (icloud.com)");
  });

  it("#840: jedes gelistete Konto steht in den Terminen mit Kalendern oder mit einem Problem, auch wenn sein Passwort nicht mehr aufgeht", async () => {
    const dir = mkdtempSync(join(tmpdir(), "caldav-"));
    dirs.push(dir);
    const file = join(dir, "w.caldav.json"), keyFile = join(dir, "w.caldav.key"), fetch = fake().fetch;
    const login = (server: string) => ({ server, user: "me@icloud.com", password: "app-pw" });
    const lost = await new CalDavAccounts({ file, keyFile, fetch }).add(login("https://lost.example/"));
    // Mit einer neuen Schlüsseldatei geht das alte Passwort nicht mehr auf; ein neu verbundenes Konto schon.
    rmSync(keyFile);
    const accounts = new CalDavAccounts({ file, keyFile, fetch });
    await expect(accounts.events(0, 1000)).resolves.toMatchObject({ calendars: [], problems: [{ account: lost.account.id }] });
    const live = await accounts.add(login("https://caldav.icloud.com/"));
    const read = await accounts.events(0, 1000, "UTC", { partial: true });
    expect(accounts.listed().map((a) => a.id)).toEqual([lost.account.id, live.account.id]);
    expect(read.calendars.map((c) => c.account)).toEqual([live.account.id]);
    expect(read.problems).toEqual([{ account: lost.account.id, message: expect.stringContaining("Connect the calendar again") }]);
    await expect(accounts.events(0, 1000, "UTC", { strict: true })).rejects.toThrow("Connect the calendar again");
    // Neu verbunden behält es seine Kennung, und das Problem ist weg.
    expect((await accounts.add(login("https://lost.example/"))).account.id).toBe(lost.account.id);
    expect((await accounts.events(0, 1000)).problems).toBeUndefined();
  });

  it("C08-5: ein neues Passwort für dieselbe Anmeldung behält die Kennung des Kontos", async () => {
    const dir = mkdtempSync(join(tmpdir(), "caldav-"));
    dirs.push(dir);
    const accounts = new CalDavAccounts({ file: join(dir, "w.caldav.json"), keyFile: join(dir, "w.caldav.key"), fetch: fake().fetch });
    const input = { server: "https://caldav.icloud.com/", user: "me@icloud.com", password: "app-pw" };
    const ids: unknown[] = [];
    for (let i = 0; i < 2; i++) { await accounts.add(input); ids.push(accounts.accounts().map((a) => a.id)); }
    expect(ids[1]).toEqual(ids[0]);
  });

  it("ein Konto, dessen Server nicht antwortet: mit `partial` stehen die Termine der anderen sofort da, seine kommen nach", async () => {
    const live = fake(), slow = fake();
    let open = () => {};
    const gate: { held?: Promise<void> } = {};
    const accounts = new CalDavAccounts({ graceMs: 20, fetch: async (url, init) => {
      if (!url.startsWith("https://slow.example")) return live.fetch(url, init);
      await gate.held;
      return slow.fetch(url, init);
    } });
    await accounts.add({ server: "https://slow.example/", user: "me@icloud.com", password: "app-pw" });
    await accounts.add({ server: "https://caldav.icloud.com/", user: "me@icloud.com", password: "app-pw" });
    for (const [title, calendar] of [["Slow one", "https://slow.example/h/home/"], ["Live one", "https://caldav.icloud.com/h/home/"]])
      expect((await accounts.viewTools.call("calendar_create_event", { title: title!, calendar: calendar!, start: "2026-12-13T18:00:00Z" })).isError).toBe(false);
    gate.held = new Promise((r) => { open = r; });
    const from = Date.parse("2026-12-13T00:00:00Z"), look = async () => accounts.events(from, from + 86_400_000, "UTC", { partial: true });
    const first = await look();
    expect(first.events.map((e) => e.title)).toEqual(["Live one"]);
    expect(first.problems).toMatchObject([{ pending: true }]);
    open();
    await new Promise((r) => setTimeout(r, 10));
    const second = await look();
    expect(second.events.map((e) => e.title).sort()).toEqual(["Live one", "Slow one"]);
    expect(second.problems).toBeUndefined();
  });

  it("ohne Anmeldung: 401", async () => {
    const app = await startApp({ caldav: { fetch: fake().fetch } });
    apps.push(app);
    expect((await fetch(`${app.url}/calendar/v1/accounts`)).status).toBe(401);
  });
});
