// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { CALDAV_PRESETS, CALENDAR_UNSURE, CalDavClient, CalDavError, caldavApiOf, caldavToolHost, eventICS, GOOGLE_CALENDAR_SIGN_IN, googleCalDavClient, googleCalDavPrimary, googleCalDavServer, hasGuests, httpCalDavTools, isRecurring, parseMultistatus, replaceEvent, uidOf, unreachableHint, type CalDavFetch } from "../src/calendar/index.js";
import { mustAsk } from "../src/index.js";

/** Ein kleiner CalDAV-Server im Speicher (Verhalten wie iCloud: Principal → Home → Kalender). */
function fakeServer() {
  const base = "https://cal.example/";
  const files = new Map<string, { ics: string; etag: string }>();
  let n = 0;
  const calls: Array<{ method: string; url: string; headers: Record<string, string> }> = [];
  const ms = (body: string) => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">${body}</d:multistatus>`;
  const res = (status: number, body = "", headers: Record<string, string> = {}) => ({ status, headers: { get: (k: string) => headers[k.toLowerCase()] ?? null }, text: async () => body });
  const fetch: CalDavFetch = async (url, init) => {
    calls.push({ method: init.method, url, headers: init.headers });
    if (init.headers.Authorization !== `Basic ${btoa("ann@icloud.com:pw")}`) return res(401);
    const path = new URL(url).pathname;
    if (init.method === "PROPFIND" && path === "/") return res(207, ms(`<d:response><d:href>/</d:href><d:propstat><d:prop><d:current-user-principal><d:href>/123/principal/</d:href></d:current-user-principal></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
    if (init.method === "PROPFIND" && path === "/123/principal/") return res(207, ms(`<d:response><d:href>/123/principal/</d:href><d:propstat><d:prop><cal:calendar-home-set><d:href>https://p01.cal.example/123/calendars/</d:href></cal:calendar-home-set></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
    if (init.method === "PROPFIND" && path === "/123/calendars/") {
      const cal = (href: string, name: string, comps: string, write: boolean) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:displayname>${name}</d:displayname><d:resourcetype><d:collection/><cal:calendar/></d:resourcetype><cal:supported-calendar-component-set>${comps}</cal:supported-calendar-component-set><d:current-user-privilege-set><d:privilege><d:read/></d:privilege>${write ? "<d:privilege><d:write/></d:privilege>" : ""}</d:current-user-privilege-set></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
      return res(207, ms(`<d:response><d:href>/123/calendars/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
        + cal("/123/calendars/home/", "Home &amp; Family", `<cal:comp name="VEVENT"/>`, true)
        + cal("/123/calendars/tasks/", "Reminders", `<cal:comp name="VTODO"/>`, true)
        + cal("/123/calendars/holidays/", "Holidays", `<cal:comp name="VEVENT"/>`, false)));
    }
    if (init.method === "REPORT") {
      const inside = [...files.entries()].filter(([u]) => u.startsWith(url));
      return res(207, ms(inside.map(([u, f]) => `<d:response><d:href>${new URL(u).pathname}</d:href><d:propstat><d:prop><d:getetag>${f.etag}</d:getetag><cal:calendar-data><![CDATA[${f.ics}]]></cal:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("")));
    }
    const f = files.get(url);
    if (init.method === "GET") return f ? res(200, f.ics, { etag: f.etag }) : res(404);
    if (init.method === "PUT") {
      if (init.headers["If-None-Match"] === "*" && f) return res(412);
      if (init.headers["If-Match"] && init.headers["If-Match"] !== f?.etag) return res(412);
      const etag = `"e${++n}"`;
      files.set(url, { ics: init.body ?? "", etag });
      return res(f ? 204 : 201, "", { etag });
    }
    if (init.method === "DELETE") { files.delete(url); return res(204); }
    return res(405);
  };
  return { base, files, calls, fetch };
}

const NOW = Date.parse("2026-12-11T10:00:00Z");

function setup() {
  const s = fakeServer();
  const client = new CalDavClient({ server: s.base, user: "ann@icloud.com", password: "pw" }, s.fetch);
  const api = caldavApiOf(async () => [{ info: { id: "a1", name: "iCloud", user: "ann@icloud.com", server: s.base }, client }]);
  const host = caldavToolHost(api, { now: () => NOW, zone: "Europe/Berlin" });
  return { s, client, api, host };
}

describe("CalDAV", () => {
  it("findet Kalender über Principal und Home, ohne Erinnerungen, mit Leserecht", async () => {
    const { client } = setup();
    const cals = await client.calendars();
    expect(cals).toEqual([
      { url: "https://p01.cal.example/123/calendars/home/", name: "Home & Family", readOnly: false },
      { url: "https://p01.cal.example/123/calendars/holidays/", name: "Holidays", readOnly: true },
    ]);
  });

  it("falsches Passwort gibt eine klare Meldung", async () => {
    const s = fakeServer();
    const client = new CalDavClient({ server: s.base, user: "ann@icloud.com", password: "nope" }, s.fetch);
    await expect(client.calendars()).rejects.toThrow(/app-specific password/);
    // Der Hinweis passt zum Anbieter: kein iCloud-Satz bei einem anderen Server (Abnahme E1).
    const other = new CalDavClient({ server: s.base, user: "ann", password: "wrong" }, s.fetch);
    await expect(other.calendars()).rejects.toThrow("The calendar server did not accept the name or password. Check both. Many providers need an app password here instead of the account password.");
    const ik = new CalDavClient({ server: CALDAV_PRESETS.infomaniak.server, user: "ann@ik.me", password: "wrong" }, async () => ({ status: 401, headers: { get: () => null }, text: async () => "" }));
    await expect(ik.calendars()).rejects.toThrow(/Infomaniak ID \(for example AB12345\) as the user name and an application password/);
    expect(CALDAV_PRESETS.infomaniak.server).toBe("https://sync.infomaniak.com/");
  });

  it("Multistatus ohne Präfixe und mit Fehler-Propstat", () => {
    const r = parseMultistatus(`<multistatus xmlns="DAV:"><response><href>/a%20b/</href><propstat><prop><displayname>X</displayname></prop><status>HTTP/1.1 404 Not Found</status></propstat></response></multistatus>`);
    expect(r).toEqual([{ href: "/a%20b/", props: "", ok: false }]);
  });

  it("iCalendar schreiben und ändern: Faltung, SEQUENCE, Alarme und Gäste bleiben", () => {
    const ics = eventICS("u1@based", { title: "Lunch, with; Bob", startMs: NOW, endMs: NOW + 3_600_000, description: "a".repeat(100) }, NOW);
    expect(ics).toContain("SUMMARY:Lunch\\, with\\; Bob");
    expect(ics.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(uidOf(ics)).toBe("u1@based");
    const withAlarm = ics.replace("END:VEVENT", "ATTENDEE:mailto:bob@x.org\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT10M\r\nEND:VALARM\r\nEND:VEVENT");
    const next = replaceEvent(withAlarm, "u1@based", { title: "Lunch", startMs: NOW, endMs: NOW + 1_800_000 }, NOW);
    expect(next).toContain("SEQUENCE:1");
    expect(next).toContain("TRIGGER:-PT10M");
    expect(hasGuests(next)).toBe(true);
    expect(isRecurring(next)).toBe(false);
    expect(isRecurring(next.replace("END:VEVENT", "RRULE:FREQ=WEEKLY\r\nEND:VEVENT"))).toBe(true);
  });

  it("Werkzeuge: anlegen, finden, ändern, einladen, löschen", async () => {
    const { host, s } = setup();
    const list = await host.call("calendar_list", {});
    expect(list.text).toContain("Home & Family (iCloud) id: https://p01.cal.example/123/calendars/home/");
    expect(list.text).toContain("Holidays (iCloud, read-only)");

    const created = await host.call("calendar_create_event", { title: "Dentist", start: "2026-12-14T09:00:00+01:00", location: "Main St" });
    expect(created.isError).toBe(false);
    const id = /id: (\S+)/.exec(created.text)![1]!;
    expect(id.startsWith("https://p01.cal.example/123/calendars/home/")).toBe(true);
    expect(s.calls.at(-1)!.headers["If-None-Match"]).toBe("*");

    const found = await host.call("calendar_find", { from: "2026-12-14", days: 2 });
    expect(found.text).toContain("Mon 2026-12-14 09:00–10:00: Dentist (Main St) [Home & Family]");
    expect(found.text).toContain(`id: ${id}`);

    const moved = await host.call("calendar_update_event", { id, start: "2026-12-14T11:00:00+01:00" });
    expect(moved.text).toBe(`Updated "Dentist".`);
    expect(s.calls.at(-1)!.headers["If-Match"]).toBe(`"e1"`);
    expect((await host.call("calendar_find", { from: "2026-12-14", days: 1 })).text).toContain("11:00–12:00: Dentist (Main St)");

    const invited = await host.call("calendar_invite", { id, guests: ["bob@x.org"] });
    expect(invited.isError).toBe(false);
    expect(s.files.get(id)!.ics).toContain("ORGANIZER:mailto:ann@icloud.com");
    const blocked = await host.call("calendar_update_event", { id, title: "Doctor" });
    expect(blocked.isError).toBe(true);
    expect(blocked.text).toMatch(/has guests/);

    const del = await host.call("calendar_delete_event", { id });
    expect(del.text).toBe(`Deleted "Dentist".`);
    expect(s.files.size).toBe(0);
    // Noch einmal: Wer ihn gesehen hat (`ifVersion`), liest, dass er weg ist; eine falsche Kennung ist kein Erfolg.
    expect((await host.call("calendar_delete_event", { id, ifVersion: "e1" })).text).toMatch(/^Deleted\./);
    expect((await host.call("calendar_delete_event", { id: id.replace(/[^/]+$/, "typo.ics") })).text).toMatch(/^Nothing was deleted/);
  });

  it("Rückfragen nennen Titel, Zeit und Gäste des Termins und gelten nur für diese Fassung", async () => {
    const { host } = setup();
    const id = /id: (\S+)/.exec((await host.call("calendar_create_event", { title: "Dentist", start: "2026-12-14T09:00:00+01:00" })).text)![1]!;
    const invite = await host.settle!("calendar_invite", { id, guests: ["bob@x.org"], title: "Something else" });
    expect(invite).toEqual({ title: "Dentist", when: "Mon 2026-12-14 09:00–10:00 (Europe/Berlin)", guests: ["bob@x.org"], calendar: "Home & Family", id, ifVersion: expect.any(String) });
    expect((await host.call("calendar_invite", invite)).isError).toBe(false);
    const remove = await host.settle!("calendar_delete_event", { id });
    expect(remove).toMatchObject({ title: "Dentist", guests: ["bob@x.org"] });
    // Noch einmal gefragt ist es dieselbe Frage; nach einer Änderung gilt die alte Zustimmung nicht mehr.
    expect(await host.settle!("calendar_delete_event", remove)).toEqual(remove);
    await host.call("calendar_invite", { id, guests: ["eve@x.org"] });
    expect(await host.call("calendar_delete_event", remove)).toMatchObject({ isError: true });
    await expect(host.settle!("calendar_delete_event", remove)).rejects.toThrow(/changed in another app/);
    const day = /id: (\S+)/.exec((await host.call("calendar_create_event", { title: "Trip", start: "2026-12-20" })).text)![1]!;
    expect(await host.settle!("calendar_delete_event", { id: day })).toMatchObject({ title: "Trip", when: "Sun 2026-12-20 all day" });
    expect(await host.settle!("calendar_find", { days: 1 })).toEqual({ days: 1 });
  });

  it("die App fragt den Server nach den Angaben; ein älterer Server ändert dabei nichts", async () => {
    const paths: string[] = [];
    const tools = (status: number, body: unknown) => httpCalDavTools({ url: "https://based.example", token: "t" }, { fetch: (async (url: string) => { paths.push(new URL(url).pathname); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch });
    expect(await tools(200, { input: { id: "x", title: "Dentist" } }).settle!("calendar_delete_event", { id: "x" })).toEqual({ id: "x", title: "Dentist" });
    expect(await tools(404, {}).settle!("calendar_delete_event", { id: "x" })).toEqual({ id: "x" });
    await expect(tools(409, { error: "Calendar failed: gone" }).settle!("calendar_delete_event", { id: "x" })).rejects.toThrow("Calendar failed: gone");
    expect(paths).toEqual(["/calendar/v1/settle", "/calendar/v1/settle", "/calendar/v1/settle"]);
  });

  it("ganztägig, nur lesbare Kalender, fremde Adressen", async () => {
    const { host } = setup();
    const day = await host.call("calendar_create_event", { title: "Trip", start: "2026-12-20", end: "2026-12-21" });
    const id = /id: (\S+)/.exec(day.text)![1]!;
    expect((await host.call("calendar_find", { from: "2026-12-20", days: 3 })).text).toContain("2026-12-20 all day: Trip");
    expect((await host.call("calendar_create_event", { title: "X", start: "2026-12-20", calendar: "Holidays" })).text).toMatch(/No writable calendar "Holidays"/);
    expect((await host.call("calendar_delete_event", { id: "https://evil.example/x.ics" })).text).toMatch(/not in a connected calendar/);
    expect((await host.call("calendar_update_event", { id, start: "tomorrow" })).isError).toBe(true);
  });

  it("ohne Konto: Hinweis auf Connections", async () => {
    const host = caldavToolHost(caldavApiOf(async () => []));
    expect((await host.call("calendar_find", {})).text).toMatch(/Connections/);
  });

  it("Einladen und Löschen fragen immer", () => {
    expect(mustAsk("calendar_invite")).toBe("sends calendar invitations");
    expect(mustAsk("calendar_delete_event")).toBe("deletes a calendar event");
    expect(mustAsk("calendar_create_event")).toBeUndefined();
  });
});

it("updates all-day metadata in Berlin without changing the date or losing other calendar properties", async () => {
  const { s, host } = setup();
  await host.call("calendar_create_event", {
    title: "Field visit", start: "2027-03-28", url: "https://example.org/meet", notes: "A\nB", free: true,
  });
  const id = [...s.files.keys()][0]!;
  s.files.get(id)!.ics = s.files.get(id)!.ics.replace("END:VEVENT", "CATEGORIES:Blue\r\nEND:VEVENT");
  const result = await host.call("calendar_update_event", { id, title: "Visit" });
  expect(result.isError, result.text).toBe(false);
  const text = s.files.get(id)!.ics;
  for (const line of ["DTSTART;VALUE=DATE:20270328", "DTEND;VALUE=DATE:20270329", "URL:https://example.org/meet", "TRANSP:TRANSPARENT", "DESCRIPTION:A\\nB", "CATEGORIES:Blue"]) {
    expect(text).toContain(line);
  }
  await host.call("calendar_update_event", { id, free: false, url: "", notes: "" });
  expect(s.files.get(id)!.ics).not.toMatch(/^(URL|TRANSP|DESCRIPTION):/m);
});

it("edits a single CalDAV event with a time-zone definition and preserves the original TZID", async () => {
  const { s, host } = setup();
  await host.call("calendar_create_event", { title: "Call", start: "2027-03-28T00:15:00+01:00" });
  const id = [...s.files.keys()][0]!;
  const record = s.files.get(id)!;
  record.ics = record.ics.replace("BEGIN:VEVENT", [
    "BEGIN:VTIMEZONE", "TZID:Europe/Berlin", "BEGIN:STANDARD", "DTSTART:19701025T030000",
    "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD", "END:VTIMEZONE", "BEGIN:VEVENT",
  ].join("\r\n")).replace("DTSTART:20270327T231500Z", "DTSTART;TZID=Europe/Berlin:20270328T001500")
    .replace("DTEND:20270328T001500Z", "DTEND;TZID=Europe/Berlin:20270328T011500");
  expect(isRecurring(record.ics)).toBe(false);
  expect((await host.call("calendar_find", { from: "2027-03-28", days: 1 })).text).toContain("00:15");
  expect((await host.call("calendar_update_event", { id, title: "A call" })).isError).toBe(false);
  const updated = s.files.get(id)!;
  expect(updated.ics).toContain("DTSTART;TZID=Europe/Berlin:20270328T001500");
  expect(updated.ics).toContain("DTEND;TZID=Europe/Berlin:20270328T011500");
  updated.ics = updated.ics.replace("END:VEVENT", "RRULE:FREQ=WEEKLY\r\nEND:VEVENT");
  expect((await host.call("calendar_delete_event", { id })).isError).toBe(true);
  expect(s.files.has(id)).toBe(true);
});

it("rejects invalid dates and timestamps that would rely on the server's time zone", async () => {
  const { s, host } = setup();
  for (const start of ["2027-02-29", "2027-02-29T11:00Z", "2027-03-01T11:00"]) {
    expect((await host.call("calendar_create_event", { title: "Call", start })).isError).toBe(true);
  }
  expect(s.files.size).toBe(0);
});

// Abnahme E2: Dialog offen, Termin inzwischen auf einem anderen Gerät geändert – vorher gewann still der letzte Schreiber.
it("does not overwrite or delete an event that changed elsewhere since it was read (ifVersion)", async () => {
  const { host, s } = setup();
  const created = await host.call("calendar_create_event", { title: "Budget review", start: "2026-12-14T09:00:00+01:00" });
  const id = /id: (\S+)/.exec(created.text)![1]!;
  const seen = s.files.get(id)!.etag;
  // Ein anderes Gerät ändert den Titel: neue Fassung auf dem Server.
  s.files.set(id, { ics: s.files.get(id)!.ics.replace("SUMMARY:Budget review", "SUMMARY:Budget review (moved)"), etag: `"other"` });

  const stale = await host.call("calendar_update_event", { id, location: "Room 4", ifVersion: seen });
  expect(stale.isError).toBe(true);
  expect(stale.text).toMatch(/changed in another app since it was opened\. Nothing was saved\./);
  expect(s.files.get(id)!.ics).toContain("SUMMARY:Budget review (moved)");
  expect(s.files.get(id)!.ics).not.toContain("Room 4");
  const gone = await host.call("calendar_delete_event", { id, ifVersion: seen });
  expect(gone.isError).toBe(true);
  expect(s.files.has(id)).toBe(true);

  // Mit der aktuellen Fassung (auch schwach oder ohne Anführungszeichen geschrieben) geht die Änderung durch.
  const fresh = await host.call("calendar_update_event", { id, location: "Room 4", ifVersion: `W/"other"` });
  expect(fresh.isError).toBe(false);
  expect(s.files.get(id)!.ics).toContain("SUMMARY:Budget review (moved)");
  expect(s.files.get(id)!.ics).toContain("LOCATION:Room 4");
  // Ohne ifVersion (Agent): wie bisher die gerade gelesene Fassung.
  expect((await host.call("calendar_update_event", { id, title: "Budget" })).isError).toBe(false);
});

// Abnahme K2 (22.12.2026): „The calendar server could not be reached (fetch failed).“ sagte niemandem, was zu tun ist.
describe("CalDAV nicht erreichbar", () => {
  it("nennt statt der Transportmeldung, was zu prüfen ist", async () => {
    const down: CalDavFetch = async () => { throw new TypeError("fetch failed"); };
    const client = new CalDavClient({ server: "https://dav.example/", user: "ann", password: "x" }, down);
    await expect(client.calendars()).rejects.toThrow("The calendar server could not be reached. Check the address and that the server is online.");
    expect(unreachableHint(new Error("Calendar servers on your own network are not allowed"))).toBe("Calendar servers on your own network are not allowed.");
    expect(unreachableHint(undefined)).toBe("Check the address and that the server is online.");
  });

  // MARK: Google Calendar – derselbe Client mit OAuth-Bearer (Abnahme 22.12.2026)

  /** Googles CalDAV im Kleinen: nur Bearer, Tokens laufen ab, von den If-Köpfen nur If-Match. */
  function google(opts: { discovery?: boolean } = {}) {
    const valid = new Set(["t1"]);
    const calls: Array<{ method: string; url: string; headers: Record<string, string> }> = [];
    const files = new Map<string, { ics: string; etag: string }>();
    let n = 0;
    const ms = (body: string) => `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:" xmlns:caldav="urn:ietf:params:xml:ns:caldav">${body}</D:multistatus>`;
    const ok = (href: string, prop: string) => `<D:response><D:href>${href}</D:href><D:propstat><D:status>HTTP/1.1 200 OK</D:status><D:prop>${prop}</D:prop></D:propstat></D:response>`;
    const res = (status: number, body = "", headers: Record<string, string> = {}) => ({ status, headers: { get: (k: string) => headers[k.toLowerCase()] ?? null }, text: async () => body });
    const fetch: CalDavFetch = async (url, init) => {
      calls.push({ method: init.method, url, headers: init.headers });
      const token = /^Bearer (.+)$/.exec(init.headers.Authorization ?? "")?.[1];
      if (!token || !valid.has(token)) return res(401);
      if (init.headers["If-None-Match"] !== undefined) return res(400);
      const path = new URL(url).pathname;
      if (init.method === "PROPFIND" && path === "/caldav/v2/ann%40gmail.com/user") {
        if (opts.discovery === false) return res(207, ms(ok(path, "")));
        return res(207, ms(ok(path, `<D:current-user-principal><D:href>${path}</D:href></D:current-user-principal><caldav:calendar-home-set><D:href>/caldav/v2/ann%40gmail.com/</D:href></caldav:calendar-home-set>`)));
      }
      if (init.method === "PROPFIND" && path === "/caldav/v2/ann%40gmail.com/") {
        const cal = (href: string, name: string) => ok(href, `<D:displayname>${name}</D:displayname><D:resourcetype><D:collection/><caldav:calendar/></D:resourcetype>`);
        return res(207, ms(cal("/caldav/v2/ann%40gmail.com/events/", "ann@gmail.com") + cal("/caldav/v2/team%40group.calendar.google.com/events/", "Team")));
      }
      if (init.method === "REPORT") return res(207, ms([...files].filter(([u]) => u.startsWith(url)).map(([u, f]) => ok(new URL(u).pathname, `<D:getetag>${f.etag}</D:getetag><caldav:calendar-data><![CDATA[${f.ics}]]></caldav:calendar-data>`)).join("")));
      const f = files.get(url);
      if (init.method === "GET") return f ? res(200, f.ics, { etag: f.etag }) : res(404);
      if (init.method === "PUT") {
        if (init.headers["If-Match"] && init.headers["If-Match"] !== f?.etag) return res(412);
        const etag = `"g${++n}"`;
        files.set(url, { ics: init.body ?? "", etag });
        return res(f ? 204 : 201, "", { etag });
      }
      if (init.method === "DELETE") { files.delete(url); return res(204); }
      return res(405);
    };
    return { valid, calls, files, fetch };
  }

  it("Google: Bearer statt Basic, Kalender über den Prinzipal, Anlegen ohne If-None-Match, Ändern mit If-Match", async () => {
    const g = google();
    const client = googleCalDavClient("ann@gmail.com", async () => "t1", g.fetch);
    expect(googleCalDavServer("ann@gmail.com")).toBe("https://apidata.googleusercontent.com/caldav/v2/ann%40gmail.com/user");
    const cals = await client.calendars();
    // Google meldet keine Rechte (RFC 3744 fehlt dort): alle Kalender gelten als schreibbar, bis Google ablehnt.
    expect(cals).toEqual([
      { url: "https://apidata.googleusercontent.com/caldav/v2/ann%40gmail.com/events/", name: "ann@gmail.com", readOnly: false },
      { url: "https://apidata.googleusercontent.com/caldav/v2/team%40group.calendar.google.com/events/", name: "Team", readOnly: false },
    ]);
    expect(g.calls.every((c) => c.headers.Authorization === "Bearer t1")).toBe(true);

    const host = caldavToolHost(caldavApiOf(async () => [{ info: { id: "g1", name: "Google Calendar", user: "ann@gmail.com", server: googleCalDavServer("ann@gmail.com"), auth: "google" as const }, client }]), { now: () => NOW, zone: "Europe/Berlin" });
    const created = await host.call("calendar_create_event", { title: "Dentist", start: "2026-12-14T09:00:00+01:00" });
    expect(created.isError).toBe(false);
    const id = /id: (\S+)/.exec(created.text)![1]!;
    expect(id.startsWith(cals[0]!.url)).toBe(true);
    expect(g.calls.at(-1)!.headers).not.toHaveProperty("If-None-Match");
    expect((await host.call("calendar_update_event", { id, title: "Dentist (moved)", ifVersion: '"g1"' })).text).toBe('Updated "Dentist (moved)".');
    expect(g.calls.at(-1)!.headers["If-Match"]).toBe('"g1"');
    // Fassung von gestern: nichts wird geschrieben.
    const stale = await host.call("calendar_update_event", { id, title: "Overwritten", ifVersion: '"g1"' });
    expect(stale.isError).toBe(true);
    expect(g.files.get(id)!.ics).toContain("SUMMARY:Dentist (moved)");
  });

  it("Google: ein abgelehntes Token wird genau einmal erneuert; hilft das nicht, heißt es „Sign in again“", async () => {
    const g = google();
    const asked: boolean[] = [];
    let current = "expired";
    const client = googleCalDavClient("ann@gmail.com", async (fresh) => { asked.push(fresh === true); if (fresh) current = "t1"; return current; }, g.fetch);
    expect(await client.calendars()).toHaveLength(2);
    // Erste Anfrage mit dem gemerkten Token (401), dann mit einem neuen; danach reicht das gemerkte.
    expect(asked).toEqual([false, true, false, false]);
    expect(g.calls.map((c) => c.headers.Authorization).slice(0, 2)).toEqual(["Bearer expired", "Bearer t1"]);

    g.valid.clear();
    const before = g.calls.length;
    const failure = await client.calendars().catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(CalDavError);
    expect(failure).toMatchObject({ status: 401, message: GOOGLE_CALENDAR_SIGN_IN });
    expect(GOOGLE_CALENDAR_SIGN_IN).toBe("Google no longer lets Based use this calendar. Sign in again to bring it back.");
    expect(g.calls.length - before).toBe(2);

    // Die Erneuerung selbst scheitert (Zustimmung widerrufen): derselbe Satz, ohne Anfrage an den Kalender.
    const revoked = googleCalDavClient("ann@gmail.com", async () => { throw new Error("invalid_grant"); }, g.fetch);
    await expect(revoked.calendars()).rejects.toMatchObject({ status: 401, message: GOOGLE_CALENDAR_SIGN_IN });
    // Was der Token-Geber selbst sagt (Netz weg), bleibt stehen.
    const offline = googleCalDavClient("ann@gmail.com", async () => { throw new CalDavError("Google could not be reached.", 0); }, g.fetch);
    await expect(offline.calendars()).rejects.toMatchObject({ status: 0, message: "Google could not be reached." });
  });

  it("Google: das Token geht nur an Googles CalDAV-Host; ohne Suche gilt der Hauptkalender; 403 sagt, was fehlt", async () => {
    const sent: string[] = [];
    const elsewhere = googleCalDavClient("ann@gmail.com", async () => "t1", async (url) => { sent.push(url); return { status: 207, headers: { get: () => null }, text: async () => "" }; });
    await expect(elsewhere.get("https://evil.example/caldav/v2/x.ics")).rejects.toThrow("Unexpected calendar server address.");
    await expect(elsewhere.get("http://apidata.googleusercontent.com/caldav/v2/x.ics")).rejects.toThrow("Unexpected calendar server address.");
    expect(sent).toEqual([]);

    const bare = googleCalDavClient("ann@gmail.com", async () => "t1", google({ discovery: false }).fetch);
    expect(await bare.calendars()).toEqual([{ url: googleCalDavPrimary("ann@gmail.com"), name: "ann@gmail.com", readOnly: false }]);
    expect(googleCalDavPrimary("ann@gmail.com")).toBe("https://apidata.googleusercontent.com/caldav/v2/ann%40gmail.com/events/");

    const denied = (status: number) => googleCalDavClient("ann@gmail.com", async () => "t1", async () => ({ status, headers: { get: () => null }, text: async () => "" }));
    await expect(denied(403).calendars()).rejects.toThrow(/CalDAV API is enabled/);
    await expect(denied(403).put(googleCalDavPrimary("ann@gmail.com") + "x.ics", "BEGIN:VCALENDAR")).rejects.toThrow(/may be read-only/);
    // Ein Passwort an Googles Adresse (das allgemeine CalDAV-Formular): der Hinweis nennt den richtigen Weg.
    const basic = new CalDavClient({ server: googleCalDavServer("ann@gmail.com"), user: "ann@gmail.com", password: "pw" }, async () => ({ status: 401, headers: { get: () => null }, text: async () => "" }));
    await expect(basic.calendars()).rejects.toThrow(/choose Google Calendar in Connections/);
  });

  it("ein Konto, das nicht antwortet, hält die anderen nicht auf; antwortet keines, ist das der Fehler", async () => {
    const s = fakeServer();
    const good = { info: { id: "a1", name: "iCloud", user: "ann@icloud.com", server: s.base }, client: new CalDavClient({ server: s.base, user: "ann@icloud.com", password: "pw" }, s.fetch) };
    const bad = { info: { id: "g1", name: "Google Calendar", user: "ann@gmail.com", server: googleCalDavServer("ann@gmail.com"), auth: "google" as const }, client: googleCalDavClient("ann@gmail.com", async () => { throw new Error("revoked"); }, s.fetch) };
    const api = caldavApiOf(async () => [bad, good]);
    expect((await api.calendars()).map((c) => c.name)).toEqual(["Home & Family", "Holidays"]);
    const parts = await api.byAccount();
    expect(parts.map((p) => [p.info.id, p.calendars.length, p.error instanceof CalDavError])).toEqual([["g1", 0, true], ["a1", 2, false]]);
    const host = caldavToolHost(api, { now: () => NOW, zone: "Europe/Berlin" });
    expect((await host.call("calendar_create_event", { title: "Still works", start: "2026-12-14T09:00:00+01:00" })).isError).toBe(false);
    const none = caldavApiOf(async () => [bad]);
    await expect(none.calendars()).rejects.toMatchObject({ message: GOOGLE_CALENDAR_SIGN_IN });
    expect((await caldavToolHost(none).call("calendar_list", {})).text).toBe("Calendar failed: " + GOOGLE_CALENDAR_SIGN_IN);
  });
});

describe("CalDAV: die Antwort kommt nicht an", () => {
  const OP = "4f0c1c1e-0000-4000-8000-000000000001";
  /** Der Kalenderserver schreibt, seine Antwort geht verloren; `blind`: danach antwortet er auch auf Lesen nicht. */
  function lossy() {
    const s = fakeServer(), state = { lose: "", blind: false, down: false };
    const fetch: CalDavFetch = async (url, init) => {
      if (state.down) throw new TypeError("fetch failed");
      const r = await s.fetch(url, init);
      if (init.method !== state.lose) return r;
      state.lose = "";
      state.down = state.blind;
      throw new TypeError("fetch failed");
    };
    const client = new CalDavClient({ server: s.base, user: "ann@icloud.com", password: "pw" }, fetch);
    const host = caldavToolHost(caldavApiOf(async () => [{ info: { id: "a1", name: "iCloud", user: "ann@icloud.com", server: s.base }, client }]), { now: () => NOW, zone: "Europe/Berlin" });
    return { s, state, host };
  }
  const lunch = { title: "Lunch", start: "2026-12-12T12:00:00+01:00" };
  const text = (s: ReturnType<typeof fakeServer>) => [...s.files.values()].map((f) => f.ics).join("\n");

  it("derselbe neue Termin noch einmal ist derselbe Termin", async () => {
    const { s, host } = lossy();
    const first = await host.call("calendar_create_event", lunch, undefined, OP);
    expect(first.isError).toBeFalsy();
    expect(await host.call("calendar_create_event", lunch, undefined, OP)).toEqual(first);
    expect(s.files.size).toBe(1);
    await host.call("calendar_create_event", lunch);
    expect(s.files.size).toBe(2);
  });

  it("anlegen, ändern, löschen: Based sieht nach und meldet, was geschah", async () => {
    const { s, state, host } = lossy();
    state.lose = "PUT";
    const made = await host.call("calendar_create_event", lunch);
    expect(made.text).toMatch(/^Created "Lunch"/);
    const id = /id: (\S+)/.exec(made.text)![1]!, seen = [...s.files.values()][0]!.etag;
    state.lose = "PUT";
    expect(await host.call("calendar_update_event", { id, title: "Late lunch", ifVersion: seen })).toMatchObject({ text: 'Updated "Late lunch".' });
    expect(text(s)).toContain("SUMMARY:Late lunch");
    // Dieselbe Änderung noch einmal, mit der alten Fassung: steht schon da. Eine andere bleibt ein Widerspruch.
    expect((await host.call("calendar_update_event", { id, title: "Late lunch", ifVersion: seen })).isError).toBeFalsy();
    expect(await host.call("calendar_update_event", { id, title: "Early lunch", ifVersion: seen })).toMatchObject({ isError: true, text: expect.stringMatching(/changed in another app/) });
    state.lose = "DELETE";
    expect((await host.call("calendar_delete_event", { id })).isError).toBeFalsy();
    expect((await host.call("calendar_delete_event", { id })).isError).toBeFalsy();
    expect(s.files.size).toBe(0);
  });

  it("antwortet der Anbieter gar nicht mehr, sagt die Meldung, dass es offen ist; dieselbe Handlung legt danach nichts doppelt an", async () => {
    const { s, state, host } = lossy();
    state.lose = "PUT"; state.blind = true;
    const open = await host.call("calendar_create_event", lunch, undefined, OP);
    expect(open).toMatchObject({ isError: true, text: expect.stringContaining(CALENDAR_UNSURE) });
    state.down = false;
    expect((await host.call("calendar_create_event", lunch, undefined, OP)).isError).toBeFalsy();
    expect(s.files.size).toBe(1);
  });

  it("wurde nichts geschrieben, bleibt es ein Fehler", async () => {
    const { s, state, host } = lossy();
    state.down = true;
    expect((await host.call("calendar_create_event", lunch)).isError).toBe(true);
    expect(s.files.size).toBe(0);
  });

  it("die App schickt Änderungen mit Kennung, Fragen ohne", async () => {
    const urls: string[] = [];
    const tools = httpCalDavTools({ url: "https://based.example", token: "t" }, { fetch: (async (url: string) => { urls.push(url); throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch });
    expect((await tools.call("calendar_create_event", lunch)).text).toContain(CALENDAR_UNSURE);
    expect((await tools.call("calendar_find", {})).text).not.toContain(CALENDAR_UNSURE);
    expect(urls[0]).toMatch(/\/calendar\/v1\/tool\?op=[\w-]{36}$/);
    expect(urls[1]).toMatch(/\/calendar\/v1\/tool$/);
  });
});
