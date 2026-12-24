// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einrichtung des Telefonregisters (carddav.ts): die App holt Adresse, Benutzer und Passwort (nur Besitzer); das
// iPhone öffnet einmal den Profil-Link in Safari und installiert das Konto. Der Link trägt das Adressbuch-Passwort
// und öffnet nur dieses Profil; er ist nur im Tailnet erreichbar (kein Pfad des öffentlichen Tors).
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { clientAddress } from "./auth-guard.js";
import { CARDDAV_USER, mobileconfig, type CardDav } from "./carddav.js";
import { error, json, tooMany, type Caller, type Router } from "./router.js";

/** Host, Port und HTTPS aus der Anfrage (hinter `tailscale serve` kommt HTTPS als X-Forwarded-Proto oder am .ts.net-Namen). */
export function hostOf(req: IncomingMessage): { host: string; port: number; ssl: boolean } {
  const raw = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "localhost").split(",")[0]!.trim();
  const u = new URL("http://" + raw);
  const ssl = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0]!.trim() === "https" || /\.ts\.net$/i.test(u.hostname) || ("encrypted" in req.socket && Boolean((req.socket as { encrypted?: boolean }).encrypted));
  return { host: u.hostname, port: u.port ? Number(u.port) : ssl ? 443 : 80, ssl };
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** `admin`: gehört die Anfrage einem Admin (members.ts)? Er bekommt das Passwort nicht: es gilt für alle und überlebte sein Konto. */
export function registerContactRoutes(router: Router, carddav: CardDav, admin?: (caller: Caller<unknown> | undefined) => boolean) {
  router.add("GET", "/contacts/v1/phone", ({ req, caller }) => {
    if (admin?.(caller)) return error("Only the owner can set up contacts on a phone", 403);
    const h = hostOf(req);
    const base = `${h.ssl ? "https" : "http"}://${h.host}${(h.ssl && h.port === 443) || (!h.ssl && h.port === 80) ? "" : `:${h.port}`}`;
    return json({
      server: base, path: "/carddav/principal/", username: CARDDAV_USER, password: carddav.password,
      profile: `${base}/contacts/v1/profile/${carddav.password}.mobileconfig`, people: carddav.cards().length,
    });
  });
  router.add("GET", "/contacts/v1/profile/:file", ({ req, params }) => {
    const file = params.file ?? "";
    // Der Dateiname ist das Adressbuch-Passwort: falsche zählen wie falsche Tokens.
    const auth = router.guard.check(clientAddress(req), file, "/contacts/v1/profile/:file", () => same(file, `${carddav.password}.mobileconfig`) || undefined, () => ({ kind: "contacts" }));
    if (!auth.ok) return auth.retryAfter === undefined ? error("not found", 404) : tooMany(auth.retryAfter);
    const h = hostOf(req);
    return { status: 200, body: Buffer.from(mobileconfig({ ...h, password: carddav.password, id: carddav.password.slice(0, 8) })), headers: { "Content-Type": "application/x-apple-aspen-config", "Content-Disposition": 'attachment; filename="Based-contacts.mobileconfig"', "Cache-Control": "no-store" } };
  }, { access: "public" });
}
