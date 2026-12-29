// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { randomBytes, randomInt } from "node:crypto";
import { atomically, type AuditActor, type AuditLog } from "./audit.js";
import type { OwnerDevices } from "./devices.js";
import type { IncomingMessage } from "node:http";
import { clientAddress } from "./auth-guard.js";
import { error, tokenEquals, tooMany, type Caller, type Router } from "./router.js";
import { shortName } from "./names.js";
import { attemptID, sha256 } from "./share.js";

const json = (value: unknown, status = 200) => ({ status, json: value, headers: { "Cache-Control": "no-store" } });
const secret = (prefix: string) => prefix + randomBytes(32).toString("base64url");
interface Pending {
  name: string;
  /** Gerät, das die Kopplung begonnen hat (fehlt beim Haupt-Token). */
  by?: string;
  /** Wer sie begonnen hat, für das Protokoll. */
  actor?: AuditActor | undefined;
  ticket: string;
  /** Zum Abtippen auf Geräten ohne Kamera. Gilt genau so lange und genau so oft wie das Ticket. */
  short: string;
  deadline: number;
  /**
   * `choices`: die Zahl des neuen Geräts zwischen zwei falschen. Wer koppelt, tippt die an, die er dort sieht.
   * `attempt`: SHA-256 der Kennung, mit der das neue Gerät denselben Schritt wiederholen darf.
   */
  claim?: { receipt: string; code: string; approved: boolean; name?: string; choices: string[]; attempt?: string };
}

// Ohne 0, O, 1, I und L: am Bildschirm abgelesen, am anderen Gerät getippt. 31^8 Möglichkeiten in zwei Minuten, dazu
// die Sperre nach Fehlversuchen (auth-guard.ts) und die Bestätigung am verbundenen Gerät.
const SHORT_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const shortCode = () => Array.from({ length: 8 }, () => SHORT_ALPHABET[randomInt(SHORT_ALPHABET.length)]).join("");
const readShort = (value: string) => value.toUpperCase().replace(/[^0-9A-Z]/g, "");
/** Der Name kommt vom neuen Gerät und steht in der Frage: keine Steuerzeichen, keine Umkehrung der Schreibrichtung. */
const deviceName = (value: unknown) => (typeof value === "string" ? shortName(value.replace(/[\p{C}\p{Z}]+/gu, " ")) : "") || undefined;

/** Drei Zahlen, die sich schon an den ersten zwei Ziffern unterscheiden, in zufälliger Reihenfolge. */
function choicesFor(code: string): string[] {
  const all = [code];
  while (all.length < 3) {
    const other = String(randomInt(100000, 1000000));
    if (all.every((c) => c.slice(0, 2) !== other.slice(0, 2))) all.splice(randomInt(all.length + 1), 0, other);
  }
  return all;
}

// `now` misst vergangene Zeit, keine Uhrzeit: eine zurückgestellte Uhr am Server verlängert keinen Code.
// One outstanding invitation per server. No database entry until the approved device redeems it.
export function registerPairing(router: Router, devices: OwnerDevices, now: () => number = () => performance.now(), manage: (caller: Caller<unknown> | undefined) => boolean = (caller) => caller?.kind === "owner" && !caller.device,
  /** Ein gekoppeltes Gerät gehört zum Konto dessen, der gekoppelt hat (members.ts). */
  onPaired?: (device: string, by: string | undefined) => void, audit?: AuditLog) {
  let pending: Pending | undefined;
  // Only retain the short-lived owner handle, receipt and device id. Never retain a redeemed bearer or code.
  let issued: { ticket: string; deadline: number; id: string; receipt: string; name: string; by?: string; actor?: AuditActor | undefined } | undefined;
  // Ein zweites Gerät hat denselben Code benutzt: niemand kommt herein, und wer koppelt, erfährt den Grund.
  let reused: { ticket: string; deadline: number } | undefined;
  const current = () => {
    if (issued && issued.deadline <= now()) issued = undefined;
    if (reused && reused.deadline <= now()) reused = undefined;
    if (pending && pending.deadline <= now()) pending = undefined;
    return pending;
  };
  const invalid = () => error("Pairing expired or cancelled", 410);
  const parse = (body: Buffer): Record<string, unknown> => {
    try { return JSON.parse(body.toString("utf8")) ?? {}; } catch { return {}; }
  };
  // Ticket und Beleg sind Geheimnisse ohne Anmeldung davor: falsche zählen wie falsche Tokens.
  const attempt = <T>(req: IncomingMessage, given: string, path: string, verify: () => T | undefined, typed = false) => router.guard.check(clientAddress(req), given, path, verify, () => ({ kind: "pairing" }), typed);
  const options = { access: "public" as const, bodyLimit: 1024 };
  router.add("POST", "/pairing/start", ({ caller, body }) => {
    if (!manage(caller)) return error("Main token required", 403);
    const { name, renews } = parse(body);
    if (typeof name !== "string" || !name.trim()) return error("Device name required", 400);
    // Erneuert sich eine offene Seite von selbst, darf sie keine Kopplung beenden, die inzwischen woanders läuft.
    const open = current();
    if (typeof renews === "string" && open && !tokenEquals(renews, open.ticket)) return error("Another device is being added", 409);
    pending = { name: shortName(name), ticket: secret("bdp_"), short: shortCode(), deadline: now() + 120000, ...(caller?.kind === "owner" && caller.device ? { by: caller.device } : {}), actor: audit?.actor() };
    return json({ ticket: pending.ticket, code: pending.short.slice(0, 4) + "-" + pending.short.slice(4), expiresIn: 120 }, 201);
  }, { bodyLimit: 1024 });
  router.add("POST", "/pairing/status", ({ caller, body }) => {
    if (!manage(caller)) return error("Main token required", 403);
    const { ticket } = parse(body);
    const p = current();
    if (typeof ticket !== "string") return invalid();
    if (issued && tokenEquals(ticket, issued.ticket)) {
      const id = issued.id;
      const device = devices.list().find((item) => item.id === id);
      if (!device) return invalid();
      return json({ state: device.lastSeenAt === undefined ? "issued" : "connected" });
    }
    if (reused && tokenEquals(ticket, reused.ticket)) return json({ state: "reused" });
    if (!p || !tokenEquals(ticket, p.ticket)) return invalid();
    if (!p.claim) return json({ state: "waiting" });
    return p.claim.approved ? json({ state: "approved" }) : json({ state: "claimed", choices: p.claim.choices, ...(p.claim.name ? { name: p.claim.name } : {}) });
  }, { bodyLimit: 1024 });
  router.add("POST", "/pairing/claim", ({ req, body }) => {
    const { ticket, code: typed, name, attempt: mine } = parse(body);
    const given = typeof ticket === "string" ? ticket : typeof typed === "string" ? readShort(typed) : undefined;
    if (given === undefined) return invalid();
    const found = attempt(req, given, "/pairing/claim", () => {
      const open = current();
      return open && tokenEquals(given, typeof ticket === "string" ? open.ticket : open.short) ? open : undefined;
    }, typeof ticket !== "string");
    if (!found.ok) return found.retryAfter === undefined ? invalid() : tooMany(found.retryAfter);
    const p = found.value;
    const id = attemptID(mine), attemptHash = id === undefined ? undefined : sha256(id);
    // Dasselbe Gerät noch einmal: Die Antwort ging verloren. Es bekommt denselben Beleg, solange der Code gilt.
    if (p.claim?.attempt !== undefined && attemptHash !== undefined && tokenEquals(attemptHash, p.claim.attempt)) return json({ receipt: p.claim.receipt, code: p.claim.code });
    // Zweimal benutzt heißt: jemand hat den Code mitgelesen oder abfotografiert. Welches der beiden Geräte das eigene
    // ist, weiß der Server nicht, also endet die Kopplung für beide.
    if (p.claim) {
      pending = undefined;
      reused = { ticket: p.ticket, deadline: p.deadline };
      router.config.log.warning("pairing code used twice");
      return invalid();
    }
    const named = deviceName(name);
    const receipt = secret("bdr_");
    const code = String(randomInt(100000, 1000000));
    p.claim = { receipt, code, approved: false, choices: choicesFor(code), ...(named ? { name: named } : {}), ...(attemptHash === undefined ? {} : { attempt: attemptHash }) };
    return json({ receipt, code });
  }, options);
  router.add("POST", "/pairing/approve", ({ caller, body }) => {
    if (!manage(caller)) return error("Main token required", 403);
    const { ticket, code, picked } = parse(body);
    const p = current();
    if (!p || typeof ticket !== "string" || !tokenEquals(ticket, p.ticket)) return invalid();
    if (!p.claim || typeof code !== "string" || !tokenEquals(code, p.claim.code)) {
      // Angetippt statt abgetippt: es gibt keinen Tippfehler, und Weiterraten darf nicht zum Treffer führen.
      if (picked === true) {
        pending = undefined;
        return error("That number is not on the new device. Pairing stopped.", 409);
      }
      return error("Check the code on the new device", 400);
    }
    p.claim.approved = true;
    return json({ ok: true });
  }, { bodyLimit: 1024 });
  router.add("POST", "/pairing/cancel", ({ caller, body }) => {
    if (!manage(caller)) return error("Main token required", 403);
    const { ticket } = parse(body);
    current();
    if (pending && ticket === pending.ticket) pending = undefined;
    // Zu spät: das Gerät hat seinen Schlüssel schon. Dann hilft nur Entfernen, und das muss man erfahren.
    return json({ ok: true, ...(issued && ticket === issued.ticket ? { issued: true } : {}) });
  }, { bodyLimit: 1024 });
  router.add("POST", "/pairing/redeem", ({ req, body }) => {
    const { receipt } = parse(body);
    if (typeof receipt !== "string") return invalid();
    const found = attempt(req, receipt, "/pairing/redeem", () => {
      const open = current();
      // Die Antwort mit dem Schlüssel ging verloren: solange ihn niemand benutzt hat, bekommt derselbe Beleg einen neuen.
      const last = issued;
      if (last && tokenEquals(receipt, last.receipt) && devices.list().some((d) => d.id === last.id && d.lastSeenAt === undefined)) return { ...last, approved: true, replaces: last.id };
      return open?.claim && tokenEquals(receipt, open.claim.receipt) ? { name: open.claim.name ?? open.name, ticket: open.ticket, approved: open.claim.approved, by: open.by, actor: open.actor, replaces: undefined } : undefined;
    });
    if (!found.ok) return found.retryAfter === undefined ? invalid() : tooMany(found.retryAfter);
    const p = found.value;
    // Wer die Kopplung begonnen hat, muss sie jetzt noch beginnen dürfen: ist sein Gerät inzwischen abgemeldet oder
    // sein Konto entfernt oder herabgestuft, bekommt auch das neue Gerät keinen Zugang.
    if (p.by !== undefined && !manage({ kind: "owner", device: p.by })) {
      pending = undefined;
      return invalid();
    }
    if (!p.approved) return json({ pending: true }, 202);
    const result = atomically(audit, () => {
      if (p.replaces) devices.remove(p.replaces);
      const made = devices.add(p.name);
      onPaired?.(made.device.id, p.by);
      audit?.add("device_paired", { actor: p.actor, target: { kind: "device", id: made.device.id, label: made.device.name } });
      return made;
    });
    if (!p.replaces) pending = undefined;
    issued = { ticket: p.ticket, deadline: p.replaces && issued ? issued.deadline : now() + 120000, id: result.device.id, receipt, name: p.name, ...(p.by === undefined ? {} : { by: p.by }), actor: p.actor };
    router.config.log.info("device paired", { device: result.device.id });
    return json(result, 201);
  }, options);
}
