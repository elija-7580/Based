// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { changeWorkspaceEvent, workspaceEvents } from "@based/brain/calendar";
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
  const prune = () => {
    db.run("DELETE FROM booking_links WHERE expires <= ?", [now()]);
    db.run("DELETE FROM booking_claims WHERE link NOT IN (SELECT id FROM booking_links)");
  };
  const claims = (id: string) => db.all("SELECT start,receipt FROM booking_claims WHERE link=?", [id]);
  function resolve(hash: string) {
    const row = db.all("SELECT id,offer FROM booking_links WHERE hash=? AND expires>?", [hash, now()])[0];
    if (!row || !base) return;
    const offer = JSON.parse(String(row.offer)) as Offer;
    const id = String(row.id);
    return { id, offer, used: claims(id) };
  }
  async function external(offer: Offer, range: Slot) {
    const current = providers?.accounts() ?? [];
    if (offer.accounts.some((id) => !current.includes(id))) throw new Error("Calendar disconnected");
    return providers && current.length ? providers.busy(range.startMs, range.endMs, offer.zone) : [];
  }

  router.add("GET", root, () => {
    prune();
    const links = db.all("SELECT id,offer,expires FROM booking_links ORDER BY expires").map(({ id, offer, expires }) => {
      const { title, singleUse } = JSON.parse(String(offer)) as Offer;
      return { id, title, expiresMs: expires, singleUse, bookings: claims(String(id)).length };
    });
    return reply({ configured: !!base, links });
  });
  router.add("DELETE", root + "/:id", ({ params }) => {
    db.run("DELETE FROM booking_links WHERE id=?", [params.id!]);
    db.run("DELETE FROM booking_claims WHERE link=?", [params.id!]);
    return reply({ ok: true });
  });
  router.add("POST", root, async ({ body }) => {
    if (!base) return fail("Set BASED_SHARE_URL to the HTTPS address of your Based share gate.", 503);
    const input = parse(body);
    const title = text(input.title, 100), zone = text(input.zone, 80);
    if (!title || !zone || !Array.isArray(input.slots) || !input.slots.length || input.slots.length > 256)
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
    offer.slots = slots.filter((slot) => slot.startMs > now() && free(slot, busy));
    if (!offer.slots.length) return conflict();
    const id = randomUUID(), secret = randomBytes(32).toString("base64url");
    const expiresMs = offer.slots.at(-1)!.startMs;
    prune();
    db.run("INSERT INTO booking_links(id,hash,offer,expires) VALUES(?,?,?,?)", [id, digest(secret), JSON.stringify(offer), expiresMs]);
    return reply({ id, title, url: base + page + "#" + secret, count: offer.slots.length, expiresMs, singleUse: offer.singleUse, bookings: 0 }, 201);
  }, { bodyLimit: 32768 });

  router.add("GET", page, () => bookingPage(), { access: "public" });
  const publicPost = { access: "public" as const, bodyLimit: 2048 };
  const attempts = new Map<string, { since: number; count: number }>();
  function publicLink(body: Buffer) {
    const values = parse(body);
    if (typeof values.secret !== "string" || !/^[\w-]{43}$/.test(values.secret)) return;
    const hash = digest(values.secret), link = resolve(hash);
    return link ? { ...link, hash, values } : undefined;
  }
  router.add("POST", page + "/slots", ({ body }) => {
    const link = publicLink(body);
    if (!link || (link.offer.singleUse && link.used.length)) return gone();
    const busy = workspaceEvents(store, { fromMs: link.offer.slots[0]!.startMs, toMs: link.offer.slots.at(-1)!.endMs, zone: link.offer.zone });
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
    if (!free(slot, remote) || !free(slot, workspaceEvents(store, { fromMs: slot.startMs, toMs: slot.endMs, zone: offer.zone }))) return conflict();
    // A failed process between the two writes must never acknowledge a booking that was not persisted.
    db.run("INSERT INTO booking_claims(link,start,receipt) VALUES(?,?,?)", [id, slot.startMs, "pending"]);
    try {
      changeWorkspaceEvent(store, { kind: "create", fields: {
        title: offer.title + " · " + name + " (" + email + ")", allDay: false, zone: offer.zone, ...slot,
      } });
    } catch {
      db.run("DELETE FROM booking_claims WHERE link=? AND start=?", [id, slot.startMs]);
      return unavailable();
    }
    db.run("UPDATE booking_claims SET receipt=? WHERE link=? AND start=?", [receipt, id, slot.startMs]);
    return confirmed();
  }, publicPost);
}
