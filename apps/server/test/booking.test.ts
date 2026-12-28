// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { Script } from "node:vm";
import { afterEach, expect, it, vi } from "vitest";
import { addCompanyPolicySource } from "@based/brain";
import { changeWorkspaceEvent, workspaceEvents } from "@based/brain/calendar";
import { createApp, type App } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { TOKEN } from "./helpers.js";

const root = "/calendar/v1/booking-links";
const path = "/share/v1/booking";
const startMs = Date.UTC(2027, 0, 10, 10);
const slot = { startMs, endMs: startMs + 1800000 };
const next = { startMs: slot.endMs, endMs: slot.endMs + 1800000 };
const input = { title: "Intro", zone: "Europe/Vienna", slots: [slot, next] };
const visitor = { name: "A. Guest", email: "guest@example.com", startMs, key: "v".repeat(25) };
let app: App;
afterEach(async () => { vi.restoreAllMocks(); await app?.close(); });

function fixture(shareURL = "https://share.example") {
  let now = startMs - 86400000;
  app = createApp({ token: TOKEN, db: ":memory:", compactEvery: false, scheduleEvery: false, log: silentLogger, shareURL, nowMillis: () => now });
  const call = async (method: string, url: string, value?: object, scope: "owner" | "none" | "public" = "owner", from = "") => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(value ?? {}))]), {
      method, url, headers: scope === "owner" ? { authorization: "Bearer " + TOKEN } : from ? { "x-forwarded-for": from } : {},
      socket: { remoteAddress: "127.0.0.1" },
    });
    let status = 0, body = "";
    const headers: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
      setHeader(key: string, value: string) { headers[key] = value; },
      writeHead(code: number) { status = code; },
      end(value: Buffer) { body = value?.toString() ?? ""; },
    });
    await (scope === "public" ? app.router.handlePublic : app.router.handle)(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    return { status, body, headers, data: () => JSON.parse(body) };
  };
  const create = async (singleUse = true) => {
    const result = await call("POST", root, { ...input, singleUse });
    expect(result.status).toBe(201);
    const data = result.data();
    return { id: data.id, url: data.url, secret: new URL(data.url).hash.slice(1) };
  };
  const reserve = (secret: string, opts = {}, from = "") => call("POST", path + "/reserve", { ...visitor, secret, ...opts }, "public", from);
  const slots = (secret: string) => call("POST", path + "/slots", { secret }, "public");
  return { create, reserve, slots, call, advance: (ms: number) => { now += ms; } };
}

it("keeps ownership routes private and exposes only the public title and chosen times", async () => {
  const { call, create, slots } = fixture();
  expect((await call("POST", root, input, "none")).status).toBe(401);
  expect((await call("GET", root, {}, "public")).status).toBe(404);
  expect((await call("POST", root, { ...input, slots: [slot, slot] })).status).toBe(400);
  const link = await create();
  expect(link.url.split("#")[0]).toBe("https://share.example" + path);
  expect((await call("GET", root)).body).not.toContain(link.secret);
  const page = await call("GET", path, {}, "public");
  expect(page.status).toBe(200);
  expect(page.headers["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
  expect(page.headers["Referrer-Policy"]).toBe("no-referrer");
  expect(page.body).not.toContain(link.secret);
  expect(() => new Script(page.body.match(/<script[^>]*>([^]*?)<\/script>/)![1]!)).not.toThrow();
  changeWorkspaceEvent(app.sync.store, { kind: "create", fields: { ...slot, title: "Private customer", allDay: false } });
  expect((await slots(link.secret)).data()).toEqual({ title: "Intro", slots: [next] });
  expect((await slots("invalid")).status).toBe(410);
});

it("refuses unsafe gateways and never uses an untrusted request host", async () => {
  const { call } = fixture("http://outside.example");
  expect((await call("GET", root)).data().configured).toBe(false);
  expect((await call("POST", root, input)).status).toBe(503);
});

it("checks collisions across links, syncs exactly once and handles a lost confirmation", async () => {
  const { create, reserve, slots } = fixture();
  const first = await create(), second = await create(false);
  expect((await reserve(first.secret, { startMs: startMs + 1 })).status).toBe(409);
  expect((await reserve(first.secret, { email: "wrong" })).status).toBe(400);
  const results = await Promise.all([reserve(first.secret), reserve(second.secret)]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  const winner = results[0]!.status === 201 ? first : second;
  expect((await reserve(winner.secret)).data()).toEqual({ title: "Intro", ...slot });
  expect(workspaceEvents(app.sync.store)).toHaveLength(1);
  expect(workspaceEvents(app.sync.store)[0]?.title).toContain(visitor.email);
  expect(app.sync.info().seq).toBeGreaterThan(0);
  if (winner === first) expect((await slots(first.secret)).status).toBe(410);
  expect((await reserve(second.secret, { startMs: next.startMs })).status).toBe(201);
  expect(workspaceEvents(app.sync.store)).toHaveLength(2);
  expect((await slots(second.secret)).body).not.toContain(visitor.email);
});

it("refuses a revoked or expired link without deleting existing events", async () => {
  const { create, reserve, slots, call, advance } = fixture();
  const a = await create(false), b = await create();
  expect((await reserve(a.secret)).status).toBe(201);
  await call("DELETE", root + "/" + a.id);
  expect((await slots(a.secret)).status).toBe(410);
  expect((await reserve(a.secret, { startMs: next.startMs })).status).toBe(410);
  advance(2 * 86400000);
  expect((await slots(b.secret)).status).toBe(410);
  expect(workspaceEvents(app.sync.store)).toHaveLength(1);
});

it("checks changed provider availability and fails closed on an outage or disconnection", async () => {
  const { create, reserve } = fixture();
  const accounts = vi.spyOn(app.caldav, "accounts").mockReturnValue([{ id: "cal", user: "test", server: "https://dav.example", name: "Cal" }]);
  vi.spyOn(app.caldav, "credentials").mockReturnValue({ server: "https://dav.example", user: "test", password: "fake" });
  const calendars = [{ id: "calendar", name: "Private", readOnly: true }];
  const events = vi.spyOn(app.caldav, "events").mockResolvedValue({ calendars, events: [] });
  const link = await create();
  events.mockResolvedValueOnce({ calendars, events: [{ id: "other", title: "Private", allDay: false, ...slot }] });
  expect((await reserve(link.secret)).status).toBe(409);
  events.mockRejectedValueOnce(new Error("provider unavailable"));
  expect((await reserve(link.secret)).status).toBe(503);
  accounts.mockReturnValue([]);
  expect((await reserve(link.secret)).status).toBe(503);
  expect(workspaceEvents(app.sync.store)).toEqual([]);
});

it("uses the offer zone for all-day exceptions and considers recurring events on the actual reserved date", async () => {
  const { create, reserve, slots } = fixture();
  const day = 86_400_000;
  changeWorkspaceEvent(app.sync.store, { kind: "create", fields: {
    title: "Flexible", allDay: false, ...slot, free: true,
  } });
  const link = await create(false);
  expect((await slots(link.secret)).data().slots).toHaveLength(2);
  changeWorkspaceEvent(app.sync.store, { kind: "create", fields: {
    title: "Regular", allDay: false, zone: "Europe/Vienna", recurrence: { frequency: "weekly" },
    startMs: startMs - day * 7, endMs: slot.endMs - day * 7,
  } });
  expect((await slots(link.secret)).data().slots).toEqual([next]);
  expect((await reserve(link.secret)).status).toBe(409);
  changeWorkspaceEvent(app.sync.store, { kind: "create", fields: {
    title: "Time off", allDay: true, zone: "Pacific/Auckland",
    startMs: Date.parse("2027-01-10T00:00:00+13:00"), endMs: Date.parse("2027-01-11T00:00:00+13:00"),
  } });
  expect((await reserve(link.secret, { startMs: next.startMs })).status).toBe(409);
});

it("offers a booked time again once the host deletes or moves the event, and counts only live bookings", async () => {
  const { create, reserve, slots, call } = fixture();
  const single = await create(), many = await create(false);
  const booked = () => call("GET", root).then((r) => (r.data().links as { id: string; bookings: number }[]).map((l) => [l.id, l.bookings]));
  expect((await reserve(many.secret)).status).toBe(201);
  expect((await slots(many.secret)).data().slots).toEqual([next]);
  const [event] = workspaceEvents(app.sync.store);
  // Moved to the other offered time: the first is free again, the second is taken by the event itself.
  changeWorkspaceEvent(app.sync.store, { kind: "update", ref: event!.ref!, fields: { title: event!.title, allDay: false, ...next } });
  expect((await slots(many.secret)).data().slots).toEqual([slot]);
  expect(await booked()).toContainEqual([many.id, 0]);
  changeWorkspaceEvent(app.sync.store, { kind: "delete", ref: workspaceEvents(app.sync.store)[0]!.ref! });
  expect((await slots(many.secret)).data().slots).toEqual([slot, next]);
  // A link that closes after its first booking opens again when that booking is cancelled.
  expect((await reserve(single.secret, { key: "w".repeat(25) })).status).toBe(201);
  expect((await slots(single.secret)).status).toBe(410);
  expect(await booked()).toContainEqual([single.id, 1]);
  changeWorkspaceEvent(app.sync.store, { kind: "delete", ref: workspaceEvents(app.sync.store)[0]!.ref! });
  expect((await slots(single.secret)).data().slots).toEqual([slot, next]);
  expect((await reserve(single.secret, { name: "B. Guest", key: "x".repeat(25) })).status).toBe(201);
  expect(workspaceEvents(app.sync.store).map((e) => e.title)).toEqual(["Intro · B. Guest (guest@example.com)"]);
});

it("keeps bookings made before events were remembered", async () => {
  const { create, slots } = fixture();
  const link = await create(false);
  app.sync.db.run("INSERT INTO booking_claims(link,start,receipt) VALUES(?,?,?)", [link.id, startMs, "older"]);
  expect((await slots(link.secret)).data().slots).toEqual([next]);
});

// Stirbt der Server zwischen den zwei Schreibschritten einer Buchung, bleibt „pending“ ohne Termin stehen.
it("does not let a claim left behind by a crashed booking block a single-use link", async () => {
  const { create, reserve, slots, call } = fixture();
  const link = await create();
  app.sync.db.run("INSERT INTO booking_claims(link,start,receipt) VALUES(?,?,?)", [link.id, startMs, "pending"]);
  expect((await slots(link.secret)).data().slots).toEqual([slot, next]);
  expect((await call("GET", root)).data().links[0].bookings).toBe(0);
  expect((await reserve(link.secret)).status).toBe(201);
  expect(workspaceEvents(app.sync.store)).toHaveLength(1);
});

it("shows connected calendars on the public page without asking the provider on every visit", async () => {
  const { create, reserve, slots, advance } = fixture();
  vi.spyOn(app.caldav, "accounts").mockReturnValue([{ id: "cal", user: "test", server: "https://dav.example", name: "Cal" }]);
  vi.spyOn(app.caldav, "credentials").mockReturnValue({ server: "https://dav.example", user: "test", password: "fake" });
  const calendars = [{ id: "calendar", name: "Private", readOnly: true }];
  const events = vi.spyOn(app.caldav, "events").mockResolvedValue({ calendars, events: [] });
  const link = await create(false);
  expect(events).toHaveBeenCalledTimes(1);
  // Added in another app after the link was made: the visitor no longer sees that time, and never its title.
  events.mockResolvedValue({ calendars, events: [{ id: "other", title: "Private customer", allDay: false, ...slot }] });
  const first = await slots(link.secret);
  expect(first.data()).toEqual({ title: "Intro", slots: [next] });
  expect(first.body).not.toContain("Private customer");
  await slots(link.secret);
  expect(events).toHaveBeenCalledTimes(2);
  // Removed again: a conflict at booking drops the remembered answer so the reloaded page is current.
  events.mockResolvedValue({ calendars, events: [{ id: "other", title: "Private customer", allDay: false, ...next }] });
  expect((await slots(link.secret)).data().slots).toEqual([next]);
  expect((await reserve(link.secret, { startMs: next.startMs })).status).toBe(409);
  expect((await slots(link.secret)).data().slots).toEqual([slot]);
  advance(31000);
  events.mockRejectedValue(new Error("provider unavailable"));
  const down = await slots(link.secret);
  expect(down.status).toBe(503);
  expect(down.data().error).toBe("Calendar availability could not be verified. Please try again later.");
  // Auch bei einem Ausfall gilt die halbe Minute: weitere Aufrufe fragen den Anbieter nicht neu.
  const asked = events.mock.calls.length;
  expect((await slots(link.secret)).status).toBe(503);
  expect(events).toHaveBeenCalledTimes(asked);
  advance(31000);
  events.mockResolvedValue({ calendars, events: [] });
  expect((await slots(link.secret)).status).toBe(200);
  expect(events).toHaveBeenCalledTimes(asked + 1);
});

// Elija, 24.12.2026: der Agent soll Scheduling-Links anlegen und ausschicken können.
it("lets an agent create, list and remove a scheduling link from working hours, skipping busy times and weekends", async () => {
  const { call } = fixture();
  const tools = app.bookingTools;
  expect(tools.specs.map((s) => s.name)).toEqual(["booking_link_list", "booking_link_create", "booking_link_delete"]);
  expect(tools.isWrite("booking_link_list")).toBe(false);
  expect(tools.isWrite("booking_link_create")).toBe(true);
  // Montag 11.1.2027, 10:00 bis 10:30 in Wien ist belegt.
  const busy = Date.UTC(2027, 0, 11, 9);
  changeWorkspaceEvent(app.sync.store, { kind: "create", fields: { title: "Standup", startMs: busy, endMs: busy + 1800000, allDay: false } });
  // Samstag 9.1. bis Montag 11.1., 09:00 bis 11:00, je 30 Minuten: das Wochenende fällt weg, am Montag bleiben drei von vier.
  const made = await tools.call("booking_link_create", { title: "Intro call", from: "2027-01-09", to: "2027-01-11", dayStart: "09:00", dayEnd: "11:00", zone: "Europe/Vienna" });
  expect(made.isError).toBe(false);
  const link = JSON.parse(made.text);
  expect(link.url).toMatch(/^https:\/\/share\.example\/share\/v1\/booking#[\w-]{43}$/);
  expect(link.slotsOffered).toBe(3);
  const shown = (await call("POST", path + "/slots", { secret: new URL(link.url).hash.slice(1) }, "public")).data();
  expect(shown.slots.map((s: { startMs: number }) => s.startMs)).toEqual([Date.UTC(2027, 0, 11, 8), Date.UTC(2027, 0, 11, 8, 30), Date.UTC(2027, 0, 11, 9, 30)]);

  // Zweite Meinung zu PR 364: 256 Zeiten gelten erst nach dem Abzug belegter Zeiten, und der Agent erfährt, wo der Link endet.
  // 4.1. bis 5.3.2027, 16 Zeiten je Werktag: die ersten 16 Werktage (bis 25.1.) sind belegt, angeboten wird ab 26.1.
  changeWorkspaceEvent(app.sync.store, { kind: "create", fields: { title: "Away", startMs: Date.UTC(2027, 0, 4, 6), endMs: Date.UTC(2027, 0, 25, 20), allDay: false } });
  const long = JSON.parse((await tools.call("booking_link_create", { title: "Long range", from: "2027-01-04", to: "2027-03-05", zone: "Europe/Vienna" })).text);
  expect(long).toMatchObject({ slotsOffered: 256, truncated: true, timesLeftOut: 208, lastSlot: new Date(Date.UTC(2027, 1, 16, 15, 30)).toISOString() });
  expect(long.note).toContain("2027-03-05");
  expect(long.note).toContain("booked twice");
  expect((await tools.call("booking_link_delete", { id: long.id })).isError).toBe(false);

  const listed = JSON.parse((await tools.call("booking_link_list", {})).text);
  expect(listed.links).toEqual([expect.objectContaining({ id: link.id, title: "Intro call", bookings: 0, singleUse: true })]);
  // Die Adresse steht nur beim Anlegen da.
  expect(JSON.stringify(listed)).not.toContain(new URL(link.url).hash.slice(1));

  for (const bad of [{ title: "x", from: "2027-01-11", to: "2027-01-09" }, { title: "x", from: "2027-01-11", to: "2027-01-11", zone: "Mars/Olympus" },
    { title: "x", from: "2027-01-11", to: "2027-01-11", dayStart: "9", dayEnd: "17:00" }, { title: "x", from: "2027-01-09", to: "2027-01-10" }])
    expect((await tools.call("booking_link_create", bad)).isError).toBe(true);

  expect((await tools.call("booking_link_delete", { id: link.id })).isError).toBe(false);
  expect((await tools.call("booking_link_delete", { id: link.id })).isError).toBe(true);
  expect(JSON.parse((await tools.call("booking_link_list", {})).text).links).toEqual([]);
});

it("tells the agent when the server has no public address for scheduling links", async () => {
  fixture("");
  const made = await app.bookingTools.call("booking_link_create", { title: "Intro", from: "2027-01-11", to: "2027-01-11" });
  expect(made.isError).toBe(true);
  expect(made.text).toContain("BASED_SHARE_URL");
  expect(JSON.parse((await app.bookingTools.call("booking_link_list", {})).text).configured).toBe(false);
});

it("runs the scheduling link tools for the app's chat, for the owner only", async () => {
  const { call, slots } = fixture();
  expect((await call("GET", root)).data()).toMatchObject({ configured: true, tools: true });
  const run = (name: string, input: object = {}, scope: "owner" | "none" | "public" = "owner") => call("POST", root + "/tool", { name, input }, scope);
  const args = { title: "Intro call", from: "2027-01-11", to: "2027-01-11", dayStart: "09:00", dayEnd: "10:00", zone: "Europe/Vienna" };
  expect((await run("booking_link_create", args, "none")).status).toBe(401);
  expect((await run("booking_link_create", args, "public")).status).toBe(404);
  expect((await run("mail_send")).status).toBe(400);
  const made = (await run("booking_link_create", args)).data();
  expect(made.isError).toBe(false);
  const link = JSON.parse(made.text);
  expect((await slots(new URL(link.url).hash.slice(1))).data().slots).toHaveLength(2);
  expect((await run("booking_link_create", { title: "x", from: "bad", to: "bad" })).data()).toMatchObject({ isError: true });
  expect((await run("booking_link_delete", { id: link.id })).data().isError).toBe(false);
  expect((await slots(new URL(link.url).hash.slice(1))).status).toBe(410);
});

it("the app's tools stop where the owner's rules say so, the user's own links do not", async () => {
  const { call, create } = fixture();
  const off = addCompanyPolicySource(() => ({ v: 1, groups: { share: "deny" } }));
  try {
    const refused = await call("POST", root + "/tool", { name: "booking_link_create", input: { title: "Intro", from: "2027-01-09", to: "2027-01-11" } });
    expect(refused.data()).toMatchObject({ isError: true, text: expect.stringContaining("Not allowed on this server") });
    expect((await call("POST", root + "/tool", { name: "booking_link_list", input: {} })).data().isError).toBe(false);
    expect((await create()).id).toBeTruthy();
  } finally { off(); }
});

it("limits one visitor, not everyone who books on the same link", async () => {
  const { call, reserve, advance } = fixture();
  const slots = Array.from({ length: 200 }, (_, i) => ({ startMs: startMs + i * 1800000, endMs: startMs + (i + 1) * 1800000 }));
  const made = (await call("POST", root, { ...input, slots, singleUse: false })).data();
  const secret = new URL(made.url).hash.slice(1);
  let at = 0;
  const book = async (from: string) => (await reserve(secret, { startMs: slots[at++]!.startMs }, from)).status;
  for (let i = 0; i < 20; i++) expect(await book("203.0.113." + i)).toBe(201);
  const one = [];
  for (let i = 0; i < 14; i++) one.push(await book("203.0.113.99"));
  expect(one).toEqual([...Array(12).fill(201), 429, 429]);
  expect(await book("203.0.113.98")).toBe(201);
  // A proxy that does not name the visitor stands for everyone: only the limit of the link counts.
  for (let i = 0; i < 87; i++) expect(await book("")).toBe(201);
  expect(await book("")).toBe(429);
  advance(60_000);
  expect(await book("")).toBe(201);
});
