// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Zweiter Faktor (24.12.2026): Codes aus einer Authenticator-App (TOTP, RFC 6238: SHA-1, 30 s, 6 Ziffern) für das
// Konto des Besitzers und die Konten der Mitglieder. docs/server.md „Zweiter Faktor“.
//
// - Freiwillig je Konto. Ohne Eintrag hier verhält sich jede Anmeldung wie vorher.
// - Ist er an, verlangt jede Stelle, die das Passwort prüft, auch den Code: Anmelden, Wiederherstellen, Einmal-Codes
//   von Mitgliedern, die Anmeldeseite für Apps (mcp-oauth.ts) und die heiklen Änderungen am Konto.
// - Ein Code gilt genau einmal (`last_step`), mit einem Schritt Spielraum für falsch gehende Uhren.
// - Statt des Codes geht ein Wiederherstellungs-Code: beim Besitzer dieselben wie bisher, Mitglieder bekommen eigene.
// - Der gemeinsame Schlüssel liegt versiegelt in der Datenbank, der Schlüssel dazu in `<db>.signin.key`. Fehlt er nach
//   einer Wiederherstellung, wird kein Code angenommen; Wiederherstellungs-Codes gelten weiter.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { SqlDatabase } from "@based/sync";
import type { OwnerAccount } from "./account.js";
import type { AuditLog } from "./audit.js";
import { addBatch, cleanCode, newBatch, newRecoveryCode, RECOVERY_CODES } from "./account.js";
import { clientAddress } from "./auth-guard.js";
import { MailVault } from "./mail/store.js";
import type { Member, MemberAccounts } from "./members.js";
import { error, tooMany, type Caller, type RouteResult, type Router } from "./router.js";

export const TOTP_STEP_S = 30;
export const TOTP_DIGITS = 6;
const SECRET_BYTES = 20;
/** Wie lange ein begonnenes Einrichten auf den ersten Code wartet. */
export const TWO_FACTOR_SETUP_MS = 10 * 60_000;
/** Falsche Codes je Konto. Wer hier ankommt, kennt das Passwort schon; sechs Ziffern brauchen eine enge Grenze. */
export const CODE_FAILURE_LIMIT = 10;
export const CODE_FAILURE_WINDOW_MS = 60 * 60_000;
/** Kennung des Besitzer-Kontos in den Tabellen hier (Mitglieder: ihre UUID). */
export const OWNER_ACCOUNT = "owner";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function base32(data: Uint8Array): string {
  let bits = 0, value = 0, out = "";
  for (const byte of data) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) { out += BASE32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return bits > 0 ? out + BASE32[(value << (5 - bits)) & 31] : out;
}

/** HOTP (RFC 4226) für einen Zeitschritt. */
export function totp(secret: Uint8Array, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const at = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

/** Schlüsseldatei neben der Datenbank; entsteht erst, wenn etwas zu versiegeln ist. */
export const signInKeyFile = (db: string | undefined) => (db === undefined || db === ":memory:" ? undefined : db.replace(/(\.sqlite)?$/, ".signin.key"));

/** Versiegelt Geheimnisse der Anmeldung (Schlüssel der Authenticator-App, Client-Secret des Firmen-Logins). */
export class SignInVault {
  private vault: MailVault | undefined;
  constructor(private readonly keyFile?: string) {}
  private get(): MailVault { return (this.vault ??= new MailVault(this.keyFile)); }
  seal(purpose: string, value: string): string { return Buffer.from(this.get().seal(purpose, value)).toString("base64"); }
  open(purpose: string, sealed: string): string | undefined { return this.get().open(purpose, Buffer.from(sealed, "base64")); }
}

export class TwoFactor {
  private readonly setups = new Map<string, { secret: Buffer; expires: number }>();
  /** Nur im Speicher, nach Prüfsumme: Einrichten beim Anmelden (two-factor-policy.ts) und der Pass danach. */
  private readonly tickets = new Map<string, { account: string; expires: number }>();
  private readonly passes = new Map<string, { account: string; expires: number }>();

  constructor(private readonly db: SqlDatabase, private readonly account: OwnerAccount, private readonly vault: SignInVault, private readonly now: () => number = Date.now) {
    db.exec("CREATE TABLE IF NOT EXISTS two_factor (account TEXT PRIMARY KEY, secret TEXT NOT NULL, last_step INTEGER NOT NULL, created REAL NOT NULL)");
    db.exec("CREATE TABLE IF NOT EXISTS two_factor_codes (hash TEXT NOT NULL, account TEXT NOT NULL, created REAL NOT NULL, PRIMARY KEY (hash, account))");
    addBatch(db, "two_factor_codes");
  }

  enabled(account: string): boolean {
    return this.db.all("SELECT account FROM two_factor WHERE account = ?", [account]).length > 0;
  }
  codesLeft(account: string): number {
    return account === OWNER_ACCOUNT ? this.account.state().recoveryCodes : this.db.all("SELECT hash FROM two_factor_codes WHERE account = ? AND batch IS NULL", [account]).length;
  }

  /** Einrichten beginnen: gilt erst nach `confirm`. */
  begin(account: string, label: string): { secret: string; uri: string } {
    const secret = randomBytes(SECRET_BYTES);
    for (const [k, v] of this.setups) if (v.expires <= this.now()) this.setups.delete(k);
    this.setups.set(account, { secret, expires: this.now() + TWO_FACTOR_SETUP_MS });
    const text = base32(secret);
    return { secret: text, uri: `otpauth://totp/${encodeURIComponent("Based:" + label)}?secret=${text}&issuer=Based&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_S}` };
  }

  /** Erster richtiger Code schaltet ein. Rückgabe: neue Wiederherstellungs-Codes, nur hier und nur einmal. */
  confirm(account: string, code: string, batch?: string): string[] | undefined {
    const setup = this.setups.get(account);
    if (!setup || setup.expires <= this.now()) return undefined;
    const step = this.matching(setup.secret, code, -1);
    if (step === undefined) return undefined;
    this.db.run("INSERT OR REPLACE INTO two_factor(account, secret, last_step, created) VALUES(?, ?, ?, ?)", [account, this.vault.seal("two-factor:" + account, setup.secret.toString("base64")), step, this.now()]);
    const codes = this.newCodes(account, batch);
    this.setups.delete(account);
    return codes;
  }
  settingUp(account: string): boolean {
    const s = this.setups.get(account);
    return s !== undefined && s.expires > this.now();
  }

  private issue(into: Map<string, { account: string; expires: number }>, account: string): string {
    for (const [k, t] of into) if (t.expires <= this.now() || t.account === account) into.delete(k);
    const token = "bdf_" + randomBytes(24).toString("base64url");
    into.set(sha(token), { account, expires: this.now() + TWO_FACTOR_SETUP_MS });
    return token;
  }
  /** Einrichten für jemanden, der noch nicht angemeldet ist, dessen Passwort aber stimmte. */
  beginWithTicket(account: string, label: string): { ticket: string; secret: string; uri: string } {
    return { ticket: this.issue(this.tickets, account), ...this.begin(account, label) };
  }
  ticketOwner(ticket: string): string | undefined {
    const t = this.tickets.get(sha(ticket));
    return t && t.expires > this.now() ? t.account : undefined;
  }
  /** Gilt einmal anstelle eines Codes: Den der App hat das Einrichten schon verbraucht. */
  newPass(account: string): string {
    for (const [k, t] of this.tickets) if (t.account === account) this.tickets.delete(k);
    return this.issue(this.passes, account);
  }
  usePass(account: string, pass: string): boolean {
    const key = sha(pass), p = this.passes.get(key);
    if (p?.account !== account) return false;
    this.passes.delete(key);
    return p.expires > this.now();
  }

  /** Neue Wiederherstellungs-Codes; die alten verfallen, mit `batch` erst mit `codesReceived` (account.ts `newBatch`). */
  newCodes(account: string, batch?: string): string[] {
    if (account === OWNER_ACCOUNT) return this.account.newRecoveryCodes(batch);
    const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
    this.db.run("DELETE FROM two_factor_codes WHERE account = ?" + (batch === undefined ? "" : " AND batch IS NOT NULL"), [account]);
    for (const c of codes) this.db.run("INSERT INTO two_factor_codes(hash, account, created, batch) VALUES(?, ?, ?, ?)", [sha(cleanCode(c)), account, this.now(), batch ?? null]);
    return codes;
  }
  codesReceived(account: string, batch: string): boolean {
    if (account === OWNER_ACCOUNT) return this.account.codesReceived(batch);
    if (!this.db.all("SELECT 1 FROM two_factor_codes WHERE account = ? AND batch = ? LIMIT 1", [account, batch]).length) return false;
    this.db.run("DELETE FROM two_factor_codes WHERE account = ? AND batch IS NOT ?", [account, batch]);
    this.db.run("UPDATE two_factor_codes SET batch = NULL WHERE account = ?", [account]);
    return true;
  }

  remove(account: string): boolean {
    const had = this.enabled(account);
    this.db.run("DELETE FROM two_factor WHERE account = ?", [account]);
    this.db.run("DELETE FROM two_factor_codes WHERE account = ?", [account]);
    this.setups.delete(account);
    return had;
  }

  /** Einen Code verbrauchen: sechs Ziffern aus der App oder ein Wiederherstellungs-Code. */
  use(account: string, code: string): boolean {
    if (isAppCode(code)) {
      const r = this.db.all("SELECT secret, last_step FROM two_factor WHERE account = ?", [account])[0];
      const secret = r && this.vault.open("two-factor:" + account, String(r.secret));
      if (!secret) return false;
      const step = this.matching(Buffer.from(secret, "base64"), code, Number(r!.last_step));
      if (step === undefined) return false;
      // Nur die unveränderte Einrichtung darf diesen Zeitschritt einmal verbrauchen.
      return this.db.all(
        "UPDATE two_factor SET last_step = ? WHERE account = ? AND secret = ? AND last_step < ? RETURNING last_step",
        [step, account, String(r!.secret), step],
      ).length === 1;
    }
    if (account === OWNER_ACCOUNT) return this.account.useRecoveryCode(this.account.state().login, code);
    const hash = sha(cleanCode(code));
    const row = this.db.all("SELECT batch FROM two_factor_codes WHERE hash = ? AND account = ?", [hash, account])[0];
    if (!row) return false;
    if (row.batch != null) this.codesReceived(account, String(row.batch));
    return this.db.all("DELETE FROM two_factor_codes WHERE hash = ? AND account = ? RETURNING account", [hash, account]).length === 1;
  }

  /** Der Zeitschritt, zu dem der Code passt, jünger als `after`; immer drei Vergleiche. */
  private matching(secret: Buffer, code: string, after: number): number | undefined {
    const given = Buffer.from(digits(code)), current = Math.floor(this.now() / 1000 / TOTP_STEP_S);
    let found: number | undefined;
    for (const step of [current - 1, current, current + 1]) {
      const expected = Buffer.from(totp(secret, step));
      if (given.length === expected.length && timingSafeEqual(given, expected) && step > after) found ??= step;
    }
    return found;
  }
}

const digits = (code: string) => code.replace(/[\s-]/g, "");
export const isAppCode = (code: string) => /^\d{6}$/.test(digits(code));

/** Fehlt nur der Code: die App fragt danach und schickt dieselbe Anfrage noch einmal mit `secondFactor`. */
export const secondFactorNeeded = (): RouteResult => ({ status: 401, json: { error: "Enter the code from your authenticator app. If there is no field for it, update Based on this device.", secondFactor: true }, headers: { "Cache-Control": "no-store" } });
const wrongCode = (): RouteResult => ({ status: 401, json: { error: "This code is wrong or was already used. Wait for the next one and try again.", secondFactor: true }, headers: { "Cache-Control": "no-store" } });

/** Prüft nach dem Passwort den zweiten Faktor; `undefined` heißt: weiter. */
export type SecondFactorCheck = (req: IncomingMessage, account: string, code: unknown, path: string) => RouteResult;

export function secondFactorCheck(router: Router, twoFactor: TwoFactor, now: () => number = Date.now, onFailed?: (account: string) => void): SecondFactorCheck {
  const failed = new Map<string, number[]>();
  return (req, account, given, path) => {
    if (!twoFactor.enabled(account)) return undefined;
    if (typeof given !== "string" || !given.trim() || given.length > 64) return secondFactorNeeded();
    if (twoFactor.usePass(account, given)) return undefined;
    const t = now(), app = isAppCode(given);
    const recent = (failed.get(account) ?? []).filter((at) => t - at < CODE_FAILURE_WINDOW_MS);
    // Nur Codes der App zählen hier: ein Wiederherstellungs-Code hat 60 Bit und bleibt der Weg an der Sperre vorbei.
    if (app && recent.length >= CODE_FAILURE_LIMIT) return tooMany(Math.max(1, Math.ceil((recent[0]! + CODE_FAILURE_WINDOW_MS - t) / 1000)));
    const found = router.guard.check(clientAddress(req), `second-factor\n${account}\n${digits(given)}`, path, () => twoFactor.use(account, given) || undefined, () => ({ kind: "second-factor" }), true);
    if (found.ok) { failed.delete(account); return undefined; }
    if (found.retryAfter !== undefined) return tooMany(found.retryAfter);
    if (app) failed.set(account, [...recent, t]);
    onFailed?.(account);
    return wrongCode();
  };
}

// MARK: Routen

const noStore = (value: unknown, status = 200): RouteResult => ({ status, json: value, headers: { "Cache-Control": "no-store" } });
const parse = (body: Buffer): Record<string, unknown> => {
  try { return (JSON.parse(body.toString("utf8")) as Record<string, unknown> | null) ?? {}; } catch { return {}; }
};

export interface TwoFactorDeps {
  twoFactor: TwoFactor;
  account: OwnerAccount;
  members: MemberAccounts;
  audit: AuditLog;
  /** Nur der Besitzer selbst, kein Admin. */
  isOwner: (caller: Caller<unknown> | undefined) => boolean;
  memberOf: (caller: Caller<unknown> | undefined) => Member | undefined;
  /** Passwort und, wenn eingeschaltet, der Code; `undefined` heißt: weiter. */
  ownerPassword: (req: IncomingMessage, caller: Caller<unknown> | undefined, v: Record<string, unknown>, path: string) => Promise<RouteResult>;
  memberPassword: (req: IncomingMessage, m: Member, v: Record<string, unknown>, path: string) => Promise<RouteResult>;
  /** Der zweite Faktor ist hier Pflicht (two-factor-policy.ts); `deadline`: bis wann dieses Mitglied ihn einrichten muss. */
  required?: ((m: Member | undefined) => { deadline?: number | undefined } | undefined) | undefined;
}

export function registerTwoFactor(router: Router, d: TwoFactorDeps) {
  const { twoFactor, account, members, audit } = d;
  const shared = { access: "shared" as const, bodyLimit: 4096 };
  const self = (caller: Caller<unknown> | undefined): { id: string; login: string; member?: Member } | undefined => {
    const m = d.memberOf(caller);
    if (m) return { id: m.id, login: m.login, member: m };
    const login = account.state().login;
    return d.isOwner(caller) && login ? { id: OWNER_ACCOUNT, login } : undefined;
  };
  const target = (me: { id: string; login: string }) => ({ kind: "account" as const, id: me.id, label: me.login });
  const none = () => error("Sign in with your account on this device first", 403);

  router.add("GET", "/two-factor/v1", ({ caller }) => {
    const me = self(caller);
    if (!me) return noStore({ available: false, enabled: false });
    const enabled = twoFactor.enabled(me.id), must = d.required?.(me.member);
    return noStore({ available: true, enabled, ...(must ? { required: true, ...(enabled || must.deadline === undefined ? {} : { deadline: must.deadline }) } : {}), ...(enabled ? { recoveryCodes: twoFactor.codesLeft(me.id) } : {}) });
  }, { access: "shared" });

  /** Schritt mit Passwort; ist der zweite Faktor schon an, auch mit Code. */
  const step = (path: string, run: (me: NonNullable<ReturnType<typeof self>>, v: Record<string, unknown>) => RouteResult, early?: () => RouteResult) =>
    router.add("POST", path, async ({ req, caller, body }) => {
      const me = self(caller);
      if (!me) return none();
      // Vor dem Passwort: eine Absage verbraucht sonst einen Code.
      const no = early?.();
      if (no) return no;
      const v = parse(body);
      return (await (me.member ? d.memberPassword(req, me.member, v, path) : d.ownerPassword(req, caller, v, path))) ?? run(me, v);
    }, shared);

  step("/two-factor/v1/start", (me) => noStore(twoFactor.begin(me.id, me.login), 201));

  router.add("POST", "/two-factor/v1/confirm", ({ caller, body }) => {
    const me = self(caller);
    if (!me) return none();
    if (!twoFactor.settingUp(me.id)) return error("This setup has expired. Start again.", 410);
    const v = parse(body), code = v.code, batch = newBatch(v.keepUntilReceived);
    const codes = audit.atomic(() => {
      const made = typeof code === "string" && isAppCode(code) ? twoFactor.confirm(me.id, code, batch) : undefined;
      if (made) audit.add("two_factor_enabled", { target: target(me) });
      return made;
    });
    if (!codes) return error("This code is wrong. Check that the time on your phone is set automatically.", 400);
    router.config.log.info("two-step sign-in enabled");
    return noStore({ recoveryCodes: codes, ...(batch ? { batch } : {}) });
  }, shared);

  // Das Gerät hat neue Codes bekommen und zeigt sie: erst jetzt verfallen die alten.
  router.add("POST", "/two-factor/v1/codes/received", ({ caller, body }) => {
    const me = self(caller), batch = parse(body).batch;
    if (!me) return none();
    if (typeof batch !== "string" || !audit.atomic(() => twoFactor.codesReceived(me.id, batch))) return error("These codes were replaced in the meantime", 409);
    return noStore({ ok: true });
  }, shared);

  step("/two-factor/v1/codes", (me, v) => {
    if (!twoFactor.enabled(me.id)) return error("Two-step sign-in is off", 409);
    const batch = newBatch(v.keepUntilReceived);
    const recoveryCodes = audit.atomic(() => { audit.add("recovery_codes_created", { target: target(me) }); return twoFactor.newCodes(me.id, batch); });
    return noStore({ recoveryCodes, ...(batch ? { batch } : {}) });
  });

  const stays = () => (d.required?.(undefined) ? error("This workspace requires two-step sign-in. It can't be turned off.", 409) : undefined);
  step("/two-factor/v1/off", (me) => {
    const off = audit.atomic(() => { const had = twoFactor.remove(me.id); if (had) audit.add("two_factor_disabled", { target: target(me) }); return had; });
    if (!off) return error("Two-step sign-in is off", 409);
    router.config.log.info("two-step sign-in disabled");
    return noStore({ ok: true });
  }, stays);

  // Handy und Codes verloren. Nur der Besitzer: ein Admin könnte sonst zusammen mit einem Rücksetz-Code ein fremdes
  // Konto übernehmen.
  router.add("POST", "/members/v1/accounts/:id/two-factor/remove", ({ caller, params }) => {
    if (!d.isOwner(caller)) return error("Only the owner can turn this off for someone else", 403);
    const m = members.get(params.id!);
    const off = m && audit.atomic(() => { const had = twoFactor.remove(m.id); if (had) audit.add("member_two_factor_removed", { target: { kind: "account", id: m.id, label: m.login } }); return had; });
    if (!off) return error("Not found", 404);
    router.config.log.info("two-step sign-in removed for a member");
    return noStore({ ok: true });
  });
}
