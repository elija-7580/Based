// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Mitglieder am eigenen Server (apps/server/src/members.ts, docs/server.md „Mitglieder“): weitere Konten neben dem
// des Besitzers. Admins arbeiten wie der Besitzer, Mitglieder sehen nur Freigegebenes. Der Server verschickt keine
// Mail: Einladen und Zurücksetzen geben einen Einmal-Code, den man selbst weitergibt.
import type { SyncConfig } from "../worker/protocol.js";
import { call, failure, thisDeviceName } from "./account.js";

export type MemberRole = "admin" | "member";
export interface Member { id: string; login: string; name: string; role: MemberRole; signedIn: number; pages?: number;
  /** Adresse des Admins, mit dessen Einmal-Code dieses Konto zuletzt sein Passwort bekam. */
  codeBy?: string }
export interface MemberInvite { id: string; kind: "invite" | "reset"; login: string; name: string; role: MemberRole; expiresAt: number }
export interface MemberList { owner?: { login: string }; members: Member[]; invites: MemberInvite[] }
export interface MemberCode { id: string; code: string; expiresAt: number }

export const ROLE_LABEL: Record<MemberRole, string> = { admin: "Admin", member: "Member" };
export const ROLE_HINT: Record<MemberRole, string> = {
  admin: "Works in the whole workspace like you and manages members. Background agents then need an API key.",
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
      signedIn: typeof m.signedIn === "number" ? m.signedIn : 0, ...(typeof m.pages === "number" ? { pages: m.pages } : {}), ...(typeof m.codeBy === "string" && m.codeBy ? { codeBy: m.codeBy } : {}),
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
export const setMemberRole = (server: SyncConfig, id: string, as: MemberRole) =>
  send<{ signedOut: number }>(server, "/members/v1/accounts/" + encodeURIComponent(id) + "/role", { body: { role: as } }, "Could not change the role.");
export const resetMemberPassword = (server: SyncConfig, id: string) =>
  send<MemberCode>(server, "/members/v1/accounts/" + encodeURIComponent(id) + "/reset", { body: {} }, "Could not create a reset code.");
export const removeMember = (server: SyncConfig, id: string) =>
  send<{ ok: true }>(server, "/members/v1/accounts/" + encodeURIComponent(id), { method: "DELETE" }, "Could not remove the member.");

export const changeOwnPassword = (server: SyncConfig, current: string, password: string, signOutOthers: boolean) =>
  send<{ signedOut: number }>(server, "/members/v1/me/password", { body: { current, password, signOutOthers } }, "Could not change the password.");
/** Wer ist mit diesem Token angemeldet? `undefined` bei Gästen über einen Link und bei älteren Servern. */
export async function memberSelf(server: SyncConfig): Promise<{ login: string; role: MemberRole } | undefined> {
  try {
    const r = await call(server.url, "/members/v1/me", { token: server.token });
    if (!r.ok) return undefined;
    const me = await r.json() as { role?: unknown; login?: unknown };
    return (me.role === "admin" || me.role === "member") && typeof me.login === "string" ? { login: me.login, role: me.role } : undefined;
  } catch { return undefined; }
}
export const signOutMember = (server: SyncConfig) => send<{ ok: true }>(server, "/members/v1/me/logout", { body: {} }, "Could not sign out.");

/** Einladung oder Zurücksetzen einlösen: die Person setzt ihr Passwort, dieses Gerät ist danach angemeldet. */
export async function joinWithCode(url: string, code: string, password: string, request?: typeof fetch): Promise<SyncConfig> {
  const r = await call(url, "/members/v1/join", { body: { code: code.trim(), password, device: thisDeviceName() }, ...(request ? { request } : {}) });
  if (!r.ok) throw await failure(r, "Could not use this code.");
  const token = ((await r.json().catch(() => undefined)) as { token?: unknown } | undefined)?.token;
  if (typeof token !== "string" || !/^bd[ou]_[\w-]+$/.test(token)) throw new Error("Invalid response from the server.");
  return { url: url.trim().replace(/\/+$/, ""), token };
}

/** Text zum Weitergeben: Adresse des Servers und Code, in dieser Reihenfolge gebraucht. */
export const codeMessage = (url: string, login: string, code: string, kind: "invite" | "reset") =>
  [kind === "invite" ? "You are invited to a Based workspace." : "Reset your Based password.", "", "Server: " + url.trim().replace(/\/+$/, ""), "Email: " + login, "Code: " + code, "",
    "Open Based, choose “Open an existing workspace”, “Sign in with email”, then “Have a code?”. The code works once."].join("\n");
