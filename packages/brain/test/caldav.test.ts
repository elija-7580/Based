// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { CALDAV_PRESETS, CalDavClient, caldavApiOf, caldavToolHost, eventICS, hasGuests, isRecurring, parseMultistatus, replaceEvent, uidOf, unreachableHint, type CalDavFetch } from "../src/calendar/index.js";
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
});
