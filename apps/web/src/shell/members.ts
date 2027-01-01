// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Mitglieder am eigenen Server (apps/server/src/members.ts, docs/server.md „Mitglieder“): weitere Konten neben dem
// des Besitzers. Admins arbeiten wie der Besitzer, Mitglieder sehen nur Freigegebenes. Der Server verschickt keine
// Mail: Einladen und Zurücksetzen geben einen Einmal-Code, den man selbst weitergibt.
import type { SyncConfig } from "../worker/protocol.js";
import { call, failure, NoAnswer, once, SecondFactorNeeded, sessionFrom, thisDeviceName } from "./account.js";
import { guestSearch, rememberGuest } from "./guest.js";
import { secretVault } from "./storage.js";

export type MemberRole = "admin" | "member";
export interface Member { id: string; login: string; name: string; role: MemberRole; signedIn: number; pages?: number;
  /** Kennung beim Teilen: an sie gehen Freigaben (`ShareAPI.setRole`). Nur Mitglieder haben eine, Admins sehen alles. */
  shareUser?: string;
  /** Adresse des Admins, mit dessen Einmal-Code dieses Konto zuletzt sein Passwort bekam. */
  codeBy?: string;
  twoFactor?: boolean;
  /** Der zweite Faktor ist Pflicht und fehlt hier noch: Zeitpunkt, ab dem es ohne nicht mehr geht. */
  twoFactorDue?: number;
  /** Mit dem Firmen-Login verbunden; `companyOnly`: hat gar kein eigenes Passwort. */
  companySignIn?: boolean; companyOnly?: boolean }
export interface MemberInvite { id: string; kind: "invite" | "reset"; login: string; name: string; role: MemberRole; expiresAt: number }
export interface MemberList { owner?: { login: string }; members: Member[]; invites: MemberInvite[] }
export interface MemberCode { id: string; code: string; expiresAt: number }

export const ROLE_LABEL: Record<MemberRole, string> = { admin: "Admin", member: "Member" };
export const ROLE_HINT: Record<MemberRole, string> = {
  admin: "Has full access and manages members.",
  member: "Sees only the pages you share with them.",
};

const role = (value: unknown): MemberRole => (value === "admin" ? "admin" : "member");

async function send<T>(server: SyncConfig, path: string, init: { method?: string; body?: unknown }, fallback: string): Promise<T> {
  const r = await call(server.url, path, { token: server.token, ...init });
  if (!r.ok) throw await failure(r, fallback);
  return await r.json() as T;
}

/** `undefined`: der Server kennt keine Mitglieder (ältere Version) oder dieses Gerät darf sie nicht verwalten. */
export async function listMembers(server: SyncConfig): Promise<MemberList | undefined> {
  const r = await call(server.url, "/members/v1", { token: server.token });
  if (r.status === 404 || r.status === 405 || r.status === 403) return undefined;
  if (!r.ok) throw await failure(r, "Could not load members.");
  const data = await r.json() as { owner?: { login?: unknown }; members?: unknown[]; invites?: unknown[] };
  const rows = (list: unknown[] | undefined) => (Array.isArray(list) ? list : []) as Record<string, unknown>[];
  return {
    ...(typeof data.owner?.login === "string" ? { owner: { login: data.owner.login } } : {}),
    members: rows(data.members).filter((m) => typeof m.id === "string" && typeof m.login === "string").map((m) => ({
      id: m.id as string, login: m.login as string, name: typeof m.name === "string" && m.name ? m.name : m.login as string, role: role(m.role),
      signedIn: typeof m.signedIn === "number" ? m.signedIn : 0, ...(typeof m.pages === "number" ? { pages: m.pages } : {}), ...(typeof m.shareUser === "string" && m.shareUser ? { shareUser: m.shareUser } : {}), ...(typeof m.codeBy === "string" && m.codeBy ? { codeBy: m.codeBy } : {}),
      ...(m.twoFactor === true ? { twoFactor: true } : typeof m.twoFactorDue === "number" ? { twoFactorDue: m.twoFactorDue } : {}), ...(m.companySignIn === true ? { companySignIn: true } : {}), ...(m.companyOnly === true ? { companyOnly: true } : {}),
    })),
    invites: rows(data.invites).filter((c) => typeof c.id === "string" && typeof c.login === "string").map((c) => ({
      id: c.id as string, kind: c.kind === "reset" ? "reset" as const : "invite" as const, login: c.login as string, name: typeof c.name === "string" ? c.name : "",
      role: role(c.role), expiresAt: typeof c.expiresAt === "number" ? c.expiresAt : 0,
    })),
  };
}

export const inviteMember = (server: SyncConfig, login: string, as: MemberRole, name?: string) =>
  send<MemberCode>(server, "/members/v1/invites", { body: { login, role: as, ...(name?.trim() ? { name: name.trim() } : {}) } }, "Could not create the invitation.");
export const revokeInvite = (server: SyncConfig, id: string) =>
  send<{ ok: true }>(server, "/members/v1/invites/" + encodeURIComponent(id), { method: "DELETE" }, "Could not withdraw the invitation.");
/** Was ein Konto anderen gegeben hat und ohne eigenen Schritt weiter gilt, wenn es entfernt wird oder die Rolle wechselt. */
export interface Given {
  accounts: { id: string; login: string; name: string; role: MemberRole }[];
  /** `from`: das Recht gab es vorher schon, dieses Konto hat es nur erhöht. */
  access: { person: string; login?: string; page: string; role: string; from?: string }[];
}
export interface EndGiven { accounts: string[]; access: boolean }
/** `undefined`: ein älterer Server, der das nicht weiß. */
export async function memberGiven(server: SyncConfig, id: string): Promise<Given | undefined> {
  const r = await call(server.url, "/members/v1/accounts/" + encodeURIComponent(id) + "/given", { token: server.token });
  if (r.status === 404 || r.status === 405) return undefined;
  if (!r.ok) throw await failure(r, "Could not check what this person gave others.");
  const data = await r.json() as { accounts?: Given["accounts"]; access?: Given["access"] };
  return { accounts: Array.isArray(data.accounts) ? data.accounts : [], access: Array.isArray(data.access) ? data.access : [] };
}
const ending = (end: EndGiven | undefined) => (end ? { endAccounts: end.accounts, endAccess: end.access } : {});
export const setMemberRole = (server: SyncConfig, id: string, as: MemberRole, end?: EndGiven) =>
  send<{ signedOut: number }>(server, "/members/v1/accounts/" + encodeURIComponent(id) + "/role", { body: { role: as, ...ending(end) } }, "Could not change the role.");
export const resetMemberPassword = (server: SyncConfig, id: string) =>
  send<MemberCode>(server, "/members/v1/accounts/" + encodeURIComponent(id) + "/reset", { body: {} }, "Could not create a reset code.");
/** `end` nur, wenn etwas mitenden soll: ältere Server kennen allein DELETE. */
export const removeMember = (server: SyncConfig, id: string, end?: EndGiven) =>
  send<{ ok: true }>(server, "/members/v1/accounts/" + encodeURIComponent(id) + (end ? "/remove" : ""), end ? { body: ending(end) } : { method: "DELETE" }, "Could not remove the member.");

export const changeOwnPassword = (server: SyncConfig, current: string, password: string, signOutOthers: boolean, secondFactor?: string) =>
  send<{ signedOut: number }>(server, "/members/v1/me/password", { body: { current, password, signOutOthers, secondFactor } }, "Could not change the password.");
/** Wer ist mit diesem Token angemeldet? `undefined` bei Gästen über einen Link und bei älteren Servern. */
export async function memberSelf(server: SyncConfig): Promise<{ login: string; role: MemberRole } | undefined> {
  try {
    const r = await call(server.url, "/members/v1/me", { token: server.token });
    if (!r.ok) return undefined;
    const me = await r.json() as { role?: unknown; login?: unknown };
    return (me.role === "admin" || me.role === "member") && typeof me.login === "string" ? { login: me.login, role: me.role } : undefined;
  } catch { return undefined; }
}
const leaving = new Set<string>();
/**
 * Meldet sich dieses Fenster gerade selbst ab (oder hat es getan)? Der Abgleich bemerkt die beendete Sitzung manchmal
 * vor der Antwort aufs Abmelden – das ist dann kein entzogener Zugang.
 */
export const signedOutHere = (token: string): boolean => leaving.has(token);
const signedOut = new Set<string>();
/** Hat sich die Person hier selbst abgemeldet? Was dabei verloren geht, stand schon in der Rückfrage (MemberAccount.tsx). */
export const agreedToSignOut = (token: string): boolean => signedOut.has(token);
/** Abmelden am Server. Kennt er die Anmeldung schon nicht mehr (401), ist das Ziel erreicht. */
export async function signOutMember(server: SyncConfig): Promise<void> {
  leaving.add(server.token);
  signedOut.add(server.token);
  try {
    const r = await call(server.url, "/members/v1/me/logout", { token: server.token, body: {} });
    if (!r.ok && r.status !== 401) throw await failure(r, "Could not sign out.");
  } catch (e) {
    leaving.delete(server.token);
    signedOut.delete(server.token);
    throw e;
  }
}

/** Eigenes Konto löschen. `confirm`: die eigene Adresse, wenn es nur den Firmen-Login und kein Passwort gibt. */
export async function deleteOwnAccount(server: SyncConfig, proof: { current: string } | { confirm: string }, secondFactor?: string): Promise<void> {
  // Auch das beendet die Sitzung hier selbst, siehe signedOutHere.
  leaving.add(server.token);
  try {
    await send<{ signedOut: number }>(server, "/members/v1/me/delete", { body: { ...proof, secondFactor } }, "Could not delete the account.");
  } catch (e) {
    leaving.delete(server.token);
    throw e;
  }
}

/** Einladung oder Zurücksetzen einlösen: die Person setzt ihr Passwort, dieses Gerät ist danach angemeldet. */
export async function joinWithCode(url: string, code: string, password: string, request?: typeof fetch, secondFactor?: string): Promise<SyncConfig> {
  return once(["join", url, code.trim()].join("\n"), async () => {
    const r = await call(url, "/members/v1/join", { body: { code: code.trim(), password, device: thisDeviceName(), secondFactor }, ...(request ? { request } : {}) });
    if (!r.ok) throw await failure(r, "Could not use this code.");
    return sessionFrom(url, await r.json().catch(() => undefined));
  }, async (e) => {
    // Die Adresse steckt im Code, nur die Person kennt sie: Anmelden kann hier niemand für sie.
    if (e instanceof NoAnswer || e instanceof SecondFactorNeeded) return undefined;
    throw new Error("Your first try may have worked. Go back to sign in and use your email and the password you just chose.");
  });
}

/** Tokens eines Mitglieds (`bdu_`): es sieht nur Freigegebenes, also kein Token für den Arbeitsbereich dieses Geräts. */
export const isMemberSession = (device: SyncConfig) => device.token.startsWith("bdu_");
/**
 * Ein Mitglied öffnet wie ein eingeladener Gast: eigener Speicher, kein Arbeitsbereich des Besitzers auf diesem Gerät.
 * Das Token liegt verschlüsselt im Gerät. Lädt die Seite neu.
 */
export async function openAsMember(device: SyncConfig): Promise<void> {
  const id = await rememberGuest(secretVault(), { server: device.url, secret: device.token });
  location.replace(location.pathname + guestSearch(id));
}

/** Text zum Weitergeben: Adresse des Servers und Code, in dieser Reihenfolge gebraucht. */
export const codeMessage = (url: string, login: string, code: string, kind: "invite" | "reset") =>
  [kind === "invite" ? "You are invited to a Based workspace." : "Reset your Based password.", "", "Server: " + url.trim().replace(/\/+$/, ""), "Email: " + login, "Code: " + code, "",
    "Open Based, choose “Open an existing workspace”, “Sign in with email”, then “Have a code?”. The code works once."].join("\n");
