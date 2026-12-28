// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Zweiter Faktor als Pflicht für alle Mitglieder (28.12.2026). docs/server.md „Zweiter Faktor für alle“.
//
// - Einschalten kann es der Besitzer oder ein Admin, der den zweiten Faktor selbst nutzt, mit Passwort und Code.
// - Jedes Konto hat 14 Tage Zeit, ab dem Einschalten oder ab seinem Beitritt. Bis dahin ändert sich nur ein Hinweis.
// - Danach enden Anmeldungen von Konten ohne zweiten Faktor. Beim nächsten Anmelden mit dem Passwort richtet die Person
//   ihn ein: Die Antwort bringt Schlüssel und Ticket, `enroll` schaltet mit dem ersten Code ein und gibt einen Pass,
//   mit dem dieselbe Anmeldung noch einmal läuft (ein Code der App gilt nur einmal).
// - Der Besitzer wird nie ausgesperrt, auch nicht durch einen Admin; er sieht nur den Hinweis.
// - Wer über den Firmen-Login kommt, für den prüft die Firma den zweiten Faktor: Diese Konten meldet Based nicht ab. Ihr
//   Passwort bei Based nimmt es nach der Frist trotzdem nur mit zweitem Faktor.
import type { IncomingMessage } from "node:http";
import type { SqlDatabase } from "@based/sync";
import type { AuditLog } from "./audit.js";
import type { Logger } from "./log.js";
import type { Member, MemberAccounts } from "./members.js";
import { error, type Caller, type RouteResult, type Router } from "./router.js";
import { isAppCode, OWNER_ACCOUNT, type TwoFactor } from "./two-factor.js";

export const TWO_FACTOR_GRACE_DAYS = 14;
export const TWO_FACTOR_GRACE_MS = TWO_FACTOR_GRACE_DAYS * 86_400_000;

export class TwoFactorPolicy {
  constructor(private readonly db: SqlDatabase, private readonly now: () => number = Date.now) {
    db.exec("CREATE TABLE IF NOT EXISTS two_factor_policy (id INTEGER PRIMARY KEY CHECK (id = 1), since REAL NOT NULL, by_login TEXT)");
  }

  /** `undefined`: freiwillig wie bisher. */
  required(): { since: number; by: string | undefined } | undefined {
    const r = this.db.all("SELECT since, by_login FROM two_factor_policy WHERE id = 1")[0];
    return r && { since: Number(r.since), by: r.by_login == null ? undefined : String(r.by_login) };
  }
  /** Rückgabe: hat sich etwas geändert? Schon eingeschaltet bleibt die alte Frist. */
  set(on: boolean, by: string | undefined): boolean {
    if (on === (this.required() !== undefined)) return false;
    if (on) this.db.run("INSERT INTO two_factor_policy(id, since, by_login) VALUES(1, ?, ?)", [this.now(), by ?? null]);
    else this.db.run("DELETE FROM two_factor_policy");
    return true;
  }
  /** Bis wann dieses Konto Zeit hat; ohne Pflicht `undefined`. */
  deadline(m: Pick<Member, "createdAt">): number | undefined {
    const r = this.required();
    return r && Math.max(r.since, m.createdAt) + TWO_FACTOR_GRACE_MS;
  }
  overdue(m: Pick<Member, "createdAt">): boolean {
    const d = this.deadline(m);
    return d !== undefined && d <= this.now();
  }
}

const noStore = (value: unknown, status = 200): RouteResult => ({ status, json: value, headers: { "Cache-Control": "no-store" } });
const parse = (body: Buffer): Record<string, unknown> => {
  try { return (JSON.parse(body.toString("utf8")) as Record<string, unknown> | null) ?? {}; } catch { return {}; }
};

/** Nach dem richtigen Passwort: Muss dieses Konto den zweiten Faktor erst einrichten? `undefined` heißt: weiter. */
export function enrollmentCheck(policy: TwoFactorPolicy, twoFactor: TwoFactor) {
  return (m: Member): RouteResult => {
    if (twoFactor.enabled(m.id) || !policy.overdue(m)) return undefined;
    const { ticket, secret, uri } = twoFactor.beginWithTicket(m.id, m.login);
    // Eine ältere App zeigt nur den Satz.
    return noStore({ error: "This workspace requires two-step sign-in. Update Based on this device, then sign in again to set it up.", setUpTwoFactor: { ticket, secret, uri } }, 403);
  };
}

export interface TwoFactorPolicyDeps {
  policy: TwoFactorPolicy;
  twoFactor: TwoFactor;
  members: MemberAccounts;
  audit: AuditLog;
  log: Logger;
  isOwner: (caller: Caller<unknown> | undefined) => boolean;
  ownerLogin: () => string | undefined;
  memberOf: (caller: Caller<unknown> | undefined) => Member | undefined;
  /** Meldet sich dieses Konto gerade über den Firmen-Login an? */
  throughCompany: (id: string) => boolean;
  ownerPassword: (req: IncomingMessage, caller: Caller<unknown> | undefined, v: Record<string, unknown>, path: string) => Promise<RouteResult>;
  memberPassword: (req: IncomingMessage, m: Member, v: Record<string, unknown>, path: string) => Promise<RouteResult>;
  signOutMember: (m: Member) => number;
}

export function registerTwoFactorPolicy(router: Router, d: TwoFactorPolicyDeps) {
  const { policy, twoFactor, members, audit } = d;
  const path = "/two-factor/v1/policy";
  type Me = { id: string; login: string | undefined; member?: Member };
  const manager = (caller: Caller<unknown> | undefined): Me | undefined => {
    const m = d.memberOf(caller);
    if (m) return m.role === "admin" ? { id: m.id, login: m.login, member: m } : undefined;
    return d.isOwner(caller) ? { id: OWNER_ACCOUNT, login: d.ownerLogin() } : undefined;
  };
  const view = (me: Me, more: Record<string, unknown> = {}): RouteResult => {
    const r = policy.required();
    return noStore({ required: r !== undefined, ...(r ? { since: r.since, by: r.by } : {}), days: TWO_FACTOR_GRACE_DAYS, ownEnabled: twoFactor.enabled(me.id),
      missing: members.list().filter((m) => !twoFactor.enabled(m.id) && !d.throughCompany(m.id)).length, ...more });
  };

  router.add("GET", path, ({ caller }) => {
    const me = manager(caller);
    return me ? view(me) : error("Only the owner or an admin can require two-step sign-in", 403);
  });

  router.add("POST", path, async ({ req, caller, body }) => {
    const me = manager(caller);
    if (!me) return error("Only the owner or an admin can require two-step sign-in", 403);
    const v = parse(body);
    if (typeof v.required !== "boolean") return error("expected required: true or false", 400);
    const on = v.required;
    // Vor dem Passwort, damit die Absage keinen Code verbraucht. Wer es verlangt, soll wissen, dass es bei ihm geht.
    if (on && !twoFactor.enabled(me.id)) return error("Turn on two-step sign-in for your own account first", 409);
    const refused = await (me.member ? d.memberPassword(req, me.member, v, path) : d.ownerPassword(req, caller, v, path));
    if (refused) return refused;
    // Während der Passwortrechnung kann die Rolle gewechselt haben.
    if (manager(caller)?.id !== me.id) return error("Only the owner or an admin can require two-step sign-in", 403);
    audit.atomic(() => { if (policy.set(on, me.login)) audit.add("two_factor_policy_changed", { detail: { required: on } }); });
    d.log.info("two-step sign-in policy changed", { required: on });
    sweep();
    return view(me);
  }, { bodyLimit: 4096 });

  // Einrichten beim Anmelden: das Ticket gab es nur nach dem richtigen Passwort oder Einmal-Code.
  router.add("POST", "/two-factor/v1/enroll", ({ body }) => {
    const v = parse(body);
    const id = typeof v.ticket === "string" ? twoFactor.ticketOwner(v.ticket) : undefined;
    const m = id === undefined ? undefined : members.get(id);
    if (!m || !twoFactor.settingUp(m.id)) return error("This setup has expired. Sign in again.", 410);
    if (twoFactor.enabled(m.id)) return error("Two-step sign-in is already on. Sign in with a code from your authenticator app.", 409);
    const code = v.code;
    const made = audit.atomic(() => {
      const codes = typeof code === "string" && isAppCode(code) ? twoFactor.confirm(m.id, code) : undefined;
      if (codes) audit.add("two_factor_enabled", { actor: { kind: m.role, id: m.id, label: m.login, account: m.id }, target: { kind: "account", id: m.id, label: m.login } });
      return codes;
    });
    if (!made) return error("This code is wrong. Check that the time on your phone is set automatically.", 400);
    d.log.info("two-step sign-in enabled");
    return noStore({ recoveryCodes: made, pass: twoFactor.newPass(m.id) });
  }, { access: "public", bodyLimit: 4096 });

  /** Frist vorbei: Anmeldungen ohne zweiten Faktor beenden. Läuft beim Start und jede Minute. */
  const sweep = (): number => {
    if (!policy.required()) return 0;
    let n = 0;
    for (const m of members.list()) {
      if (twoFactor.enabled(m.id) || !policy.overdue(m) || d.throughCompany(m.id)) continue;
      // Lässt sich gerade nicht speichern (volle Platte), meldet die nächste Runde ab.
      try {
        n += audit.atomic(() => {
          const ended = d.signOutMember(m);
          if (ended) audit.add("two_factor_sign_out", { target: { kind: "account", id: m.id, label: m.login }, detail: { signedOut: ended } });
          return ended;
        });
      } catch (e) { d.log.warning("two-step sign-out will retry", { error: e instanceof Error ? e.name : "unknown" }); }
    }
    if (n) d.log.info("signed out without two-step sign-in", { signedOut: n });
    return n;
  };
  return { sweep };
}
