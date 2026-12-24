// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { changeWorkspaceEvent, deviceZone, fromWall, wallAt, workspaceEvents, zoneKnown } from "@based/brain/calendar";
import type { JSONValue, ToolHost, ToolResult, ToolSpec } from "@based/brain";
import type { WorkspaceStore } from "@based/core";
import type { SqlDatabase } from "@based/sync";
import { bookingPage } from "./booking-page.js";
import type { Router } from "./router.js";

interface Slot { startMs: number; endMs: number }
interface Offer { title: string; slots: Slot[]; zone: string; singleUse: boolean; accounts: string[] }
export interface BookingSources {
  db: SqlDatabase;
  store: WorkspaceStore;
  now?: (() => number) | undefined;
  shareURL?: string | undefined;
  providers?: {
    accounts(): string[];
    busy(fromMs: number, toMs: number, zone: string): Promise<Slot[]>;
  } | undefined;
}
const day = 86400000;
const root = "/calendar/v1/booking-links";
const page = "/share/v1/booking";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const reply = (json: unknown, status = 200) => ({ json, status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
const fail = (error: string, status: number) => reply({ error }, status);
const gone = () => fail("This link is no longer available.", 410);
const conflict = () => fail("That time is no longer available. Choose another time.", 409);
const unavailable = () => fail("Calendar availability could not be verified. Please try again later.", 503);
function parse(body: Buffer): Record<string, unknown> {
  try { return JSON.parse(body.toString("utf8")) ?? {}; } catch { return {}; }
}
function text(value: unknown, max: number) {
  return typeof value === "string" && value.length <= max && !/[\p{Cc}\p{Cf}<>]/u.test(value) ? value.trim() : "";
}
function baseURL(raw?: string) {
  try {
    const u = new URL(raw ?? "");
    if (u.protocol === "https:" && !u.username && !u.password && !u.search && !u.hash)
      return u.href.replace(/\/+$/, "");
  } catch { /* Sharing is optional. Never infer a public host from an incoming Host header. */ }
  return undefined;
}
function free(slot: Slot, busy: (Slot & { free?: boolean })[]) {
  return !busy.some((event) => !event.free && event.startMs < slot.endMs && slot.startMs < event.endMs);
}

export function registerBookingRoutes(router: Router, { db, store, providers, shareURL, now = Date.now }: BookingSources) {
  const base = baseURL(shareURL);
  db.exec(`CREATE TABLE IF NOT EXISTS booking_links (
    id TEXT PRIMARY KEY, hash TEXT UNIQUE NOT NULL, offer TEXT NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS booking_claims (
    link TEXT NOT NULL, start INTEGER NOT NULL, receipt TEXT NOT NULL, PRIMARY KEY(link,start)
  );`);
  // Später dazugekommen (Abnahme E3): die Buchung merkt sich ihren Termin. Ältere Dateien werden ergänzt, nie neu angelegt.
  if (!db.all("PRAGMA table_info(booking_claims)").some((column) => column.name === "event"))
    db.exec("ALTER TABLE booking_claims ADD COLUMN event TEXT");
  const prune = () => {
    db.run("DELETE FROM booking_links WHERE expires <= ?", [now()]);
    db.run("DELETE FROM booking_claims WHERE link NOT IN (SELECT id FROM booking_links)");
  };
  const span = (offer: Offer) => ({ fromMs: offer.slots[0]!.startMs, toMs: offer.slots.at(-1)!.endMs, zone: offer.zone });
  /** A booking holds its time only while its event still occupies it. When the host deletes or moves the event, or
   * marks it free, the time is offered again. Bookings from before the `event` column keep their time. */
  function claims(id: string, offer: Offer) {
    // „pending“ steht nur zwischen zwei Schreibschritten ohne await in /reserve. Wer es hier liest, sieht den Rest eines
    // abgebrochenen Prozesses: kein Termin, keine Bestätigung. Die Zeile darf einen Einmal-Link nicht sperren.
    db.run("DELETE FROM booking_claims WHERE link=? AND receipt=?", [id, "pending"]);
    const rows = db.all("SELECT start,receipt,event FROM booking_claims WHERE link=?", [id]);
    if (!rows.some((row) => typeof row.event === "string" && row.event)) return rows;
    const events = workspaceEvents(store, span(offer));
    return rows.filter((row) => {
      const slot = offer.slots.find((s) => s.startMs === row.start);
      if (typeof row.event !== "string" || !row.event || !slot) return true;
      const ref = "workspace:" + row.event;
      const held = events.some((e) => !e.free && (e.id === ref || e.seriesID === ref) && e.startMs < slot.endMs && slot.startMs < e.endMs);
      if (!held) db.run("DELETE FROM booking_claims WHERE link=? AND start=?", [id, slot.startMs]);
      return held;
    });
  }
  function resolve(hash: string) {
    const row = db.all("SELECT id,offer FROM booking_links WHERE hash=? AND expires>?", [hash, now()])[0];
    if (!row || !base) return;
    const offer = JSON.parse(String(row.offer)) as Offer;
    const id = String(row.id);
    return { id, offer, used: claims(id, offer) };
  }
  async function external(offer: Offer, range: Slot) {
    const current = providers?.accounts() ?? [];
    if (offer.accounts.some((id) => !current.includes(id))) throw new Error("Calendar disconnected");
    return providers && current.length ? providers.busy(range.startMs, range.endMs, offer.zone) : [];
  }
  // The public page shows connected calendars too. Ask a provider at most once per link in half a minute,
  // however often the page is opened. A booking always checks again.
  const shown = new Map<string, { at: number; busy: Promise<Slot[]> }>();
  function connected(id: string, offer: Offer) {
    for (const [link, entry] of shown) if (entry.at + 30000 <= now()) shown.delete(link);
    let entry = shown.get(id);
    if (!entry) {
      const { fromMs, toMs } = span(offer);
      entry = { at: now(), busy: external(offer, { startMs: fromMs, endMs: toMs }) };
      shown.set(id, entry);
      // Auch ein gescheiterter Versuch bleibt die halbe Minute gemerkt, sonst fragt jeder Aufruf den Anbieter neu.
      entry.busy.catch(() => {});
    }
    return entry.busy;
  }

  // Dieselben drei Schritte für die Routen der App und die Werkzeuge der Agenten (`bookingToolHost`).
  const list = () => {
    prune();
    const links = db.all("SELECT id,offer,expires FROM booking_links ORDER BY expires").map(({ id, offer, expires }) => {
      const saved = JSON.parse(String(offer)) as Offer;
      return { id: String(id), title: saved.title, expiresMs: Number(expires), singleUse: saved.singleUse, bookings: claims(String(id), saved).length };
    });
    return { configured: !!base, links };
  };
  const remove = (id: string) => {
    const found = db.all("SELECT id FROM booking_links WHERE id=?", [id]).length > 0;
    db.run("DELETE FROM booking_links WHERE id=?", [id]);
    db.run("DELETE FROM booking_claims WHERE link=?", [id]);
    shown.delete(id);
    return found;
  };
  // `wide` (nur für `bookingToolHost`): mehr Zeiten annehmen und erst nach dem Abzug belegter Zeiten auf 256 kürzen.
  const create = async (input: Record<string, unknown>, wide = false) => {
    if (!base) return fail("Set BASED_SHARE_URL to the HTTPS address of your Based share gate.", 503);
    const title = text(input.title, 100), zone = text(input.zone, 80);
    if (!title || !zone || !Array.isArray(input.slots) || !input.slots.length || input.slots.length > (wide ? 20000 : 256))
      return fail("Add a meeting title, time zone and up to 256 times.", 400);
    try { new Intl.DateTimeFormat("en", { timeZone: zone }); } catch { return fail("Invalid time zone.", 400); }
    const slots: Slot[] = [];
    for (const value of input.slots) {
      const { startMs, endMs } = value ?? {};
      if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs <= now() || endMs > now() + 180 * day
        || endMs - startMs < 300000 || endMs - startMs > 14400000 || startMs % 60000 || endMs % 60000) {
        return fail("Choose future times of 5 minutes to 4 hours within the next 180 days.", 400);
      }
      slots.push({ startMs, endMs });
    }
    slots.sort((a, b) => a.startMs - b.startMs);
    if (slots.some((slot, i) => i && slot.startMs < slots[i - 1]!.endMs)) return fail("Choose non-overlapping times.", 400);
    const offer: Offer = { title, slots, zone, singleUse: input.singleUse !== false, accounts: providers?.accounts() ?? [] };
    let remote: Slot[];
    try { remote = await external(offer, { startMs: slots[0]!.startMs, endMs: slots.at(-1)!.endMs }); }
    catch { return unavailable(); }
    const busy = [...workspaceEvents(store, { fromMs: slots[0]!.startMs, toMs: slots.at(-1)!.endMs, zone }), ...remote];
    const open = slots.filter((slot) => slot.startMs > now() && free(slot, busy));
    offer.slots = open.slice(0, 256);
    if (!offer.slots.length) return conflict();
    const id = randomUUID(), secret = randomBytes(32).toString("base64url");
    const expiresMs = offer.slots.at(-1)!.startMs;
    prune();
    db.run("INSERT INTO booking_links(id,hash,offer,expires) VALUES(?,?,?,?)", [id, digest(secret), JSON.stringify(offer), expiresMs]);
    return reply({ id, title, url: base + page + "#" + secret, count: offer.slots.length, ...(open.length > 256 ? { left: open.length - 256 } : {}), expiresMs, singleUse: offer.singleUse, bookings: 0 }, 201);
  };
  router.add("GET", root, () => reply(list()));
  router.add("DELETE", root + "/:id", ({ params }) => { remove(params.id!); return reply({ ok: true }); });
  router.add("POST", root, ({ body }) => create(parse(body)), { bodyLimit: 32768 });

  router.add("GET", page, () => bookingPage(), { access: "public" });
  const publicPost = { access: "public" as const, bodyLimit: 2048 };
  const attempts = new Map<string, { since: number; count: number }>();
  function publicLink(body: Buffer) {
    const values = parse(body);
    if (typeof values.secret !== "string" || !/^[\w-]{43}$/.test(values.secret)) return;
    const hash = digest(values.secret), link = resolve(hash);
    return link ? { ...link, hash, values } : undefined;
  }
  router.add("POST", page + "/slots", async ({ body }) => {
    const found = publicLink(body);
    if (!found || (found.offer.singleUse && found.used.length)) return gone();
    let remote: Slot[];
    try { remote = await connected(found.id, found.offer); } catch { return unavailable(); }
    // Read the link and the workspace after the provider answered: a booking may have arrived in between.
    const link = resolve(found.hash);
    if (!link || (link.offer.singleUse && link.used.length)) return gone();
    const busy = [...workspaceEvents(store, span(link.offer)), ...remote];
    const slots = link.offer.slots.filter((s) => s.startMs > now() && !link.used.some((r) => r.start === s.startMs) && free(s, busy));
    return reply({ title: link.offer.title, slots });
  }, publicPost);

  router.add("POST", page + "/reserve", async ({ body, signal }) => {
    const link = publicLink(body);
    if (!link) return gone();
    const { offer, values, hash, id } = link;
    const slot = offer.slots.find((s) => s.startMs === values.startMs);
    if (!slot) return conflict();
    const name = text(values.name, 80), email = text(values.email, 160), key = text(values.key, 64);
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[\w-]{20,64}$/.test(key)) return fail("Check your name and email.", 400);
    const receipt = digest(JSON.stringify([key, slot.startMs, name, email]));
    const confirmed = () => reply({ title: offer.title, ...slot }, 201);
    function prior(rows: ReturnType<typeof claims>) {
      if (rows.some((row) => row.receipt === receipt)) return confirmed();
      if (offer.singleUse && rows.length) return gone();
      if (rows.some((row) => row.start === slot!.startMs) || slot!.startMs <= now()) return conflict();
    }
    const existing = prior(link.used);
    if (existing) return existing;
    for (const [handle, bucket] of attempts) if (bucket.since + 60000 <= now()) attempts.delete(handle);
    const bucket = attempts.get(id) ?? { since: now(), count: 0 };
    attempts.set(id, bucket);
    if (++bucket.count > 12) return fail("Too many requests. Try again in one minute.", 429);
    let remote: Slot[];
    try { remote = await external(offer, slot); } catch { return unavailable(); }
    // No await below this point. Re-read the link and workspace AFTER provider I/O to prevent two clients
    // or two different links winning the same slot. A durable claim also protects retries after a restart.
    const latest = resolve(hash);
    if (!latest || signal.aborted) return gone();
    const race = prior(latest.used);
    if (race) return race;
    if (store.isReadOnly) return unavailable();
    // The page reloads its times after a conflict. Let it see what the provider says now.
    if (!free(slot, remote)) shown.delete(id);
    if (!free(slot, remote) || !free(slot, workspaceEvents(store, { fromMs: slot.startMs, toMs: slot.endMs, zone: offer.zone }))) return conflict();
    // A failed process between the two writes must never acknowledge a booking that was not persisted.
    db.run("INSERT INTO booking_claims(link,start,receipt) VALUES(?,?,?)", [id, slot.startMs, "pending"]);
    let event: string;
    try {
      event = changeWorkspaceEvent(store, { kind: "create", fields: {
        title: offer.title + " · " + name + " (" + email + ")", allDay: false, zone: offer.zone, ...slot,
      } });
    } catch {
      db.run("DELETE FROM booking_claims WHERE link=? AND start=?", [id, slot.startMs]);
      return unavailable();
    }
    db.run("UPDATE booking_claims SET receipt=?, event=? WHERE link=? AND start=?", [receipt, event, id, slot.startMs]);
    return confirmed();
  }, publicPost);
  const api: BookingApi = { list, remove, create: async (input) => { const made = await create(input, true); return { status: made.status, ...(made.json as object) }; } };
  return api;
}

/** Was die Werkzeuge der Agenten von den Buchungslinks brauchen. */
export interface BookingApi {
  list(): { configured: boolean; links: { id: string; title: string; expiresMs: number; singleUse: boolean; bookings: number }[] };
  create(input: Record<string, unknown>): Promise<{ status: number; error?: string; id?: string; url?: string; count?: number; left?: number; expiresMs?: number }>;
  remove(id: string): boolean;
}

export const BOOKING_LIST_TOOL = "booking_link_list", BOOKING_CREATE_TOOL = "booking_link_create", BOOKING_DELETE_TOOL = "booking_link_delete";
const text_ = (description: string) => ({ type: "string", description });
const BOOKING_TOOL_SPECS: ToolSpec[] = [
  { name: BOOKING_LIST_TOOL, description: "List the user's scheduling links (booking links): title, expiry and how many times were booked. The secret address of a link is only shown once, when it is created.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: BOOKING_CREATE_TOOL,
    description: "Create a scheduling link: a public page where one person picks a free time and books it into the user's Based calendar. Offers slots of the given length inside working hours between two dates; times that are busy in Based or a connected calendar are left out. Returns the address once. Send it with mail_send (which asks the user first) or hand it to the user.",
    inputSchema: { type: "object", properties: {
      title: { type: "string", minLength: 1, maxLength: 100, description: "Meeting title shown on the page, for example Intro call." },
      from: text_("First day offered, YYYY-MM-DD."),
      to: text_("Last day offered (inclusive), YYYY-MM-DD. At most 60 days after from."),
      durationMinutes: { type: "integer", minimum: 5, maximum: 240, description: "Length of each slot in minutes (default 30)." },
      dayStart: text_("Earliest start on each day as HH:MM in the zone (default 09:00)."),
      dayEnd: text_("Latest end on each day as HH:MM in the zone (default 17:00)."),
      weekends: { type: "boolean", description: "Offer Saturday and Sunday too (default false)." },
      zone: text_("IANA time zone of the working hours, for example Europe/Vienna (default: the server's zone)."),
      singleUse: { type: "boolean", description: "True (default): the link is for one booking. False: several people can each book a different time." },
    }, required: ["title", "from", "to"], additionalProperties: false } },
  { name: BOOKING_DELETE_TOOL, description: "Remove a scheduling link by its id from booking_link_list. The page stops working; events already booked stay in the calendar.",
    inputSchema: { type: "object", properties: { id: text_("Link id from booking_link_list.") }, required: ["id"], additionalProperties: false } },
];

const minute = 60000;
const clockOf = (value: unknown, fallback: number) => {
  if (value === undefined) return fallback;
  const m = typeof value === "string" ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined;
};
const dateOf = (value: unknown) => {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value)) return undefined;
  const ms = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : undefined;
};

/** Zeiten für einen Link: je Tag Stück an Stück zwischen `dayStart` und `dayEnd` in der Zone. Gekürzt wird erst beim Anlegen, nach dem Abzug belegter Zeiten. */
export function bookingSlots(a: { fromDay: number; toDay: number; duration: number; dayStart: number; dayEnd: number; weekends: boolean; zone: string; now: number }): Slot[] {
  const slots: Slot[] = [];
  for (let wallDay = a.fromDay; wallDay <= a.toDay; wallDay += day) {
    const weekday = new Date(wallDay).getUTCDay();
    if (!a.weekends && (weekday === 0 || weekday === 6)) continue;
    for (let at = a.dayStart; at + a.duration <= a.dayEnd; at += a.duration) {
      const startMs = fromWall(wallDay + at * minute, a.zone), endMs = startMs + a.duration * minute;
      // Am Tag der Zeitumstellung kann eine Wandzeit fehlen oder doppelt sein: nur Stücke, die wirklich so liegen.
      if (startMs > a.now && wallAt(startMs, a.zone) === wallDay + at * minute && (!slots.length || startMs >= slots.at(-1)!.endMs)) slots.push({ startMs, endMs });
    }
  }
  return slots;
}

/**
 * Buchungslinks für Agenten und MCP-Clients (Elija 24.12.2026: der Agent soll „Scheduling Links ausschicken“ können).
 * Anlegen und Entfernen ändern etwas („Ask before edits“ fragt); verschickt wird der Link mit `mail_send`, das immer
 * fragt. `api` kommt erst, wenn die Routen stehen (app.ts baut die Agenten davor).
 */
export function bookingToolHost(api: () => BookingApi | undefined, opts: { now?: () => number; zone?: string } = {}): ToolHost {
  const ok = (data: object): ToolResult => ({ text: JSON.stringify(data), isError: false });
  const bad = (text: string): ToolResult => ({ text, isError: true });
  const iso = (ms: number) => new Date(ms).toISOString();
  return {
    specs: BOOKING_TOOL_SPECS,
    isWrite: (name) => name === BOOKING_CREATE_TOOL || name === BOOKING_DELETE_TOOL,
    async call(name: string, input: JSONValue): Promise<ToolResult> {
      const booking = api();
      if (!booking) return bad("Scheduling links are not available on this server.");
      const a = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Record<string, JSONValue | undefined>;
      if (name === BOOKING_LIST_TOOL) {
        const { configured, links } = booking.list();
        return ok({ configured, ...(configured ? {} : { hint: "Set BASED_SHARE_URL on the server before creating links." }),
          links: links.map((l) => ({ id: l.id, title: l.title, expires: iso(l.expiresMs), singleUse: l.singleUse, bookings: l.bookings })) });
      }
      if (name === BOOKING_DELETE_TOOL) {
        if (typeof a.id !== "string" || !a.id) return bad("Give the id of a link from booking_link_list.");
        return booking.remove(a.id) ? ok({ deleted: a.id }) : bad("No scheduling link with that id. Use booking_link_list.");
      }
      if (name !== BOOKING_CREATE_TOOL) return bad(`Unknown tool ${name}.`);
      const zone = typeof a.zone === "string" && a.zone ? a.zone : opts.zone ?? deviceZone();
      if (!zoneKnown(zone)) return bad("Use an IANA time zone such as Europe/Vienna.");
      const fromDay = dateOf(a.from), toDay = dateOf(a.to);
      if (fromDay === undefined || toDay === undefined || toDay < fromDay || toDay - fromDay > 60 * day) return bad("Give from and to as YYYY-MM-DD, at most 60 days apart.");
      const duration = a.durationMinutes === undefined ? 30 : a.durationMinutes;
      if (typeof duration !== "number" || !Number.isInteger(duration) || duration < 5 || duration > 240) return bad("durationMinutes must be a whole number from 5 to 240.");
      const dayStart = clockOf(a.dayStart, 9 * 60), dayEnd = clockOf(a.dayEnd, 17 * 60);
      if (dayStart === undefined || dayEnd === undefined || dayEnd - dayStart < duration) return bad("Give dayStart and dayEnd as HH:MM with room for at least one slot.");
      const slots = bookingSlots({ fromDay, toDay, duration, dayStart, dayEnd, weekends: a.weekends === true, zone, now: (opts.now ?? Date.now)() });
      if (!slots.length) return bad("No future times in that range. Choose later dates or include weekends.");
      const made = await booking.create({ title: a.title, zone, slots, singleUse: a.singleUse !== false });
      if (made.status !== 201 || !made.url) return bad(made.error ?? "The link could not be created.");
      return ok({ id: made.id, url: made.url, title: a.title, zone, slotsOffered: made.count, lastSlot: iso(made.expiresMs!), singleUse: a.singleUse !== false,
        ...(made.left ? { truncated: true, timesLeftOut: made.left } : {}),
        note: "The address is shown only now. Times that were busy have been left out."
          + (made.left ? ` A link holds at most 256 times, so it ends at lastSlot and not at ${String(a.to)}. Tell the user. ${a.singleUse !== false ? "Do not add a second single-use link for the same meeting, it could be booked twice: choose a shorter range or longer slots instead." : "A second link can cover the rest."}` : "") });
    },
  };
}
