// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Zweiter Faktor am eigenen Server (apps/server/src/two-factor.ts, docs/server.md „Zweiter Faktor“): Codes aus einer
// Authenticator-App für das eigene Konto, gleich ob Besitzer, Admin oder Mitglied.
import type { SyncConfig } from "../worker/protocol.js";
import { call, failure, received, unsupported, type NewCodes } from "./account.js";

export interface TwoFactorState { available: boolean; enabled: boolean; recoveryCodes?: number;
  /** Für alle Mitglieder Pflicht. `deadline`: bis dahin hat dieses Konto Zeit; der Besitzer hat keine Frist. */
  required?: boolean; deadline?: number }

/** Pflicht für alle, für Besitzer und Admins (docs/server.md „Zweiter Faktor für alle“). */
export interface TwoFactorPolicy { required: boolean; since?: number; days: number; ownEnabled: boolean; /** So viele Mitglieder haben ihn noch nicht. */ missing: number }

/** `undefined`: der Server kennt keinen zweiten Faktor (ältere Version) oder nimmt dieses Gerät nicht an. Wirft, wenn er nicht antwortet. */
export async function twoFactorState(server: SyncConfig): Promise<TwoFactorState | undefined> {
  const r = await call(server.url, "/two-factor/v1", { token: server.token });
  if (unsupported(r)) return undefined;
  if (!r.ok) throw await failure(r, "Could not load the sign-in options.");
  const data = await r.json() as Partial<TwoFactorState>;
  return { available: data.available === true, enabled: data.enabled === true, ...(typeof data.recoveryCodes === "number" ? { recoveryCodes: data.recoveryCodes } : {}),
    ...(data.required === true ? { required: true } : {}), ...(typeof data.deadline === "number" ? { deadline: data.deadline } : {}) };
}

async function send<T>(server: SyncConfig, path: string, body: unknown, fallback: string): Promise<T> {
  const r = await call(server.url, path, { token: server.token, body });
  if (!r.ok) throw await failure(r, fallback);
  return await r.json() as T;
}

export const startTwoFactor = (server: SyncConfig, current: string, secondFactor?: string) =>
  send<{ secret: string; uri: string }>(server, "/two-factor/v1/start", { current, secondFactor }, "Could not start the setup.");
/** Der erste richtige Code schaltet ein und gibt neue Wiederherstellungs-Codes. */
export const confirmTwoFactor = (server: SyncConfig, code: string) =>
  send<NewCodes>(server, "/two-factor/v1/confirm", { code, keepUntilReceived: true }, "Could not turn on two-step sign-in.").then((r) => received(server, r));
export const stopTwoFactor = (server: SyncConfig, current: string, secondFactor?: string) =>
  send<{ ok: true }>(server, "/two-factor/v1/off", { current, secondFactor }, "Could not turn off two-step sign-in.");
export const newTwoFactorCodes = (server: SyncConfig, current: string, secondFactor?: string) =>
  send<NewCodes>(server, "/two-factor/v1/codes", { current, secondFactor, keepUntilReceived: true }, "Could not create recovery codes.").then((r) => received(server, r));
const policy = (d: Partial<TwoFactorPolicy>): TwoFactorPolicy => ({
  required: d.required === true, ...(typeof d.since === "number" ? { since: d.since } : {}), days: typeof d.days === "number" ? d.days : 14, ownEnabled: d.ownEnabled === true, missing: typeof d.missing === "number" ? d.missing : 0,
});
/** `undefined`: ein älterer Server, oder dieses Gerät darf es nicht ändern. */
export async function twoFactorPolicy(server: SyncConfig): Promise<TwoFactorPolicy | undefined> {
  const r = await call(server.url, "/two-factor/v1/policy", { token: server.token });
  if (unsupported(r)) return undefined;
  if (!r.ok) throw await failure(r, "Could not load the sign-in rules.");
  return policy(await r.json() as Partial<TwoFactorPolicy>);
}
export const requireTwoFactor = (server: SyncConfig, required: boolean, current: string, secondFactor?: string) =>
  send<Partial<TwoFactorPolicy>>(server, "/two-factor/v1/policy", { required, current, secondFactor }, "Could not save the setting.").then(policy);
/** „Jan 11, 2027“, ohne Jahr „Jan 11“. */
export const dueDay = (at: number, year = true) => new Date(at).toLocaleDateString("en-US", { ...(year ? { year: "numeric" } : {}), month: "short", day: "numeric" });

/** Nur der Besitzer: jemand hat Handy und Codes verloren. */
export const removeMemberTwoFactor = (server: SyncConfig, id: string) =>
  send<{ ok: true }>(server, "/members/v1/accounts/" + encodeURIComponent(id) + "/two-factor/remove", {}, "Could not turn off two-step sign-in.");

/** Schlüssel zum Abtippen in Vierergruppen. */
export const readableSecret = (secret: string) => secret.replace(/(.{4})(?=.)/g, "$1 ");
