// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Based-Konto des Besitzers (21.12.2026): Anmeldung mit E-Mail und Passwort statt Haupt-Token. Das Konto liegt auf
// diesem Server, nirgends sonst; es wird keine Mail verschickt.
//
// - Eine Anmeldung legt ein eigenes Gerät an (`bdo_…`, devices.ts). Alles Weitere läuft wie bei gekoppelten Geräten:
//   einzeln widerrufbar, gespeichert ist nur der Hash.
// - Passwort: scrypt mit eigenem Salt. Wiederherstellung: Einmal-Codes (nur als Hash) oder `--account-reset` an der
//   Konsole des Servers.
// - Haupt-Token: bleibt für den Server selbst (Agenten, MCP auf Loopback). Von außen lässt es sich abschalten, sobald
//   ein Konto besteht (`tokenRemote`).
// - Falsche Passwörter und Codes zählen in der gemeinsamen Sperre (auth-guard.ts).
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { SqlDatabase } from "@based/sync";
import type { AuditActor, AuditLog } from "./audit.js";
import { clientAddress } from "./auth-guard.js";
import type { OwnerDevices } from "./devices.js";
import { error, tooMany, type Caller, type RouteResult, type Router } from "./router.js";
import type { SecondFactorCheck } from "./two-factor.js";
import { shortName } from "./names.js";

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 256;
export const RECOVERY_CODES = 8;
/** scrypt: N = 2^15, r = 8, p = 1 (rund 32 MiB und einige zehn Millisekunden je Prüfung). */
const SCRYPT = { N: 1 << 15, r: 8, p: 1 } as const;
const KEY_BYTES = 32;
/**
 * Grenze je Anmeldename, zusätzlich zur Sperre je Adresse (auth-guard.ts): Wer von vielen Adressen aus rät, wird hier
 * gebremst. Trifft nur neue Anmeldungen von Adressen, die der Server noch nicht kennt. Angemeldete Geräte zählen für
 * sich, und ein Wiederherstellungs-Code (60 Bit) geht immer: So sperrt niemand von außen den Besitzer aus.
 */
export const ACCOUNT_FAILURE_LIMIT = 30;
export const ACCOUNT_FAILURE_WINDOW_MS = 10 * 60_000;
/** Grenze über alle Namen: jede Prüfung kostet Rechenzeit, auch für Namen, die es nicht gibt. */
export const TOTAL_FAILURE_LIMIT = 100;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const derive = (password: string, salt: Buffer, p: { N: number; r: number; p: number }) => scryptSync(password.normalize("NFKC"), salt, KEY_BYTES, { ...p, maxmem: 256 * p.N * p.r });

/** E-Mail als Anmeldename: ohne Rand, klein geschrieben. */
export function normalizeLogin(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const login = value.trim().toLowerCase();
  return login.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login) ? login : undefined;
}

/** Mindestens ein sichtbares Zeichen: kein Leerraum (auch U+3000), kein Steuer- oder Nullbreitenzeichen. */
const VISIBLE = /[^\p{White_Space}\p{C}\p{Default_Ignorable_Code_Point}]/u;

/** Warum ein Passwort nicht geht (englisch, für die Oberfläche), sonst `undefined`. */
export function passwordProblem(value: unknown, login?: string): string | undefined {
  if (typeof value !== "string" || value.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (value.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  if (login && value.toLowerCase() === login) return "Do not use your email address as the password.";
  if (!VISIBLE.test(value)) return "Use letters, numbers or symbols, not only spaces.";
  if (/^(.)\1*$/.test(value)) return "Do not repeat a single character.";
  return undefined;
}

/** Code wie `k3fd-9xwq-m2ha`: 60 Bit, ohne leicht verwechselbare Zeichen. */
export function newRecoveryCode(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(12);
  let out = "";
  for (let i = 0; i < 12; i++) out += alphabet[bytes[i]! % alphabet.length] + (i % 4 === 3 && i < 11 ? "-" : "");
  return out;
}
export const cleanCode = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

export interface AccountState { configured: boolean; login?: string; tokenRemote: boolean; recoveryCodes: number }

export class OwnerAccount {
  /** Für Anmeldeversuche mit unbekanntem Namen: gleiche Rechenzeit wie bei einem bekannten. */
  private readonly decoySalt = randomBytes(16);

  constructor(private readonly db: SqlDatabase, private readonly now: () => number = Date.now) {
    db.exec("CREATE TABLE IF NOT EXISTS owner_account (id INTEGER PRIMARY KEY CHECK (id = 1), login TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, params TEXT NOT NULL, created REAL NOT NULL, updated REAL NOT NULL, token_remote INTEGER NOT NULL DEFAULT 1)");
    db.exec("CREATE TABLE IF NOT EXISTS owner_recovery (hash TEXT PRIMARY KEY, created REAL NOT NULL)");
    db.exec("CREATE TABLE IF NOT EXISTS owner_sessions (device TEXT PRIMARY KEY, created REAL NOT NULL)");
  }

  private row() {
    return this.db.all("SELECT login, salt, hash, params, token_remote FROM owner_account WHERE id = 1")[0];
  }

  state(): AccountState {
    const r = this.row();
    if (!r) return { configured: false, tokenRemote: true, recoveryCodes: 0 };
    return { configured: true, login: String(r.login), tokenRemote: Number(r.token_remote) !== 0, recoveryCodes: this.db.all("SELECT hash FROM owner_recovery").length };
  }

  /** Gilt das Haupt-Token auch für Anfragen von außen? Ohne Konto immer. */
  tokenRemote(): boolean {
    const r = this.row();
    return !r || Number(r.token_remote) !== 0;
  }

  setTokenRemote(on: boolean) {
    this.db.run("UPDATE owner_account SET token_remote = ?, updated = ? WHERE id = 1", [on ? 1 : 0, this.now()]);
  }

  /** Konto anlegen; die Codes gibt es nur hier, einmal. */
  create(login: string, password: string): string[] {
    if (this.row()) throw new Error("account exists");
    const salt = randomBytes(16);
    const now = this.now();
    this.db.run("INSERT INTO owner_account(id, login, salt, hash, params, created, updated, token_remote) VALUES(1, ?, ?, ?, ?, ?, ?, 1)", [login, salt.toString("base64"), derive(password, salt, SCRYPT).toString("base64"), JSON.stringify(SCRYPT), now, now]);
    return this.newRecoveryCodes();
  }

  verify(login: string | undefined, password: string): boolean {
    const r = this.row();
    if (!r || login !== String(r.login) || password.length > PASSWORD_MAX) {
      derive(password.slice(0, PASSWORD_MAX), this.decoySalt, SCRYPT);
      return false;
    }
    let params: { N: number; r: number; p: number };
    try { params = JSON.parse(String(r.params)) as typeof params; } catch { return false; }
    const expected = Buffer.from(String(r.hash), "base64");
    const given = derive(password, Buffer.from(String(r.salt), "base64"), params);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  setPassword(password: string) {
    const salt = randomBytes(16);
    this.db.run("UPDATE owner_account SET salt = ?, hash = ?, params = ?, updated = ? WHERE id = 1", [salt.toString("base64"), derive(password, salt, SCRYPT).toString("base64"), JSON.stringify(SCRYPT), this.now()]);
  }

  /** Neue Codes; alle alten verfallen. */
  newRecoveryCodes(): string[] {
    const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
    this.db.run("DELETE FROM owner_recovery");
    for (const c of codes) this.db.run("INSERT INTO owner_recovery(hash, created) VALUES(?, ?)", [sha(cleanCode(c)), this.now()]);
    return codes;
  }

  /** Gilt dieser Code noch? Verbraucht ihn nicht. */
  hasRecoveryCode(login: string | undefined, code: string): boolean {
    const r = this.row();
    return !!r && login === String(r.login) && this.db.all("SELECT hash FROM owner_recovery WHERE hash = ?", [sha(cleanCode(code))]).length > 0;
  }

  /** Einen Code einlösen (gilt genau einmal). */
  useRecoveryCode(login: string | undefined, code: string): boolean {
    if (!this.hasRecoveryCode(login, code)) return false;
    this.db.run("DELETE FROM owner_recovery WHERE hash = ?", [sha(cleanCode(code))]);
    return true;
  }

  /** Geräte, die über die Anmeldung entstanden sind (zum Unterscheiden von gekoppelten). */
  markSession(device: string) {
    this.db.run("INSERT OR REPLACE INTO owner_sessions(device, created) VALUES(?, ?)", [device, this.now()]);
  }
  isSession(device: string | undefined): boolean {
    return device !== undefined && this.db.all("SELECT device FROM owner_sessions WHERE device = ?", [device]).length > 0;
  }
  sessions(): string[] {
    return this.db.all("SELECT device FROM owner_sessions").map((r) => String(r.device));
  }
  forgetSession(device: string) {
    this.db.run("DELETE FROM owner_sessions WHERE device = ?", [device]);
  }

  /** Konto samt Codes und Anmeldungen entfernen; das Haupt-Token gilt danach wieder überall (`--account-reset`). */
  reset(devices?: Pick<OwnerDevices, "remove">): boolean {
    const had = this.row() !== undefined;
    for (const id of this.sessions()) devices?.remove(id);
    this.db.run("DELETE FROM owner_sessions");
    this.db.run("DELETE FROM owner_recovery");
    this.db.run("DELETE FROM owner_account");
    return had;
  }
}

/** Kommt die Anfrage von diesem Rechner selbst (Loopback, kein Proxy davor)? Nur dort gilt ein abgeschaltetes Haupt-Token. */
export function isLoopbackRequest(req: Pick<IncomingMessage, "headers" | "socket">): boolean {
  const peer = (req.socket?.remoteAddress ?? "").replace(/^::ffff:/i, "");
  if (!(peer === "::1" || /^127\./.test(peer))) return false;
  return !req.headers["x-forwarded-for"] && !req.headers["forwarded"] && !req.headers["x-real-ip"];
}

const noStore = (value: unknown, status = 200): RouteResult => ({ status, json: value, headers: { "Cache-Control": "no-store" } });
const parse = (body: Buffer): Record<string, unknown> => {
  try { return (JSON.parse(body.toString("utf8")) as Record<string, unknown> | null) ?? {}; } catch { return {}; }
};
const deviceName = (value: unknown) => (typeof value === "string" && value.trim() ? shortName(value) : "Signed-in device");

/**
 * Wer Geräte, Kopplung und MCP-Zugänge verwalten darf: das Haupt-Token oder ein über das Konto angemeldetes Gerät.
 * Ein nur gekoppeltes Gerät (Handy per QR-Code) weiterhin nicht. `adminDevice`: Gerät eines Admins (members.ts).
 */
export const canManage = (account: OwnerAccount, adminDevice?: (device: string) => boolean) => (caller: Caller<unknown> | undefined): boolean =>
  caller?.kind === "owner" && (caller.device === undefined || account.isSession(caller.device) || adminDevice?.(caller.device) === true);

/** Weitere Konten (members.ts): gehört die Adresse einem Mitglied, meldet `login` es an. */
export interface OtherAccounts { owns(device: string): boolean; has(login: string | undefined): boolean; login(req: IncomingMessage, login: string, password: string, name: unknown, secondFactor?: unknown): RouteResult }

export function registerAccount(router: Router, account: OwnerAccount, devices: OwnerDevices, now: () => number = Date.now, apps?: { removeAll(): number; forget(device: string): void }, others?: OtherAccounts, audit?: AuditLog,
  /** Zweiter Faktor nach dem Passwort (two-factor.ts); ohne: wie vor dem 24.12.2026. */
  second: SecondFactorCheck = () => undefined) {
  // Das Konto des Besitzers selbst (Passwort, Codes, Haupt-Token) verwaltet nur er, kein Admin.
  const manage = canManage(account);
  type Attempt = { ok: true } | { ok: false; retryAfter?: number };
  const check = (client: string, secret: string, path: string, verify: () => boolean): Attempt => router.guard.check(client, secret, path, () => verify() || undefined, () => ({ kind: "account" }), true);
  // Fehlversuche über alle Adressen hinweg (nur im Speicher; nach einem Neustart beginnt die Zählung neu).
  let failed: { at: number; login: string | undefined }[] = [];
  /** Passwort zu einem Anmeldenamen prüfen, von jemandem, der noch nicht angemeldet ist. */
  const attempt = (req: IncomingMessage, login: string | undefined, password: string, path: string): Attempt => {
    const t = now(), client = clientAddress(req);
    failed = failed.filter((f) => t - f.at < ACCOUNT_FAILURE_WINDOW_MS);
    if (!router.guard.trusts(client)) {
      const same = failed.filter((f) => f.login === login);
      const first = same.length >= ACCOUNT_FAILURE_LIMIT ? same[0] : failed.length >= TOTAL_FAILURE_LIMIT ? failed[0] : undefined;
      if (first) return { ok: false, retryAfter: Math.max(1, Math.ceil((first.at + ACCOUNT_FAILURE_WINDOW_MS - t) / 1000)) };
    }
    const found = check(client, `login\n${login ?? ""}\n${password}`, path, () => account.verify(login, password));
    if (!found.ok && found.retryAfter === undefined) failed.push({ at: t, login });
    return found;
  };
  /**
   * Alle anderen Zugänge des Besitzers beenden: angemeldete und gekoppelte Geräte, verbundene Apps. Was einem Admin
   * gehört, bleibt; das Haupt-Token auch.
   */
  const signOutAll = (except?: string): number => {
    let n = apps?.removeAll() ?? 0;
    for (const { id } of devices.list()) {
      if (id === except || others?.owns(id)) continue;
      devices.remove(id);
      account.forgetSession(id);
      apps?.forget(id);
      n++;
    }
    return n;
  };
  const me = (): AuditActor => ({ kind: "owner", id: "owner", label: account.state().login ?? "Owner" });
  const denied = (found: { retryAfter?: number }, message: string) => (found.retryAfter === undefined ? error(message, 401) : tooMany(found.retryAfter));
  const signIn = (name: unknown, method?: "company") => {
    const r = devices.add(deviceName(name));
    account.markSession(r.device.id);
    router.config.log.info("account sign-in", { device: r.device.id });
    audit?.add("sign_in", { actor: me(), target: { kind: "device", id: r.device.id, label: r.device.name }, detail: { role: "owner", method } });
    return noStore({ device: r.device, token: r.token, role: "owner" }, 201);
  };
  const small = { bodyLimit: 4096 };
  const open = { access: "public" as const, bodyLimit: 4096 };

  // Ohne Anmeldung sichtbar ist nur, ob es ein Konto gibt (die Anmeldeseite braucht das).
  router.add("GET", "/account/v1/status", () => noStore({ configured: account.state().configured }), { access: "public" });
  router.add("GET", "/account/v1", ({ caller }) => noStore({ ...account.state(), session: caller?.kind === "owner" && account.isSession(caller.device), manage: manage(caller) }));

  router.add("POST", "/account/v1/setup", ({ caller, body }) => {
    if (!manage(caller)) return error("Set up the account from the main device", 403);
    if (account.state().configured) return error("This server already has an account", 409);
    const v = parse(body);
    const login = normalizeLogin(v.login);
    if (!login) return error("Enter a valid email address", 400);
    if (others?.has(login)) return error("Someone with this email address already has an account here", 409);
    const problem = passwordProblem(v.password, login);
    if (problem) return error(problem, 400);
    const recoveryCodes = account.create(login, v.password as string);
    router.config.log.info("account created");
    audit?.add("account_created", { target: { kind: "account", id: "owner", label: login } });
    return noStore({ login, recoveryCodes }, 201);
  }, small);

  router.add("POST", "/account/v1/login", ({ req, body }) => {
    const v = parse(body);
    const login = normalizeLogin(v.login);
    if (typeof v.password !== "string" || !v.password) return error("Email and password required", 400);
    const password = v.password;
    // Genau eine Passwortprüfung je Versuch, egal wem die Adresse gehört.
    if (login && login !== account.state().login && others?.has(login)) return others.login(req, login, password, v.name, v.secondFactor);
    const found = attempt(req, login, password, "/account/v1/login");
    if (!found.ok) {
      audit?.failedSignIn(login === account.state().login ? login : undefined);
      return denied(found, "Wrong email or password");
    }
    const more = second(req, "owner", v.secondFactor, "/account/v1/login");
    if (more) return more;
    return signIn(v.name);
  }, open);

  router.add("POST", "/account/v1/recover", ({ req, body }) => {
    const v = parse(body);
    const login = normalizeLogin(v.login);
    if (typeof v.code !== "string" || !v.code) return error("Recovery code required", 400);
    const problem = passwordProblem(v.password, login);
    if (problem) return error(problem, 400);
    const code = v.code;
    const found = check(clientAddress(req), `recover\n${login ?? ""}\n${cleanCode(code)}`, "/account/v1/recover", () => account.hasRecoveryCode(login, code));
    if (!found.ok) {
      audit?.failedSignIn(login === account.state().login ? login : undefined);
      return denied(found, "Wrong email or recovery code");
    }
    // Mit zweitem Faktor braucht es zwei Dinge: diesen Code und einen aus der App (oder einen anderen Code der Liste).
    const same = typeof v.secondFactor === "string" && cleanCode(v.secondFactor) === cleanCode(code);
    const more = second(req, "owner", same ? undefined : v.secondFactor, "/account/v1/recover");
    if (more) return more;
    account.useRecoveryCode(login, code);
    account.setPassword(v.password as string);
    // Wer per Code zurückkommt, weiß nicht, wer das alte Passwort hatte: alles, was damit entstehen konnte, endet.
    const signedOut = signOutAll();
    router.config.log.info("account recovered", { signedOut });
    audit?.add("account_recovered", { actor: me(), target: { kind: "account", id: "owner", label: login } });
    return signIn(v.name);
  }, open);

  router.add("POST", "/account/v1/logout", ({ caller }) => {
    if (caller?.kind !== "owner" || !caller.device) return error("Only a signed-in device can sign out", 400);
    audit?.add("sign_out", { target: { kind: "device", id: caller.device, label: devices.name(caller.device) } });
    devices.remove(caller.device);
    account.forgetSession(caller.device);
    return noStore({ ok: true });
  }, small);

  /** Heikle Änderungen am Konto: immer mit dem aktuellen Passwort, auch wenn das Gerät schon angemeldet ist. */
  const withPassword = (req: IncomingMessage, caller: Caller<unknown> | undefined, v: Record<string, unknown>, path: string): RouteResult | undefined => {
    if (!manage(caller)) return error("Sign in with your account on this device first", 403);
    const s = account.state();
    if (!s.configured) return error("This server has no account yet", 409);
    if (typeof v.current !== "string" || !v.current) return error("Current password required", 400);
    const current = v.current;
    // Zählt je Gerät statt je Adresse: Wer von außen rät, sperrt kein angemeldetes Gerät aus.
    const client = `device ${(caller?.kind === "owner" && caller.device) || "main"}`;
    const found = check(client, `login\n${s.login}\n${current}`, path, () => account.verify(s.login, current));
    return found.ok ? second(req, "owner", v.secondFactor, path) : denied(found, "Wrong password");
  };

  router.add("POST", "/account/v1/password", ({ req, caller, body }) => {
    const v = parse(body);
    const refused = withPassword(req, caller, v, "/account/v1/password");
    if (refused) return refused;
    const problem = passwordProblem(v.password, account.state().login);
    if (problem) return error(problem, 400);
    account.setPassword(v.password as string);
    const signedOut = v.signOutOthers === true ? signOutAll(caller?.kind === "owner" ? caller.device : undefined) : 0;
    router.config.log.info("account password changed", { signedOut });
    audit?.add("password_changed", { target: { kind: "account", id: "owner", label: account.state().login }, detail: { signedOut } });
    return noStore({ ok: true, signedOut });
  }, small);

  router.add("POST", "/account/v1/recovery-codes", ({ req, caller, body }) => {
    const refused = withPassword(req, caller, parse(body), "/account/v1/recovery-codes");
    if (refused) return refused;
    const recoveryCodes = account.newRecoveryCodes();
    audit?.add("recovery_codes_created", { target: { kind: "account", id: "owner", label: account.state().login } });
    return noStore({ recoveryCodes }, 201);
  }, small);

  // Haupt-Token von außen ab- oder anschalten. Abschalten nur von einem angemeldeten Gerät aus: wer noch mit dem
  // Haupt-Token verbunden ist, sperrte sich sonst im selben Schritt aus.
  router.add("POST", "/account/v1/token-access", ({ req, caller, body }) => {
    const v = parse(body);
    if (typeof v.remote !== "boolean") return error("expected remote: true or false", 400);
    const refused = withPassword(req, caller, v, "/account/v1/token-access");
    if (refused) return refused;
    if (!v.remote && !(caller?.kind === "owner" && account.isSession(caller.device))) return error("Sign in with your account on this device before turning the main token off", 409);
    if (!v.remote && account.state().recoveryCodes === 0) return error("Create recovery codes before turning the main token off", 409);
    account.setTokenRemote(v.remote);
    router.config.log.info("main token remote access", { remote: v.remote });
    audit?.add("server_token_access_changed", { detail: { fromOtherDevices: v.remote } });
    return noStore({ ok: true, tokenRemote: v.remote });
  }, small);
  return { attempt, withPassword, signIn };
}
