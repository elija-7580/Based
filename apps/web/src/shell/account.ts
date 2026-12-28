// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Based-Konto am eigenen Server (apps/server/src/account.ts): Anmelden mit E-Mail und Passwort. Die Anmeldung gibt
// diesem Gerät ein eigenes Geräte-Token (`bdo_…`); das Passwort wird nie gespeichert.
import type { SyncConfig } from "../worker/protocol.js";

export interface AccountInfo {
  configured: boolean; login?: string; tokenRemote: boolean; recoveryCodes: number; session: boolean; manage: boolean;
  /** Dieses Gerät gehört einem Admin (shell/members.ts), nicht dem Besitzer: `login` ist dann seine Adresse. */
  admin?: boolean;
  /** Der Server kennt Mitglieder (`/members/v1`). */
  members?: boolean;
}

const base = (url: string) => url.trim().replace(/\/+$/, "");

export async function call(url: string, path: string, init: { method?: string; token?: string; body?: unknown; request?: typeof fetch } = {}): Promise<Response> {
  return (init.request ?? fetch)(base(url) + path, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"), redirect: "error", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(15000),
    headers: { ...(init.token ? { Authorization: "Bearer " + init.token } : {}), ...(init.body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  }).catch(() => { throw new NoAnswer("Could not reach the server. Check the address and your network."); });
}

/** Es kam keine Antwort. Der Server kann den Schritt trotzdem ausgeführt haben. */
export class NoAnswer extends Error {}
const unanswered = new Set<string>();
/**
 * Ein Schritt, der nur einmal geht. Blieb die Antwort aus, jetzt oder beim Versuch davor, sieht `look` nach, ob er schon
 * ausgeführt ist, bevor hier „gescheitert“ steht. `look` gibt `undefined`, wenn nichts dafür spricht.
 */
export async function once<T>(key: string, step: () => Promise<T>, look: (e: unknown) => Promise<T | undefined>): Promise<T> {
  try {
    const done = await step();
    unanswered.delete(key);
    return done;
  } catch (e) {
    if (e instanceof NoAnswer) unanswered.add(key);
    const done = unanswered.has(key) ? await look(e) : undefined;
    if (done === undefined) throw e;
    unanswered.delete(key);
    return done;
  }
}

/** Das Passwort stimmt, der Code aus der Authenticator-App fehlt oder ist falsch (components/SecondFactor.tsx fragt danach). */
export class SecondFactorNeeded extends Error {}

/** Was eine Authenticator-App zum Einrichten braucht; `ticket` weist die Person bei `enrollTwoFactor` aus. */
export interface TwoFactorSetup { ticket: string; secret: string; uri: string }
/** Das Passwort stimmt, der Server verlangt aber einen zweiten Faktor, den das Konto noch nicht hat (settings/TwoFactorSetup.tsx). */
export class TwoFactorSetupNeeded extends Error {
  constructor(message: string, readonly setup: TwoFactorSetup) { super(message); }
}

/** Meldung des Servers (kurz, englisch) oder ein allgemeiner Satz. */
export async function failure(r: Response, fallback: string): Promise<Error> {
  if (r.status === 429) return new Error("Too many attempts. Wait 15 minutes and try again.");
  if (r.status === 404 || r.status === 405) {
    // Kennt der Server den Weg, sagt er selbst, was fehlt („Not found“: Person oder Einladung gibt es nicht mehr).
    const known = await r.json().catch(() => undefined) as { error?: unknown } | undefined;
    if (known?.error === "Not found") return new Error("This no longer exists. The list is up to date again.");
    return new Error("This server has no account sign-in yet. Update the server first.");
  }
  const data = await r.json().catch(() => undefined) as { error?: unknown; secondFactor?: unknown; setUpTwoFactor?: Partial<TwoFactorSetup> } | undefined;
  const text = typeof data?.error === "string" && data.error.length < 300 ? data.error : fallback;
  const { ticket, secret, uri } = data?.setUpTwoFactor ?? {};
  if (typeof ticket === "string" && typeof secret === "string" && typeof uri === "string") return new TwoFactorSetupNeeded(text, { ticket, secret, uri });
  return data?.secondFactor === true ? new SecondFactorNeeded(text) : new Error(text);
}

/** Der Server kennt diese Auskunft nicht oder gibt sie diesem Gerät nicht: noch einmal fragen ändert nichts. */
export const unsupported = (r: Response): boolean => [401, 403, 404, 405].includes(r.status);

/** Name dieses Geräts in der Geräteliste. */
export function thisDeviceName(agent = globalThis.navigator?.userAgent ?? "", native = "__TAURI_INTERNALS__" in globalThis): string {
  const system = /iPhone/.test(agent) ? "iPhone" : /iPad/.test(agent) ? "iPad" : /Android/.test(agent) ? "Android" : /Mac/.test(agent) ? "Mac" : /Windows/.test(agent) ? "Windows" : /Linux/.test(agent) ? "Linux" : "";
  if (native) return system ? `Based on ${system}` : "Based app";
  const browser = /Firefox\//.test(agent) ? "Firefox" : /Edg\//.test(agent) ? "Edge" : /Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "Browser";
  return system ? `${browser} on ${system}` : browser;
}

/** Hat der Server ein Konto? `undefined`, wenn er die Anmeldung nicht kennt oder nicht antwortet. */
export async function accountConfigured(url: string, request?: typeof fetch): Promise<boolean | undefined> {
  try {
    const r = await call(url, "/account/v1/status", { ...(request ? { request } : {}) });
    if (!r.ok) return undefined;
    const data = await r.json() as { configured?: unknown };
    return data.configured === true;
  } catch { return undefined; }
}

/** Antwort einer Anmeldung → Verbindung dieses Geräts. */
export function sessionFrom(url: string, data: unknown): SyncConfig {
  const token = (data as { token?: unknown } | undefined)?.token;
  // `bdo_`: Besitzer oder Admin. `bdu_`: Mitglied, das nur Freigegebenes sieht (apps/server/src/members.ts).
  if (typeof token !== "string" || !/^bd[ou]_[\w-]+$/.test(token)) throw new Error("Invalid response from the server.");
  return { url: base(url), token };
}

export async function signIn(url: string, login: string, password: string, request?: typeof fetch, secondFactor?: string): Promise<SyncConfig> {
  const r = await call(url, "/account/v1/login", { body: { login, password, name: thisDeviceName(), secondFactor }, ...(request ? { request } : {}) });
  if (!r.ok) throw await failure(r, "Could not sign in.");
  return sessionFrom(url, await r.json().catch(() => undefined));
}

/** Zweiten Faktor beim Anmelden einrichten. `pass` geht danach einmal als `secondFactor` mit derselben Anmeldung hinaus. */
export async function enrollTwoFactor(url: string, ticket: string, code: string): Promise<{ recoveryCodes: string[]; pass: string }> {
  const r = await call(url, "/two-factor/v1/enroll", { body: { ticket, code } });
  if (!r.ok) throw await failure(r, "Could not turn on two-step sign-in.");
  const data = await r.json().catch(() => undefined) as { recoveryCodes?: unknown; pass?: unknown } | undefined;
  if (!Array.isArray(data?.recoveryCodes) || typeof data.pass !== "string") throw new Error("Invalid response from the server.");
  return { recoveryCodes: data.recoveryCodes.map(String), pass: data.pass };
}

export async function recoverAccount(url: string, login: string, code: string, password: string, request?: typeof fetch, secondFactor?: string): Promise<SyncConfig> {
  return once(["recover", base(url), login, code].join("\n"), async () => {
    const r = await call(url, "/account/v1/recover", { body: { login, code, password, name: thisDeviceName(), secondFactor }, ...(request ? { request } : {}) });
    if (!r.ok) throw await failure(r, "Could not reset the password.");
    return sessionFrom(url, await r.json().catch(() => undefined));
  }, () => signIn(url, login, password, request, secondFactor).catch((e: unknown) => {
    // Nach dem zweiten Schritt fragt der Server nur, wenn das neue Passwort schon gilt.
    if (e instanceof SecondFactorNeeded) throw e;
    return undefined;
  }));
}

export async function accountInfo(server: SyncConfig): Promise<AccountInfo | undefined> {
  const r = await call(server.url, "/account/v1", { token: server.token });
  if (r.status === 404 || r.status === 405) return undefined;
  if (!r.ok) throw await failure(r, "Could not load the account.");
  const info = await r.json() as AccountInfo;
  // Ein Admin ist am Server ein eigenes Konto: die Zeile zeigt seine Adresse, nicht die des Besitzers.
  const me = await call(server.url, "/members/v1/me", { token: server.token }).then(async (m) => m.ok ? await m.json() as { role?: unknown; login?: unknown; manage?: unknown } : undefined).catch(() => undefined);
  if (!me) return info;
  if (me.role === "admin" && typeof me.login === "string") return { ...info, login: me.login, session: true, manage: true, admin: true, members: true };
  return { ...info, members: true };
}

async function owner<T>(server: SyncConfig, path: string, body: unknown, fallback: string): Promise<T> {
  const r = await call(server.url, path, { token: server.token, body });
  if (!r.ok) throw await failure(r, fallback);
  return await r.json() as T;
}

/** `batch`: die alten Codes gelten weiter, bis dieses Gerät die neuen bestätigt. Ältere Server schicken es nicht. */
export interface NewCodes { recoveryCodes: string[]; batch?: string }
/** Die Codes sind da: jetzt dürfen die alten verfallen. Geht nur die Bestätigung verloren, gelten beide Listen. */
export async function received(server: SyncConfig, codes: NewCodes): Promise<NewCodes> {
  if (typeof codes.batch === "string" && codes.recoveryCodes?.length) await call(server.url, "/two-factor/v1/codes/received", { token: server.token, body: { batch: codes.batch } }).catch(() => undefined);
  return codes;
}

/** Das Konto gibt es, aber seine Wiederherstellungs-Codes kamen nie an. */
export class CodesLost extends Error {}
export const createAccount = (server: SyncConfig, login: string, password: string) =>
  once(["create", base(server.url), login].join("\n"),
    () => owner<{ login: string; recoveryCodes: string[] }>(server, "/account/v1/setup", { login, password }, "Could not create the account."),
    async () => {
      if (await accountConfigured(server.url)) throw new CodesLost("Your account was created, but its recovery codes didn’t arrive. Sign in, then choose Manage, New recovery codes.");
      return undefined;
    });
export const changePassword = (server: SyncConfig, current: string, password: string, signOutOthers: boolean, secondFactor?: string) =>
  owner<{ signedOut: number }>(server, "/account/v1/password", { current, password, signOutOthers, secondFactor }, "Could not change the password.");
export const newRecoveryCodes = (server: SyncConfig, current: string, secondFactor?: string) =>
  owner<NewCodes>(server, "/account/v1/recovery-codes", { current, secondFactor, keepUntilReceived: true }, "Could not create recovery codes.").then((r) => received(server, r));
export const setTokenAccess = (server: SyncConfig, current: string, remote: boolean, secondFactor?: string) =>
  owner<{ tokenRemote: boolean }>(server, "/account/v1/token-access", { current, remote, secondFactor }, "Could not change the setting.");
/** Konto des Besitzers löschen: Seiten, Mitglieder und gekoppelte Geräte bleiben am Server. */
export const deleteAccount = (server: SyncConfig, current: string, secondFactor?: string) =>
  owner<{ signedOut: number }>(server, "/account/v1/delete", { current, secondFactor }, "Could not delete the account.");
export const signOut = (server: SyncConfig) => owner<{ ok: true }>(server, "/account/v1/logout", {}, "Could not sign out.");

/** Gleiche Regeln wie der Server (account.ts), damit der Fehler schon im Formular steht. */
export function passwordHint(password: string, repeat?: string): string | undefined {
  if (password.length < 12) return "Use at least 12 characters.";
  if (!/[^\p{White_Space}\p{C}\p{Default_Ignorable_Code_Point}]/u.test(password)) return "Use letters, numbers or symbols, not only spaces.";
  if (repeat !== undefined && repeat !== password) return "The passwords do not match.";
  return undefined;
}
