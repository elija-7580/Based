// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Mehrere Konten je Server (24.12.2026). Neben dem Konto des Besitzers (account.ts, unverändert) gibt es Konten für
// weitere Personen, jedes mit eigener E-Mail und eigenem Passwort.
//
// - Rollen: `admin` arbeitet wie der Besitzer im ganzen Arbeitsbereich und verwaltet Mitglieder; `member` sieht nur,
//   was ihm über Teilen freigegeben ist (share.ts), also zu Beginn nichts.
// - Ein Admin meldet sich über ein eigenes Geräte-Token an (`bdo_…`, devices.ts), ein Mitglied über Tokens seines
//   Share-Nutzers (`bdu_…`). Der Router unterscheidet dadurch ohne neue Aufrufer-Art; nichts, was bisher nur der
//   Besitzer erreichte, wird für Mitglieder erreichbar.
// - Einladen: der Server verschickt keine Mail. Wer verwaltet, bekommt einen Einmal-Code und gibt ihn weiter; der
//   Eingeladene setzt damit sein Passwort. Derselbe Weg setzt ein vergessenes Passwort zurück.
// - Ein Server von vorher hat keine dieser Tabellen und verhält sich wie bisher; ein älterer Server lässt sie liegen.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { SqlDatabase } from "@based/sync";
import { PASSWORD_MAX, normalizeLogin, passwordProblem, type OwnerAccount } from "./account.js";
import { atomically, type AuditActor, type AuditLog, type AuditTarget } from "./audit.js";
import { clientAddress } from "./auth-guard.js";
import type { OwnerDevices } from "./devices.js";
import { derive, type PasswordInput, type PasswordWork } from "./password-work.js";
import { bearer, error, tooMany, type Caller, type RouteResult, type Router } from "./router.js";
import type { SharePrincipal, ShareService } from "./share.js";
import type { SecondFactorCheck } from "./two-factor.js";
import { shortName } from "./names.js";
import { titleOf } from "@based/core";

export type MemberRole = "admin" | "member";
export const MEMBER_ROLES: readonly MemberRole[] = ["admin", "member"];
/** Wie lange ein Einladungs- oder Rücksetz-Code gilt. */
export const MEMBER_CODE_MS = 7 * 24 * 60 * 60_000;
export const MEMBER_FAILURE_LIMIT = 30;
export const MEMBER_FAILURE_WINDOW_MS = 10 * 60_000;

const SCRYPT = { N: 1 << 15, r: 8, p: 1 } as const;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const cleanName = (value: unknown, fallback: string) => (typeof value === "string" && value.trim() ? shortName(value) : fallback);
const isRole = (value: unknown): value is MemberRole => value === "admin" || value === "member";

export interface Member { id: string; login: string; name: string; role: MemberRole; createdAt: number; shareUser: string | undefined;
  /** Adresse des Admins, dessen Einmal-Code zuletzt das Passwort gesetzt hat: er könnte ihn selbst eingelöst haben. */
  codeBy: string | undefined }
export interface MemberCode { id: string; kind: "invite" | "reset"; login: string; name: string; role: MemberRole; account: string | undefined; createdAt: number; expiresAt: number; issuer: string | undefined }

export class MemberAccounts {
  private readonly decoySalt = randomBytes(16);

  constructor(private readonly db: SqlDatabase, private readonly now: () => number = Date.now) {
    db.exec("CREATE TABLE IF NOT EXISTS member_accounts (id TEXT PRIMARY KEY, login TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, params TEXT NOT NULL, created REAL NOT NULL, updated REAL NOT NULL, share_user TEXT, code_by TEXT)");
    db.exec("CREATE TABLE IF NOT EXISTS member_codes (hash TEXT PRIMARY KEY, id TEXT NOT NULL, kind TEXT NOT NULL, login TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, account TEXT, created REAL NOT NULL, expires REAL NOT NULL, issuer TEXT)");
    db.exec("CREATE TABLE IF NOT EXISTS member_devices (device TEXT PRIMARY KEY, account TEXT NOT NULL, created REAL NOT NULL)");
  }

  private member(r: Record<string, unknown> | undefined): Member | undefined {
    if (!r) return undefined;
    // Eine Rolle, die diese Version nicht kennt, gilt als die schwächere.
    return { id: String(r.id), login: String(r.login), name: String(r.name), role: r.role === "admin" ? "admin" : "member", createdAt: Number(r.created), shareUser: r.share_user == null ? undefined : String(r.share_user), codeBy: r.code_by == null ? undefined : String(r.code_by) };
  }

  list(): Member[] {
    return this.db.all("SELECT id, login, name, role, created, share_user, code_by FROM member_accounts ORDER BY created").map((r) => this.member(r)!);
  }
  get(id: string): Member | undefined {
    return this.member(this.db.all("SELECT id, login, name, role, created, share_user, code_by FROM member_accounts WHERE id = ?", [id])[0]);
  }
  byLogin(login: string | undefined): Member | undefined {
    return login === undefined ? undefined : this.member(this.db.all("SELECT id, login, name, role, created, share_user, code_by FROM member_accounts WHERE login = ?", [login])[0]);
  }
  byShareUser(userID: string): Member | undefined {
    return this.member(this.db.all("SELECT id, login, name, role, created, share_user, code_by FROM member_accounts WHERE share_user = ?", [userID])[0]);
  }
  byDevice(device: string | undefined): Member | undefined {
    if (device === undefined) return undefined;
    const r = this.db.all("SELECT account FROM member_devices WHERE device = ?", [device])[0];
    return r ? this.get(String(r.account)) : undefined;
  }

  create(login: string, name: string, role: MemberRole, password: string, shareUser: string | undefined): Member {
    const salt = randomBytes(16), now = this.now(), id = randomUUID();
    this.db.run("INSERT INTO member_accounts(id, login, name, role, salt, hash, params, created, updated, share_user) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, login, name, role, salt.toString("base64"), derive(password, salt, SCRYPT).toString("base64"), JSON.stringify(SCRYPT), now, now, shareUser ?? null]);
    return this.get(id)!;
  }

  /** Immer genau eine scrypt-Rechnung, auch ohne passendes Konto. */
  verify(login: string | undefined, password: string): Member | undefined {
    const i = this.input(login, password);
    if (!i) return undefined;
    const given = derive(i.password, i.salt, i.cost);
    return i.expected && given.length === i.expected.length && timingSafeEqual(given, i.expected) ? this.get(i.id!) : undefined;
  }
  /** Was `verify` rechnet (password-work.ts). */
  input(login: string | undefined, password: string): (PasswordInput & { expected?: Buffer; id?: string }) | undefined {
    const r = login === undefined ? undefined : this.db.all("SELECT id, salt, hash, params FROM member_accounts WHERE login = ?", [login])[0];
    if (!r || password.length > PASSWORD_MAX) return { password: password.slice(0, PASSWORD_MAX), salt: this.decoySalt, cost: SCRYPT };
    try {
      return { id: String(r.id), password, salt: Buffer.from(String(r.salt), "base64"), cost: JSON.parse(String(r.params)) as PasswordInput["cost"], expected: Buffer.from(String(r.hash), "base64") };
    } catch { return undefined; }
  }

  setPassword(id: string, password: string) {
    const salt = randomBytes(16);
    this.db.run("UPDATE member_accounts SET salt = ?, hash = ?, params = ?, updated = ? WHERE id = ?", [salt.toString("base64"), derive(password, salt, SCRYPT).toString("base64"), JSON.stringify(SCRYPT), this.now(), id]);
  }
  /** Bleibt auch nach einem selbst gesetzten Passwort stehen: das könnte derselbe Admin gewesen sein. */
  setCodeBy(id: string, login: string | undefined) {
    this.db.run("UPDATE member_accounts SET code_by = ? WHERE id = ?", [login ?? null, id]);
  }
  setRole(id: string, role: MemberRole) {
    this.db.run("UPDATE member_accounts SET role = ?, updated = ? WHERE id = ?", [role, this.now(), id]);
  }
  setShareUser(id: string, shareUser: string) {
    this.db.run("UPDATE member_accounts SET share_user = ?, updated = ? WHERE id = ?", [shareUser, this.now(), id]);
  }
  remove(id: string) {
    this.db.run("DELETE FROM member_accounts WHERE id = ?", [id]);
    this.db.run("DELETE FROM member_codes WHERE account = ?", [id]);
    this.db.run("DELETE FROM member_devices WHERE account = ?", [id]);
  }

  // Geräte eines Admins (bdo_-Tokens)
  markDevice(device: string, account: string) {
    this.db.run("INSERT OR REPLACE INTO member_devices(device, account, created) VALUES(?, ?, ?)", [device, account, this.now()]);
  }
  devices(account: string): string[] {
    return this.db.all("SELECT device FROM member_devices WHERE account = ?", [account]).map((r) => String(r.device));
  }
  /** Ein Gerät oder App-Zugang, den ein Admin anlegt oder koppelt, gehört zu seinem Konto und endet mit ihm. */
  adopt(parent: string | undefined, device: string) {
    const owner = this.byDevice(parent);
    if (owner) this.markDevice(device, owner.id);
  }
  forgetDevice(device: string) {
    this.db.run("DELETE FROM member_devices WHERE device = ?", [device]);
  }
  /** Ist das ein Gerät eines Admins? Nach einem Rollenwechsel gibt es keine Geräte mehr, deshalb reicht die Rolle jetzt. */
  isAdminDevice(device: string | undefined): boolean {
    return this.byDevice(device)?.role === "admin";
  }

  // Einmal-Codes
  private code(r: Record<string, unknown>): MemberCode {
    return { id: String(r.id), kind: r.kind === "reset" ? "reset" : "invite", login: String(r.login), name: String(r.name), role: r.role === "admin" ? "admin" : "member", account: r.account == null ? undefined : String(r.account), createdAt: Number(r.created), expiresAt: Number(r.expires), issuer: r.issuer == null ? undefined : String(r.issuer) };
  }
  /** Neuer Code; ein älterer für dieselbe Adresse verfällt. Den Code gibt es nur hier, einmal. */
  newCode(kind: "invite" | "reset", login: string, name: string, role: MemberRole, account?: string, issuer?: string): { code: string; entry: MemberCode } {
    this.db.run("DELETE FROM member_codes WHERE login = ?", [login]);
    const code = "bdi_" + randomBytes(24).toString("base64url"), now = this.now(), id = randomUUID();
    this.db.run("INSERT INTO member_codes(hash, id, kind, login, name, role, account, created, expires, issuer) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [sha(code), id, kind, login, name, role, account ?? null, now, now + MEMBER_CODE_MS, issuer ?? null]);
    return { code, entry: { id, kind, login, name, role, account, createdAt: now, expiresAt: now + MEMBER_CODE_MS, issuer } };
  }
  codes(): MemberCode[] {
    this.db.run("DELETE FROM member_codes WHERE expires <= ?", [this.now()]);
    return this.db.all("SELECT id, kind, login, name, role, account, created, expires, issuer FROM member_codes ORDER BY created").map((r) => this.code(r));
  }
  findCode(code: string): MemberCode | undefined {
    const r = this.db.all("SELECT id, kind, login, name, role, account, created, expires, issuer FROM member_codes WHERE hash = ?", [sha(code.trim())])[0];
    return r && Number(r.expires) > this.now() ? this.code(r) : undefined;
  }
  /** Offene Codes, die dieses Konto ausgestellt hat: sie enden mit ihm, sonst käme die Person darüber zurück. */
  dropCodesBy(issuer: string) {
    this.db.run("DELETE FROM member_codes WHERE issuer = ?", [issuer]);
  }
  /** Offene Codes für dieses Konto. */
  dropCodesFor(account: string) {
    this.db.run("DELETE FROM member_codes WHERE account = ?", [account]);
  }
  dropCode(id: string): boolean {
    const had = this.db.all("SELECT id FROM member_codes WHERE id = ?", [id]).length > 0;
    this.db.run("DELETE FROM member_codes WHERE id = ?", [id]);
    return had;
  }
}

const noStore = (value: unknown, status = 200): RouteResult => ({ status, json: value, headers: { "Cache-Control": "no-store" } });
const parse = (body: Buffer): Record<string, unknown> => {
  try { return (JSON.parse(body.toString("utf8")) as Record<string, unknown> | null) ?? {}; } catch { return {}; }
};

export interface MembersDeps { work: PasswordWork; members: MemberAccounts; account: OwnerAccount; devices: OwnerDevices; share: ShareService; manage: (caller: Caller<unknown> | undefined) => boolean; now?: () => number; audit?: AuditLog | undefined;
  /** Zweiter Faktor nach dem Passwort (two-factor.ts). */
  second?: SecondFactorCheck | undefined;
  /** Der zweite Faktor ist Pflicht und fehlt nach der Frist (two-factor-policy.ts): Antwort zum Einrichten. */
  enroll?: ((m: Member) => RouteResult) | undefined;
  /** Was andere Dateien zu einem Konto wissen (zweiter Faktor, Firmen-Login), für die Liste. */
  extra?: ((id: string) => Record<string, boolean | number>) | undefined;
  /** Rollenwechsel oder Entfernung, innerhalb der Transaktion. */
  onCutOff?: (id: string) => void;
  /** Das Konto wurde entfernt; `bySelf`: von der Person selbst gelöscht. */
  onRemoved?: ((id: string, bySelf: boolean) => void) | undefined;
  /** Die Person hat mit einem Einmal-Code ein eigenes Passwort gesetzt. */
  onPasswordSet?: ((id: string) => void) | undefined }

/** Das Konto hinter einem Aufrufer: Admin über sein Gerät, Mitglied über seinen Share-Nutzer. */
export function memberOf(members: MemberAccounts, caller: Caller<unknown> | undefined): Member | undefined {
  if (caller?.kind === "owner") return members.byDevice(caller.device);
  if (caller?.kind === "shared") {
    const p = caller.principal as SharePrincipal;
    return p.kind === "user" ? members.byShareUser(p.user.id) : undefined;
  }
  return undefined;
}

/**
 * Was der Server Admins nicht gibt, weil es ihr Konto überlebte oder den Server selbst öffnet: gemeinsame Geheimnisse
 * (Adressbuch-Passwort, Webhook von GitHub) und alles, womit man am Server Befehle ausführt (Coding-Agenten, Terminal):
 * dort läse man das Server-Token aus der Umgebung des Prozesses. Den Stand der Modelle dürfen sie weiter lesen.
 */
const CODING_READS = new Set(["/coding/agents", "/coding/models", "/coding/chatgpt", "/coding/claude"]);
/** `path` ist das Muster der Route, nicht die Adresse der Anfrage. */
export function ownerOnlyRoute(method: string, path: string): boolean {
  // Die lokale Messenger-Verbindung gehört dem Besitzer, auch wenn Admins den Workspace verwalten.
  if (path.startsWith("/beeper/v1/")) return true;
  if (path.startsWith("/agents/v1/picture-turns") || path === "/agents/v1/usage" || path === "/contacts/v1/phone" || path === "/github/v1/connection/webhook") return true;
  return path.startsWith("/coding/") && !(method === "GET" && CODING_READS.has(path));
}

export function registerMembers(router: Router, deps: MembersDeps) {
  const { members, account, devices, share, manage, audit } = deps;
  const self = (m: Member): AuditActor => ({ kind: m.role, id: m.id, label: m.login, account: m.id });
  const target = (m: Pick<Member, "id" | "login">): AuditTarget => ({ kind: "account", id: m.id, label: m.login });
  /**
   * Admins verwaltet nur der Besitzer. Dürfte ein Admin Admins einladen oder ihr Passwort zurücksetzen, behielte er über
   * den selbst eingelösten Code Zugang, wenn sein eigenes Konto entfernt ist.
   */
  const ownerOnly = (caller: Caller<unknown> | undefined, ...roles: MemberRole[]) =>
    roles.includes("admin") && memberOf(members, caller) !== undefined ? error("Only the owner can manage admins", 403) : undefined;
  const now = deps.now ?? Date.now;
  const second: SecondFactorCheck = deps.second ?? (() => undefined);
  // Fehlversuche zählen je Konto, nicht über alle: sonst sperrt, wer an einem Konto rät, alle anderen mit aus.
  // Einmal-Codes haben 192 Bit und brauchen das nicht; dort gilt die Sperre je Adresse des Anfragenden.
  const failed = new Map<string, number[]>();
  const attempt = <T>(req: IncomingMessage, secret: string, path: string, verify: () => T | undefined, bucket?: string, client = clientAddress(req)): { ok: true; value: T } | { ok: false; retryAfter?: number } => {
    const t = now();
    let recent = bucket === undefined ? [] : (failed.get(bucket) ?? []).filter((at) => t - at < MEMBER_FAILURE_WINDOW_MS);
    if (recent.length >= MEMBER_FAILURE_LIMIT && !router.guard.trusts(client)) return { ok: false, retryAfter: Math.max(1, Math.ceil((recent[0]! + MEMBER_FAILURE_WINDOW_MS - t) / 1000)) };
    const found = router.guard.check(client, secret, path, verify, () => ({ kind: "account" }), true);
    if (bucket !== undefined) {
      if (!found.ok && found.retryAfter === undefined) recent = [...recent, t];
      if (recent.length) failed.set(bucket, recent); else failed.delete(bucket);
      if (failed.size > 1000) for (const [key, at] of failed) if (!at.some((x) => t - x < MEMBER_FAILURE_WINDOW_MS)) failed.delete(key);
    }
    return found;
  };
  const denied = (found: { retryAfter?: number }, message: string) => (found.retryAfter === undefined ? error(message, 401) : tooMany(found.retryAfter));
  const small = { bodyLimit: 4096 };
  const open = { access: "public" as const, bodyLimit: 4096 };
  const shared = { access: "shared" as const, bodyLimit: 4096 };

  /** Alle Anmeldungen eines Kontos beenden (Admin-Geräte und Tokens des Share-Nutzers). */
  const signOutAll = (m: Member, except?: { device?: string | undefined; token?: string | undefined }): number => {
    let n = 0;
    for (const id of members.devices(m.id)) {
      if (id === except?.device) continue;
      devices.remove(id);
      members.forgetDevice(id);
      n++;
    }
    if (m.shareUser) n += share.dropUserTokens(m.shareUser, { except: except?.token });
    return n;
  };
  /** Konto endet oder wechselt die Rolle: Anmeldungen, selbst angelegte Zugänge, ausgestellte Codes und Links enden mit. */
  const cutOff = (m: Member): { signedOut: number; links: number } => {
    deps.onCutOff?.(m.id);
    members.dropCodesBy(m.id);
    return { signedOut: signOutAll(m), links: share.endLinksOf(m.id) };
  };

  /**
   * Was dieses Konto anderen gegeben hat und ohne eigenen Schritt weiter gälte: Konten, deren Passwort zuletzt ein Code
   * von ihm gesetzt hat, und Rechte an Seiten. Offene Codes und Links enden immer mit (`cutOff`). Freigaben von vor dem
   * 28.12.2026 nennen niemanden und fehlen hier.
   */
  const givers = (m: Member) => (m.shareUser ? [m.id, m.shareUser] : [m.id]);
  const introduced = (m: Member) => members.list().filter((x) => x.id !== m.id && x.codeBy === m.login);
  const given = (m: Member) => ({
    accounts: introduced(m).map((x) => ({ id: x.id, login: x.login, name: x.name, role: x.role })),
    access: share.givenBy(givers(m)).map(({ grant, from }) => ({ person: share.userName(grant.userID) ?? "Someone", login: members.byShareUser(grant.userID)?.login, page: titleOf(share.store, grant.pageID), role: grant.role, ...(from ? { from } : {}) })),
  });
  /** Beenden, was ausgewählt ist; in derselben Transaktion wie das Entfernen oder der Rollenwechsel. */
  const endGiven = (m: Member, wish: { accounts: string[]; access: boolean }): number => {
    let removed = 0;
    // Zuerst die Rechte: mit einem Konto verschwinden auch seine Freigaben, ohne eigenen Eintrag.
    if (wish.access) for (const { grant, from } of share.endGivenBy(givers(m))) {
      audit?.add(from ? "share_access_set" : "share_access_removed", { target: { kind: "page", id: grant.pageID }, detail: { person: share.userName(grant.userID), role: from } });
    }
    for (const x of introduced(m)) if (wish.accounts.includes(x.id)) { remove(x, "member_removed"); removed++; }
    return removed;
  };
  const wishOf = (v: Record<string, unknown>) => ({ accounts: Array.isArray(v.endAccounts) ? v.endAccounts.filter((x): x is string => typeof x === "string") : [], access: v.endAccess === true });

  /** Konto entfernen, durch andere (`member_removed`) oder die Person selbst. Seiten bleiben, sie gehören dem Arbeitsbereich. */
  const remove = (m: Member, action: "member_removed" | "member_deleted_account"): number => atomically(audit, () => {
    const actor = action === "member_deleted_account" ? self(m) : undefined;
    const ended = cutOff(m);
    // Links eines Mitglieds hängen an seinem Nutzer des Teilens, die eines Admins an seinem Konto.
    const links = ended.links + (m.shareUser ? share.endLinksOf(m.shareUser) : 0);
    if (m.shareUser) share.deleteUser(m.shareUser);
    members.remove(m.id);
    deps.onRemoved?.(m.id, action === "member_deleted_account");
    audit?.add(action, { ...(actor ? { actor } : {}), target: target(m), detail: { role: m.role, signedOut: ended.signedOut, linksEnded: links } });
    return ended.signedOut;
  });

  const signIn = (m: Member, name: unknown, method?: "company"): RouteResult => {
    if (m.role === "admin") {
      const r = atomically(audit, () => { const made = devices.add(cleanName(name, "Signed-in device")); members.markDevice(made.device.id, m.id); return made; });
      router.config.log.info("member sign-in", { device: r.device.id, role: m.role });
      audit?.add("sign_in", { actor: self(m), target: { kind: "device", id: r.device.id, label: r.device.name }, detail: { role: m.role, method } });
      return noStore({ device: r.device, token: r.token, role: m.role, login: m.login, name: m.name }, 201);
    }
    let userID = m.shareUser;
    if (!userID || !share.state.users.some((u) => u.id === userID)) {
      userID = share.createUser(m.name).id;
      members.setShareUser(m.id, userID);
    }
    const token = share.issueUserToken(userID)!;
    router.config.log.info("member sign-in", { role: m.role });
    audit?.add("sign_in", { actor: self(m), target: { kind: "device", label: cleanName(name, "Signed-in device") }, detail: { role: m.role, method } });
    return noStore({ token, role: m.role, login: m.login, name: m.name }, 201);
  };

  const view = (m: Member, live: ReadonlySet<string>) => {
    const user = m.shareUser ? share.user(m.shareUser) : undefined;
    const signedIn = m.role === "admin" ? members.devices(m.id).filter((id) => live.has(id) && !id.startsWith("mcp-")).length : (user?.tokenHashes.length ?? 0);
    return { id: m.id, login: m.login, name: m.name, role: m.role, createdAt: m.createdAt, signedIn, ...(m.codeBy ? { codeBy: m.codeBy } : {}), ...deps.extra?.(m.id), ...(m.role === "member" && user ? { shareUser: user.id, pages: share.grantsOf(user.id).length } : {}) };
  };
  const loginTaken = (login: string) => account.state().login === login || members.byLogin(login) !== undefined;

  // MARK: Verwalten (Besitzer oder Admin)

  router.add("GET", "/members/v1", ({ caller }) => {
    if (!manage(caller)) return error("Only the owner or an admin can manage members", 403);
    const owner = account.state(), live = new Set(devices.list().map((d) => d.id));
    return noStore({ owner: owner.configured ? { login: owner.login } : undefined, members: members.list().map((m) => view(m, live)), invites: members.codes().map((c) => ({ id: c.id, kind: c.kind, login: c.login, name: c.name, role: c.role, expiresAt: c.expiresAt })) });
  });

  router.add("POST", "/members/v1/invites", ({ caller, body }) => {
    if (!manage(caller)) return error("Only the owner or an admin can invite members", 403);
    const v = parse(body);
    const login = normalizeLogin(v.login);
    if (!login) return error("Enter a valid email address", 400);
    if (!isRole(v.role)) return error("Choose a role: admin or member", 400);
    const refused = ownerOnly(caller, v.role, ...members.codes().filter((c) => c.login === login).map((c) => c.role));
    if (refused) return refused;
    if (loginTaken(login)) return error("Someone with this email address already has an account here", 409);
    const role = v.role;
    const { code, entry } = atomically(audit, () => {
      audit?.add("member_invited", { target: { kind: "account", label: login }, detail: { role } });
      return members.newCode("invite", login, cleanName(v.name, login.split("@")[0]!), role, undefined, memberOf(members, caller)?.id);
    });
    router.config.log.info("member invited", { role });
    return noStore({ id: entry.id, code, login, role, expiresAt: entry.expiresAt }, 201);
  }, small);

  router.add("DELETE", "/members/v1/invites/:id", ({ caller, params }) => {
    if (!manage(caller)) return error("Only the owner or an admin can manage members", 403);
    const c = members.codes().find((x) => x.id === params.id);
    const refused = c && ownerOnly(caller, c.role);
    if (refused) return refused;
    const dropped = atomically(audit, () => {
      const had = members.dropCode(params.id!);
      if (had) audit?.add("member_code_withdrawn", { target: { kind: "account", id: c?.account, label: c?.login }, detail: { kind: c?.kind } });
      return had;
    });
    if (!dropped) return error("Not found", 404);
    return noStore({ ok: true });
  });

  router.add("POST", "/members/v1/accounts/:id/role", ({ caller, params, body }) => {
    if (!manage(caller)) return error("Only the owner or an admin can manage members", 403);
    const m = members.get(params.id!);
    if (!m) return error("Not found", 404);
    const v = parse(body);
    if (!isRole(v.role)) return error("Choose a role: admin or member", 400);
    if (memberOf(members, caller)?.id === m.id) return error("You can't change your own role", 409);
    const refused = ownerOnly(caller, m.role, v.role);
    if (refused) return refused;
    if (v.role === m.role) return noStore({ ok: true, signedOut: 0 });
    const wish = wishOf(v);
    if (memberOf(members, caller)?.id !== undefined && wish.accounts.includes(memberOf(members, caller)!.id)) return error("You can't remove your own account", 409);
    // Die Rolle entscheidet, welche Art Token gilt: alle Anmeldungen enden, die Person meldet sich neu an.
    // Ein Rücksetz-Code aus der Zeit davor gälte sonst auch für die neue Rolle, egal wer ihn ausgestellt hat.
    const role = v.role, signedOut = atomically(audit, () => {
      members.dropCodesFor(m.id);
      endGiven(m, wish);
      const ended = cutOff(m);
      members.setRole(m.id, role);
      audit?.add("member_role_changed", { target: target(m), detail: { from: m.role, to: role, signedOut: ended.signedOut, linksEnded: ended.links } });
      return ended.signedOut;
    });
    router.config.log.info("member role changed", { role, signedOut });
    return noStore({ ok: true, signedOut });
  }, { bodyLimit: 65_536 });

  router.add("POST", "/members/v1/accounts/:id/reset", ({ caller, params }) => {
    if (!manage(caller)) return error("Only the owner or an admin can manage members", 403);
    const m = members.get(params.id!);
    if (!m) return error("Not found", 404);
    const refused = ownerOnly(caller, m.role);
    if (refused) return refused;
    const { code, entry } = atomically(audit, () => {
      audit?.add("member_reset_code_created", { target: target(m) });
      return members.newCode("reset", m.login, m.name, m.role, m.id, memberOf(members, caller)?.id);
    });
    router.config.log.info("member reset code issued");
    return noStore({ id: entry.id, code, login: m.login, expiresAt: entry.expiresAt }, 201);
  }, small);

  router.add("GET", "/members/v1/accounts/:id/given", ({ caller, params }) => {
    if (!manage(caller)) return error("Only the owner or an admin can manage members", 403);
    const m = members.get(params.id!);
    if (!m) return error("Not found", 404);
    return ownerOnly(caller, m.role) ?? noStore(given(m));
  });

  const removal = (caller: Caller<unknown> | undefined, id: string, wish: { accounts: string[]; access: boolean }): RouteResult => {
    if (!manage(caller)) return error("Only the owner or an admin can manage members", 403);
    const m = members.get(id), me = memberOf(members, caller)?.id;
    if (!m) return error("Not found", 404);
    if (me !== undefined && (me === m.id || wish.accounts.includes(me))) return error("You can't remove your own account", 409);
    const refused = ownerOnly(caller, m.role, ...introduced(m).filter((x) => wish.accounts.includes(x.id)).map((x) => x.role));
    if (refused) return refused;
    const { signedOut, removed } = atomically(audit, () => { const ended = endGiven(m, wish); return { removed: ended, signedOut: remove(m, "member_removed") }; });
    router.config.log.info("member removed", { signedOut, others: removed });
    return noStore({ ok: true, signedOut });
  };
  router.add("DELETE", "/members/v1/accounts/:id", ({ caller, params }) => removal(caller, params.id!, { accounts: [], access: false }));
  // Wie DELETE, dazu `endAccounts` (Kennungen) und `endAccess`: was von diesem Konto kam, endet im selben Schritt.
  router.add("POST", "/members/v1/accounts/:id/remove", ({ caller, params, body }) => removal(caller, params.id!, wishOf(parse(body))), { bodyLimit: 65_536 });

  // MARK: Beitreten und Passwort zurücksetzen (öffentlich, mit Einmal-Code)

  router.add("POST", "/members/v1/join", ({ req, body }) => {
    const v = parse(body);
    if (typeof v.code !== "string" || !v.code.trim()) return error("Invite code required", 400);
    const given = v.code.trim();
    const found = attempt(req, `member-code\n${given}`, "/members/v1/join", () => members.findCode(given));
    if (!found.ok) return denied(found, "This code is wrong or has expired");
    const c = found.value;
    const problem = passwordProblem(v.password, c.login);
    if (problem) return error(problem, 400);
    const password = v.password as string;
    const codeFrom = c.issuer ? members.get(c.issuer)?.login : undefined;
    if (c.kind === "reset") {
      const m = c.account ? members.get(c.account) : undefined;
      if (!m) { members.dropCode(c.id); return error("This code is wrong or has expired", 401); }
      // Ganz oder gar nicht: sonst ist der Code verbraucht und das neue Passwort gilt nicht.
      return atomically(audit, () => {
        const more = deps.enroll?.(m) ?? second(req, m.id, v.secondFactor, "/members/v1/join");
        if (more) return more;
        members.setPassword(m.id, password);
        deps.onPasswordSet?.(m.id);
        members.setCodeBy(m.id, codeFrom);
        signOutAll(m);
        members.dropCode(c.id);
        router.config.log.info("member password reset");
        audit?.add("member_password_reset", { actor: self(m), target: target(m), detail: { codeFrom } });
        return signIn(m, v.device);
      });
    }
    if (loginTaken(c.login)) { members.dropCode(c.id); return error("Someone with this email address already has an account here", 409); }
    const name = cleanName(v.name, c.name);
    return atomically(audit, () => {
      const m = members.create(c.login, name, c.role, password, c.role === "member" ? share.createUser(name).id : undefined);
      members.setCodeBy(m.id, codeFrom);
      members.dropCode(c.id);
      router.config.log.info("member joined", { role: m.role });
      audit?.add("member_joined", { actor: self(m), target: target(m), detail: { role: m.role, codeFrom } });
      return signIn(m, v.device);
    });
  }, open);

  // MARK: Das eigene Konto

  router.add("GET", "/members/v1/me", ({ caller }) => {
    const m = memberOf(members, caller);
    if (m) return noStore({ role: m.role, login: m.login, name: m.name, manage: m.role === "admin" });
    if (caller?.kind === "owner") return noStore({ role: "owner", login: account.state().login, manage: manage(caller) });
    return noStore({ role: "guest", manage: false });
  }, { access: "shared" });

  /** Heikle Änderungen am eigenen Konto: Passwort und, wenn eingeschaltet, zweiter Faktor. */
  const withPassword = async (req: IncomingMessage, m: Member, v: Record<string, unknown>, path: string): Promise<RouteResult> => {
    if (typeof v.current !== "string" || !v.current) return error("Current password required", 400);
    const current = v.current;
    // Schon angemeldet: zählt je Konto, unabhängig von Fremden, die von außen raten.
    const open = () => router.guard.lockedFor(`account ${m.id}`) === 0;
    if (open()) await deps.work.prepare(members.input(m.login, current), true, open);
    // Während der Rechnung kann das Gerät abgemeldet oder das Konto entfernt worden sein.
    if (memberOf(members, router.callerOf(req))?.id !== m.id) return error("Sign in with a member account first", 403);
    const found = attempt(req, `member-login\n${m.login}\n${current}`, path, () => (members.verify(m.login, current) ? true : undefined), undefined, `account ${m.id}`);
    return found.ok ? second(req, m.id, v.secondFactor, path) : denied(found, "Wrong password");
  };

  router.add("POST", "/members/v1/me/password", async ({ req, caller, body }) => {
    const m = memberOf(members, caller);
    if (!m) return error("Sign in with a member account first", 403);
    const v = parse(body);
    // Vor dem Passwort prüfen: `withPassword` verbraucht einen Wiederherstellungs-Code, auch wenn das neue Passwort nicht geht.
    const problem = passwordProblem(v.password, m.login);
    if (problem) return error(problem, 400);
    const refused = await withPassword(req, m, v, "/members/v1/me/password");
    if (refused) return refused;
    const signedOut = atomically(audit, () => {
      members.setPassword(m.id, v.password as string);
      const ended = v.signOutOthers === true ? signOutAll(m, { device: caller?.kind === "owner" ? caller.device : undefined, token: bearer(req) }) : 0;
      audit?.add("password_changed", { target: target(m), detail: { signedOut: ended } });
      return ended;
    });
    router.config.log.info("member password changed", { signedOut });
    return noStore({ ok: true, signedOut });
  }, shared);

  // Eigenes Konto löschen. Wer nur den Firmen-Login hat, kennt hier kein Passwort und tippt stattdessen seine Adresse.
  router.add("POST", "/members/v1/me/delete", async ({ req, caller, body }) => {
    const m = memberOf(members, caller);
    if (!m) return error("Sign in with a member account first", 403);
    const v = parse(body);
    if (deps.extra?.(m.id).companyOnly === true) {
      if (normalizeLogin(v.confirm) !== m.login) return error("Type your email address to confirm", 400);
    } else {
      const refused = await withPassword(req, m, v, "/members/v1/me/delete");
      if (refused) return refused;
    }
    const signedOut = remove(m, "member_deleted_account");
    router.config.log.info("member deleted their account", { signedOut });
    return noStore({ ok: true, signedOut });
  }, shared);

  router.add("POST", "/members/v1/me/logout", ({ req, caller }) => {
    const m = memberOf(members, caller);
    if (!m) return error("Sign in with a member account first", 403);
    const device = caller?.kind === "owner" ? caller.device : undefined;
    const who = audit?.actor(), label = device ? devices.name(device) : undefined;
    if (caller?.kind === "owner" && caller.device) { devices.remove(caller.device); members.forgetDevice(caller.device); }
    else if (m.shareUser) share.dropUserTokens(m.shareUser, { only: bearer(req) ?? "" });
    audit?.add("sign_out", { actor: who, target: { kind: "device", id: device, label } });
    return noStore({ ok: true });
  }, shared);

  /** Für `/account/v1/login`: ein Mitglied anmelden, wenn die Adresse zu einem gehört. */
  return {
    withPassword, signIn, signOutAll,
    owns: (device: string) => members.byDevice(device) !== undefined,
    has: (login: string | undefined) => members.byLogin(login) !== undefined,
    login: async (req: IncomingMessage, login: string, password: string, name: unknown, code?: unknown): Promise<RouteResult> => {
      const client = clientAddress(req), known = router.guard.trusts(client);
      const full = () => { const t = now(); return (failed.get(login) ?? []).filter((at) => t - at < MEMBER_FAILURE_WINDOW_MS).length >= MEMBER_FAILURE_LIMIT; };
      const open = () => (known || !full()) && router.guard.lockedFor(client) === 0;
      if (open()) {
        const busy = await deps.work.prepare(members.input(login, password), known, open);
        if (busy) return busy;
      }
      const found = attempt(req, `member-login\n${login}\n${password}`, "/account/v1/login", () => members.verify(login, password), login);
      if (found.ok) return deps.enroll?.(found.value) ?? second(req, found.value.id, code, "/account/v1/login") ?? signIn(found.value, name);
      const current = members.byLogin(login);
      audit?.failedSignIn(current?.login, undefined, current?.id);
      return denied(found, "Wrong email or password");
    },
  };
}
