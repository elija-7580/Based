// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Zweiter Faktor am eigenen Server (apps/server/src/two-factor.ts, docs/server.md „Zweiter Faktor“): Codes aus einer
// Authenticator-App für das eigene Konto, gleich ob Besitzer, Admin oder Mitglied.
import type { SyncConfig } from "../worker/protocol.js";
import { call, failure, received, type NewCodes } from "./account.js";

export interface TwoFactorState { available: boolean; enabled: boolean; recoveryCodes?: number }

/** `undefined`: der Server kennt keinen zweiten Faktor (ältere Version) oder antwortet nicht. */
export async function twoFactorState(server: SyncConfig): Promise<TwoFactorState | undefined> {
  try {
    const r = await call(server.url, "/two-factor/v1", { token: server.token });
    if (!r.ok) return undefined;
    const data = await r.json() as Partial<TwoFactorState>;
    return { available: data.available === true, enabled: data.enabled === true, ...(typeof data.recoveryCodes === "number" ? { recoveryCodes: data.recoveryCodes } : {}) };
  } catch { return undefined; }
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
/** Nur der Besitzer: jemand hat Handy und Codes verloren. */
export const removeMemberTwoFactor = (server: SyncConfig, id: string) =>
  send<{ ok: true }>(server, "/members/v1/accounts/" + encodeURIComponent(id) + "/two-factor/remove", {}, "Could not turn off two-step sign-in.");

/** Schlüssel zum Abtippen in Vierergruppen. */
export const readableSecret = (secret: string) => secret.replace(/(.{4})(?=.)/g, "$1 ");
