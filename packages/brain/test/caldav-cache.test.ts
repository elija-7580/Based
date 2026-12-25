// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verbundene Kalender zügig lesen (caldav-cache.ts): gezählt werden Anfragen an nachgestellte CalDAV-Server.
import { describe, expect, it } from "vitest";
import { CalDavCache, CalDavClient, caldavApiOf, caldavToolHost, type CalDavFetch } from "../src/calendar/index.js";

const DAY = 86_400_000, MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 14, 8);
const WEEK: [number, number] = [NOW, NOW + 7 * DAY];
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");
const ics = (uid: string, title: string, start: number) => `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nSUMMARY:${title}\r\nDTSTART:${stamp(start)}\r\nDTEND:${stamp(start + 3_600_000)}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

/** Ein CalDAV-Server mit `n` Kalendern, je einem Termin; `gate` hält Antworten auf. */
function dav(host: string, n = 8, o: { tags?: boolean } = {}) {
  const files = new Map<string, string>(), tags = new Map<string, number>(), calls: string[] = [];
  const s = { host, files, tags, calls, home: "/h/", moved: false, down: false, limit: false, tagged: o.tags !== false, running: 0, most: 0, gate: undefined as ((call: string) => Promise<void> | undefined) | undefined,
    set(path: string, text: string) { files.set(path, text); const cal = path.replace(/[^/]*$/, ""); tags.set(cal, (tags.get(cal) ?? 0) + 1); },
    count: (method: string) => calls.filter((c) => c.startsWith(method)).length,
    clear() { calls.length = 0; } };
  for (let i = 0; i < n; i++) s.set(`/h/c${i}/a.ics`, ics(`a${i}`, `Event ${i}`, NOW + DAY));
  const ms = (b: string) => `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/">${b}</d:multistatus>`;
  const ok = (href: string, prop: string) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${prop}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const answer = (method: string, path: string, body: string): [number, string] => {
    if (method === "PROPFIND" && path === "/") return [207, ms(ok("/", "<d:current-user-principal><d:href>/p/</d:href></d:current-user-principal>"))];
    if (method === "PROPFIND" && path === "/p/") return [207, ms(ok("/p/", `<c:calendar-home-set><d:href>${s.home}</d:href></c:calendar-home-set>`))];
    if (method === "PROPFIND" && path === s.home) return [207, ms([...tags].map(([href, tag]) => ok(href, `<d:displayname>${href}</d:displayname><d:resourcetype><d:collection/><c:calendar/></d:resourcetype>${s.tagged ? `<cs:getctag>${tag}</cs:getctag>` : ""}`)).join(""))];
    if (method === "REPORT") {
      const [from, to] = /start="(\w+)" end="(\w+)"/.exec(body)!.slice(1);
      if (s.limit && Number(to!.slice(0, 8)) - Number(from!.slice(0, 8)) > 10) return [403, ""];
      return [207, ms([...files].filter(([p, f]) => p.startsWith(path) && /DTSTART:(\w+)/.exec(f)![1]! < to! && /DTEND:(\w+)/.exec(f)![1]! > from!).map(([p, f]) => ok(p, `<d:getetag>"1"</d:getetag><c:calendar-data>${f}</c:calendar-data>`)).join(""))];
    }
    if (method === "PUT") { s.set(path, body); return [201, ""]; }
    return [404, ""];
  };
  const fetch: CalDavFetch = async (url, init) => {
    const path = new URL(url).pathname, call = `${init.method} ${path}`;
    calls.push(call);
    s.most = Math.max(s.most, ++s.running);
    try {
      await (s.gate?.(call) ?? new Promise((r) => setTimeout(r, 0)));
      if (s.down) throw new Error("fetch failed");
      const [status, text] = answer(init.method, path, init.body ?? "");
      return { status, headers: { get: () => null }, text: async () => text };
    } finally { s.running--; }
  };
  const account = { info: { id: host, name: host, user: "ann", server: `https://${host}/` }, client: new CalDavClient({ server: `https://${host}/`, user: "ann", password: "p" }, fetch) };
  return Object.assign(s, { account });
}
function setup(...servers: ReturnType<typeof dav>[]) {
  const clock = { now: NOW };
  const cache = new CalDavCache({ now: () => clock.now, graceMs: 20 });
  const api = caldavApiOf(async () => servers.map((s) => s.account), { cache });
  const titles = async (w = WEEK, o: { partial?: boolean; strict?: boolean } = {}) => {
    const parts = await api.window(w[0], w[1], o);
    return parts.flatMap((p) => p.calendars.flatMap((c) => c.files.flatMap((f) => f.ics.events({ fromMs: w[0], toMs: w[1], zone: "UTC" }).map((e) => e.title)))).sort();
  };
  return { clock, api, titles, later: (ms: number) => { clock.now += ms; } };
}

describe("CalDAV mit Stand", () => {
  it("unverändert kostet ein Blick eine Anfrage; geändert nur den einen Kalender dazu", async () => {
    const s = dav("a.test"), t = setup(s);
    expect(await t.titles()).toHaveLength(8);
    expect([s.count("PROPFIND"), s.count("REPORT")]).toEqual([3, 8]);
    expect(s.most).toBeGreaterThan(1);
    expect(s.most).toBeLessThanOrEqual(6);
    s.clear(); t.later(5 * MINUTE);
    expect(await t.titles()).toHaveLength(8);
    expect(s.calls).toEqual(["PROPFIND /h/"]);
    // Die nächste Woche liegt im selben Abruf.
    s.clear(); t.later(MINUTE);
    expect(await t.titles([NOW + 7 * DAY, NOW + 14 * DAY])).toEqual([]);
    expect(s.calls).toEqual(["PROPFIND /h/"]);
    s.set("/h/c3/b.ics", ics("b", "From the phone", NOW + 2 * DAY));
    s.clear(); t.later(5 * MINUTE);
    expect(await t.titles()).toContain("From the phone");
    expect(s.calls).toEqual(["PROPFIND /h/", "REPORT /h/c3/"]);
    // Auch bei gleichem Stand wird nach einer Viertelstunde ganz gelesen.
    s.clear(); t.later(16 * MINUTE);
    await t.titles();
    expect(s.count("REPORT")).toBe(8);
  });

  it("nennt der Server keinen Stand, wird jedes Mal gelesen und nichts verpasst", async () => {
    const s = dav("a.test", 2, { tags: false }), t = setup(s);
    await t.titles();
    s.files.set("/h/c0/b.ics", ics("b", "New", NOW + 2 * DAY));
    s.clear(); t.later(2000);
    expect(await t.titles()).toContain("New");
    expect(s.calls).toEqual(["REPORT /h/c0/", "REPORT /h/c1/"]);
  });

  it("eine Buchung (`strict`) geht am Gemerkten vorbei, auch wenn der Stand gleich blieb", async () => {
    const s = dav("a.test", 2), t = setup(s);
    await t.titles();
    s.files.set("/h/c0/b.ics", ics("b", "Busy", NOW + 2 * DAY)); // Stand (CTag) bleibt gleich
    expect(await t.titles(WEEK, { strict: true })).toContain("Busy");
    s.down = true;
    await expect(t.titles(WEEK, { strict: true })).rejects.toThrow(/could not be reached/);
  });

  it("eigene Änderungen gelten sofort, auch gegen eine Abfrage, die schon läuft", async () => {
    const s = dav("a.test", 2), t = setup(s);
    await t.titles();
    t.later(5 * MINUTE);
    let open = () => {};
    const held = new Promise<void>((r) => { open = r; });
    s.gate = (call) => (call.startsWith("PROPFIND") ? held : undefined);
    const before = t.titles();
    s.gate = undefined;
    const tools = caldavToolHost(t.api, { now: () => t.clock.now });
    expect((await tools.call("calendar_create_event", { calendar: "https://a.test/h/c1/", title: "Mine", start: "2026-12-16T10:00:00Z" })).isError).toBe(false);
    s.tags.set("/h/c1/", 1); // selbst ein Server, dessen Stand hinterherhinkt
    expect(await t.titles()).toContain("Mine");
    open();
    await before;
    expect(await t.titles()).toContain("Mine");
  });

  it("zieht der Kalender um, wird neu gesucht", async () => {
    const s = dav("a.test", 2), t = setup(s);
    await t.titles();
    s.home = "/new/"; s.clear(); t.later(5 * MINUTE);
    expect(await t.titles()).toHaveLength(2);
    expect(s.calls).toEqual(["PROPFIND /h/", "PROPFIND /", "PROPFIND /p/", "PROPFIND /new/"]);
  });

  it("lehnt der Server ganze Monate ab, fragt Based genau das Fenster – auch wer gerade mitliest", async () => {
    const s = dav("a.test", 1), t = setup(s);
    s.limit = true;
    s.set("/h/c0/b.ics", ics("b", "Later", NOW + 9 * DAY));
    const [week, next] = await Promise.all([t.titles(), t.titles([NOW + 7 * DAY, NOW + 14 * DAY])]);
    expect(week).toEqual(["Event 0"]);
    expect(next).toEqual(["Later"]);
  });

  it("ein totes Konto hält weder die anderen noch einen neuen Termin dort auf; seine Antwort kommt nach", async () => {
    const dead = dav("dead.example", 2), live = dav("live.test", 2), t = setup(dead, live);
    let open = () => {};
    const held = new Promise<void>((r) => { open = r; });
    dead.gate = () => held;
    const first = await t.api.window(...WEEK, { partial: true });
    expect(first.map((p) => [p.pending === true, p.calendars.length])).toEqual([[true, 0], [false, 2]]);
    // Schreiben im anderen Konto fragt das tote gar nicht.
    dead.clear();
    const tools = caldavToolHost(t.api, { now: () => t.clock.now });
    expect((await tools.call("calendar_create_event", { calendar: "https://live.test/h/c0/", title: "X", start: "2026-12-16T10:00:00Z" })).isError).toBe(false);
    expect(dead.calls).toEqual([]);
    open();
    await new Promise((r) => setTimeout(r, 10));
    const second = await t.api.window(...WEEK, { partial: true });
    expect(second.map((p) => [p.pending === true, p.calendars.length])).toEqual([[false, 2], [false, 2]]);
  });

  it("ein Konto, das nicht antwortet, wird je Blick einmal gefragt, nicht je Kalender der anderen", async () => {
    const dead = dav("dead.example", 2), live = dav("live.test"), t = setup(dead, live);
    dead.down = true;
    const parts = await t.api.window(...WEEK, { partial: true });
    expect(parts.map((p) => [p.error !== undefined, p.calendars.length])).toEqual([[true, 0], [false, 8]]);
    expect(dead.calls).toHaveLength(1);
  });
});
