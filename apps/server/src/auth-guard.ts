// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Sperre nach vielen falschen Tokens und Zugriffsprotokoll (21.12.2026): Der Server kann öffentlich erreichbar sein.
// Eine Stelle für alle Anmeldungen (Router, öffentliches Tor, CardDAV, Terminal, Collab, Kopplung).
//
// - Gezählt werden *verschiedene* falsche Tokens je Client. Ein Gerät, das ein altes Token wiederholt, rät nicht und
//   sperrt niemanden aus.
// - Während der Sperre wird kein unbekanntes Token mehr geprüft (429), auch kein richtiges: sonst verriete die Antwort
//   einen Treffer. Tokens, die seit dem Start schon einmal galten, gehen weiter; so trifft die Sperre nicht die
//   eigenen Geräte hinter derselben Adresse. Für Passwörter und Codes gilt diese Ausnahme nicht (`typed`).
// - Vom Server ausgestellte Geräte-Tokens (32 zufällige Bytes) werden auch während der Sperre geprüft: Erraten lässt
//   sich keins, und nach einem Neustart hat der Server noch keins gesehen. Andere Tokens bleiben gesperrt.
// - Adressen, von denen zuletzt eine gültige Anmeldung kam, sind vertraut (`trusts`): Die Grenzen über alle Adressen
//   hinweg (account.ts, members.ts) bremsen dort nicht, sonst könnte jeder Fremde den Besitzer aussperren.
// - Ins Log kommen Adresse, Ort und Art des Zugangs. Nie ein Token, auch nicht gekürzt oder als Hash.
import { createHmac, randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";
import { plainAddress as plain, trustedProxy } from "./proxy-peers.js";
import type { Logger } from "./log.js";

export const FAILURE_LIMIT = 10;
export const FAILURE_WINDOW_MS = 10 * 60_000;
export const LOCK_MS = 15 * 60_000;
const ACCESS_LOG_EVERY_MS = 60 * 60_000;
/** Obergrenzen, damit viele Adressen oder Tokens den Speicher nicht füllen. */
const MAX_CLIENTS = 10_000;
const MAX_KNOWN = 1_000;
const TRUST_MS = 30 * 24 * 60 * 60_000;

/** Geräte-Token des Besitzers oder eines Eingeladenen (devices.ts, share.ts): 32 zufällige Bytes in Base64url. */
const ISSUED = /^bd[ou]_[A-Za-z0-9_-]{43}$/;

/** Lokale Adressen nicht dauerhaft als bekannte Clients einstufen. */
function isLocalPeer(address: string): boolean {
  return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address) || address === "::1" || /^f[cd]/i.test(address);
}

/** IPv6-Anschlüsse bekommen ein ganzes /64: danach zählen, sonst wechselt ein Client beliebig oft die Adresse. */
function network(address: string): string {
  if (isIP(address) !== 6) return address;
  const [head = "", tail] = address.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/**
 * Adresse des Clients. Hinter Caddy oder `tailscale serve` steht sie im letzten Eintrag von `X-Forwarded-For` (den
 * hängt der eigene Proxy an; alles davor kann der Client erfinden). Kommt die Anfrage direkt aus dem Netz, zählt der
 * Header nicht.
 */
export function clientAddress(req: Pick<IncomingMessage, "headers" | "socket">, accepts = trustedProxy): string {
  const peer = plain(req.socket?.remoteAddress ?? "");
  if (accepts(peer)) {
    const last = plain(String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)!.trim());
    if (isIP(last)) return network(last);
  }
  return peer ? network(peer) : "unknown";
}

/** Steht die Adresse vielleicht für viele? Ein Proxy im eigenen Netz, der die echte nicht nennt, sieht so aus. */
export const isSharedAddress = (address: string): boolean => address === "unknown" || isLocalPeer(address);

/** Wer durchkam, fürs Log: Art und Geräte-Kennung, keine Namen. */
export interface AccessInfo { kind: string; device?: string | undefined }

export type AuthResult<T> = { ok: true; value: T } | { ok: false; retryAfter?: number };

interface Failures { since: number; tokens: Set<string>; lockedUntil: number }

export class AuthGuard {
  private readonly key = randomBytes(32);
  private readonly failures = new Map<string, Failures>();
  private readonly known = new Set<string>();
  private readonly trusted = new Map<string, number>();
  private readonly logged = new Map<string, number>();

  constructor(private readonly log: Logger, private readonly now: () => number = Date.now) {}

  /**
   * Ein Token prüfen. `verify` gibt den Aufrufer zurück oder `undefined`. `retryAfter` (Sekunden) heißt: gesperrt,
   * `verify` lief nicht. `typed`: ein von Menschen gewähltes oder kurzes Geheimnis; während der Sperre wird es nie
   * geprüft, auch wenn es schon einmal galt. Ein ausgestelltes Geräte-Token (`ISSUED`) wird immer geprüft.
   */
  check<T>(client: string, token: string, where: string, verify: () => T | undefined, info: (value: T) => AccessInfo, typed = false): AuthResult<T> {
    const mark = this.mark(token);
    const locked = this.known.has(mark) || (!typed && ISSUED.test(token)) ? 0 : this.lockedFor(client);
    if (locked > 0) return { ok: false, retryAfter: locked };
    const value = verify();
    if (value === undefined) {
      this.known.delete(mark);
      this.reject(client, mark, where);
      return { ok: false };
    }
    this.known.delete(mark); // ans Ende: zuletzt benutzte Tokens bleiben
    if (!typed) this.known.add(mark);
    trim(this.known, MAX_KNOWN);
    const { kind, device } = info(value);
    // Eine lokale Adresse kann auch ein Proxy sein, der die echte nicht nennt: dann stünde sie für alle.
    if ((kind === "owner" || kind === "account") && !isLocalPeer(client)) {
      this.trusted.delete(client);
      this.trusted.set(client, this.now());
      trim(this.trusted, MAX_KNOWN);
    }
    if (this.first(`${client} ${kind} ${device ?? ""}`)) this.log.info("access", { client, kind, device, path: where });
    return { ok: true, value };
  }

  /** Kam von hier in den letzten 30 Tagen (seit dem Start) eine gültige Anmeldung? */
  trusts(client: string): boolean {
    const at = this.trusted.get(client);
    return at !== undefined && this.now() - at < TRUST_MS;
  }

  /** Anfrage ganz ohne Token an einer geschützten Stelle: kein Rateversuch, aber einmal je Stunde im Log. */
  missing(client: string, where: string) {
    if (this.first(`${client} none`)) this.log.info("access without token", { client, path: where });
  }

  /** Sekunden, die dieser Client noch gesperrt ist. */
  lockedFor(client: string): number {
    const f = this.failures.get(client);
    return f ? Math.max(0, Math.ceil((f.lockedUntil - this.now()) / 1000)) : 0;
  }

  /** Only the transition itself, without client identifiers or credentials. */
  onLock?: () => void;

  private reject(client: string, mark: string, where: string) {
    const now = this.now();
    let f = this.failures.get(client);
    if (f && now < f.lockedUntil) return; // schon gesperrt: Ein entferntes Gerät verlängert die Sperre nicht
    if (!f || (now >= f.lockedUntil && now - f.since >= FAILURE_WINDOW_MS)) f = { since: now, tokens: new Set(), lockedUntil: 0 };
    if (f.tokens.has(mark)) return;
    f.tokens.add(mark);
    this.failures.delete(client);
    this.failures.set(client, f);
    trim(this.failures, MAX_CLIENTS);
    this.log.warning("access denied", { client, path: where, attempts: f.tokens.size });
    if (f.tokens.size < FAILURE_LIMIT) return;
    f.lockedUntil = now + LOCK_MS;
    f.since = now - FAILURE_WINDOW_MS; // nach der Sperre beginnt die Zählung neu
    try { this.onLock?.(); } catch { /* Logging must never affect the decision. */ }
    this.log.warning("client locked", { client, seconds: LOCK_MS / 1000 });
  }

  private first(key: string): boolean {
    const now = this.now();
    const last = this.logged.get(key);
    if (last !== undefined && now - last < ACCESS_LOG_EVERY_MS) return false;
    this.logged.delete(key);
    this.logged.set(key, now);
    trim(this.logged, MAX_CLIENTS);
    return true;
  }

  private mark(token: string): string {
    return createHmac("sha256", this.key).update(token).digest("base64");
  }
}

/**
 * Eine Liste, in die jeder ohne Anmeldung schreiben darf, ist voll: welcher Eintrag weicht. Der älteste der Adresse mit
 * den meisten, damit niemand die Einträge aller anderen verdrängt. `entries`: älteste zuerst.
 */
export function crowded<T>(entries: readonly T[], from: (entry: T) => string): T | undefined {
  const count = new Map<string, number>();
  for (const e of entries) count.set(from(e), (count.get(from(e)) ?? 0) + 1);
  let out: T | undefined, most = 0;
  for (const e of entries) { const n = count.get(from(e))!; if (n > most) { most = n; out = e; } }
  return out;
}

/** Älteste Einträge verwerfen (Map und Set behalten die Reihenfolge des Einfügens). */
function trim(entries: { size: number; keys(): Iterator<string>; delete(key: string): boolean }, max: number) {
  while (entries.size > max) entries.delete(entries.keys().next().value!);
}
