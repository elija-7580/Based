// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Firmen-Login (apps/server/src/company-login.ts, docs/server.md „Firmen-Login“): anmelden über den Anbieter der Firma.
// Dieses Gerät behält ein Ticket; der Code kommt aus dem Browser zurück, in dem sich die Person angemeldet hat. Im
// Web-Client geht das von selbst (oauthReturn.ts), in den Apps zeigt der Browser den Code zum Abtippen.
import { appShellPort, isMobileShell, isTauri, openExternal } from "../desktop.js";
import { OAUTH_CHANNEL, rememberPending, type OAuthReturn } from "../connections/oauthReturn.js";
import type { SyncConfig } from "../worker/protocol.js";
import { call, failure, unsupported, sessionFrom, thisDeviceName } from "./account.js";

export interface CompanySettings { issuer: string; clientID: string; label: string; domains: string[]; autoJoin: boolean; sessionDays: number; hasSecret: boolean }
export interface CompanySelf { configured: boolean; label: string; account: boolean; connected: boolean; email?: string; only: boolean }
export interface CompanyFlow { url: string; state: string; ticket: string; returns: boolean }

/** Name des Firmen-Logins an diesem Server; `undefined`, wenn es keinen gibt. */
export async function companyLabel(url: string, request?: typeof fetch): Promise<string | undefined> {
  try {
    const r = await call(url, "/company/v1/status", { ...(request ? { request } : {}) });
    const data = r.ok ? await r.json() as { configured?: unknown; label?: unknown } : undefined;
    return data?.configured === true && typeof data.label === "string" ? data.label : undefined;
  } catch { return undefined; }
}

export async function companySelf(server: SyncConfig): Promise<CompanySelf | undefined> {
  const r = await call(server.url, "/company/v1/me", { token: server.token });
  if (unsupported(r)) return undefined;
  if (!r.ok) throw await failure(r, "Could not load the sign-in options.");
  const d = await r.json() as Partial<CompanySelf>;
  return { configured: d.configured === true, label: typeof d.label === "string" ? d.label : "your company", account: d.account === true, connected: d.connected === true, only: d.only === true, ...(typeof d.email === "string" ? { email: d.email } : {}) };
}

function flow(data: unknown): CompanyFlow {
  const d = data as Partial<CompanyFlow> | undefined;
  if (typeof d?.url !== "string" || !/^https?:\/\//.test(d.url) || typeof d.state !== "string" || typeof d.ticket !== "string") throw new Error("Invalid response from the server.");
  return { url: d.url, state: d.state, ticket: d.ticket, returns: d.returns === true };
}

const native = () => isTauri() || isMobileShell() || appShellPort() !== undefined;
/** Wohin der Browser zurückkehrt; die Apps haben keine Adresse, dort zeigt der Server den Code. */
const returnAddress = () => (native() ? {} : { return: location.origin + location.pathname });

export async function startCompanySignIn(url: string, invite?: string): Promise<CompanyFlow> {
  const r = await call(url, "/company/v1/start", { body: { ...returnAddress(), ...(invite?.trim() ? { invite: invite.trim() } : {}) } });
  if (!r.ok) throw await failure(r, "Could not start the company sign-in.");
  return flow(await r.json().catch(() => undefined));
}
/** Das eigene Konto verbinden: angemeldet, mit Passwort und, wenn eingeschaltet, Code. */
export async function startCompanyConnect(server: SyncConfig, current: string, secondFactor?: string): Promise<CompanyFlow> {
  const r = await call(server.url, "/company/v1/connect", { token: server.token, body: { ...returnAddress(), current, secondFactor } });
  if (!r.ok) throw await failure(r, "Could not start the company sign-in.");
  return flow(await r.json().catch(() => undefined));
}

/** Ergebnis: ein angemeldetes Gerät, oder `undefined`, wenn nur das Konto verbunden wurde. */
export async function finishCompanySignIn(url: string, ticket: string, code: string): Promise<SyncConfig | undefined> {
  const r = await call(url, "/company/v1/finish", { body: { ticket, code, name: thisDeviceName() } });
  if (!r.ok) throw await failure(r, "Could not finish the company sign-in.");
  const data = await r.json().catch(() => undefined) as { connected?: unknown } | undefined;
  return data?.connected === true ? undefined : sessionFrom(url, data);
}

export async function disconnectCompany(server: SyncConfig, current: string, secondFactor?: string): Promise<void> {
  const r = await call(server.url, "/company/v1/disconnect", { token: server.token, body: { current, secondFactor } });
  if (!r.ok) throw await failure(r, "Could not disconnect the company sign-in.");
}

/** Muss direkt im Klick laufen, sonst blockiert der Browser das Fenster. In den Apps öffnet der Standardbrowser. */
export function reserveCompanyWindow(): Window | undefined {
  if (native()) return undefined;
  const popup = window.open("about:blank", "_blank", "popup,width=520,height=720");
  if (!popup) throw new Error("Allow pop-ups for Based, then try again.");
  popup.opener = null;
  return popup;
}
export async function showCompanyPage(f: CompanyFlow, popup: Window | undefined): Promise<void> {
  if (popup) popup.location.replace(f.url); else await openExternal(f.url);
}

/**
 * Wartet auf den Code aus dem Fenster. Ob das Fenster noch offen ist, lässt sich nicht verlässlich sehen (Anbieter
 * trennen es vom Öffner); abbrechen kann man deshalb in Based.
 */
export function waitForCompanyCode(state: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const cancelled = () => new DOMException("Cancelled", "AbortError");
    // Schon abgebrochen: Ein Abbruch von vorhin meldet sich nicht noch einmal (Astra, E15-017).
    if (signal.aborted) return reject(cancelled());
    const channel = new BroadcastChannel(OAUTH_CHANNEL);
    const stop = () => { end(); reject(cancelled()); };
    const end = () => { channel.close(); rememberPending(state, false); signal.removeEventListener("abort", stop); };
    rememberPending(state, true);
    channel.onmessage = (e: MessageEvent<OAuthReturn>) => {
      if (e.data?.state !== state) return;
      end();
      if (e.data.code) resolve(e.data.code); else reject(new Error(e.data.error ?? "The sign-in was cancelled."));
    };
    signal.addEventListener("abort", stop, { once: true });
  });
}

// MARK: Einrichten (nur der Besitzer)

export interface CompanySetup { redirectURI: string; config?: CompanySettings }

/** `undefined`: der Server kennt keinen Firmen-Login oder dieses Gerät darf ihn nicht einrichten. */
export async function companySetup(server: SyncConfig): Promise<CompanySetup | undefined> {
  const r = await call(server.url, "/company/v1/config", { token: server.token });
  if (r.status === 404 || r.status === 405 || r.status === 403) return undefined;
  if (!r.ok) throw await failure(r, "Could not load the company sign-in.");
  return await r.json() as CompanySetup;
}
export async function saveCompanySetup(server: SyncConfig, c: Omit<CompanySettings, "hasSecret">, clientSecret: string, current: string, secondFactor?: string): Promise<CompanySetup> {
  const r = await call(server.url, "/company/v1/config", { token: server.token, body: { ...c, ...(clientSecret ? { clientSecret } : {}), current, secondFactor } });
  if (!r.ok) throw await failure(r, "Could not save the company sign-in.");
  return await r.json() as CompanySetup;
}
export async function removeCompanySetup(server: SyncConfig, current: string, secondFactor?: string): Promise<void> {
  const r = await call(server.url, "/company/v1/config/remove", { token: server.token, body: { current, secondFactor } });
  if (!r.ok) throw await failure(r, "Could not remove the company sign-in.");
}
