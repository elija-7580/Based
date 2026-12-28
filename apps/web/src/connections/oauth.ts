// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Anmeldung per Browser für Verbindungen (Marktplatz). Mac-App: die Anmeldung öffnet sich im Standardbrowser, der
// Anbieter schickt zurück an den lokalen Based-Server (http://127.0.0.1:<Port>/oauth/callback), die App holt den Code
// dort ab. Browser: ein kleines Fenster, das nach der Rückkehr auf dieselbe Adresse wie die App den Code über einen
// BroadcastChannel an den Tab gibt und sich schließt (handleOAuthReturn, sehr früh in main.tsx).
// Tokens, registrierter Client und Google-Client liegen nur im verschlüsselten Gerätespeicher.
import { beginSignIn, finishSignIn, GOOGLE_AUTH_PARAMS, hasOwnApp, type FetchLike, type StaticClient } from "@based/brain/mcp";
import { catalogEntry, oauthRefFor, type Connection } from "@based/brain";
import { trustedGoogleService } from "./googleWorkspace.js";
import { isTauri } from "../desktop.js";
import { localServer } from "../desktop/localServer.js";
import { secretVault } from "../shell/storage.js";
import { OAUTH_CHANNEL as CHANNEL, rememberPending as remember, type OAuthReturn as Return } from "./oauthReturn.js";

const WAIT_MS = 10 * 60_000;

/** Fetch für die Anmelde-Anfragen: in der Mac-App ohne CORS (Tauri-HTTP), sonst der des Browsers. */
export async function oauthFetch(): Promise<FetchLike | undefined> {
  if (!isTauri()) return undefined;
  const http = await import("@tauri-apps/plugin-http");
  return (input, init) => http.fetch(input instanceof URL ? input.href : input, init);
}

// MARK: Google-Client des Nutzers

const GOOGLE_CLIENT = "google:oauth-client";

export const googleClient = {
  async get(): Promise<StaticClient | undefined> {
    const raw = await secretVault().getSecret(GOOGLE_CLIENT).catch(() => undefined);
    if (!raw) return undefined;
    try {
      const c = JSON.parse(raw) as StaticClient;
      return c.client_id ? c : undefined;
    } catch { return undefined; }
  },
  async set(c: StaticClient | undefined) {
    await secretVault().setSecret(GOOGLE_CLIENT, c ? JSON.stringify({ client_id: c.client_id.trim(), ...(c.client_secret?.trim() ? { client_secret: c.client_secret.trim() } : {}) }) : undefined);
  },
};

/** Prüft, ob das wie eine Google-Client-ID aussieht (…apps.googleusercontent.com). */
export const googleClientProblem = (id: string): string | undefined =>
  !id.trim() ? undefined : /^[\w-]+\.apps\.googleusercontent\.com$/.test(id.trim()) ? undefined : "A Google client ID ends with .apps.googleusercontent.com.";

// MARK: Rückkehr (Browser-Fenster: oauthReturn.ts)

function waitInBrowser(state: string, popup: Window | null, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const ch = new BroadcastChannel(CHANNEL);
    const done = (fn: () => void) => { clearTimeout(timer); clearInterval(closed); ch.close(); remember(state, false); fn(); };
    const timer = setTimeout(() => done(() => reject(new Error("The sign-in took too long. Try again."))), WAIT_MS);
    // Fenster ohne Rückkehr geschlossen: abbrechen (kurz warten, die Nachricht kann gleichzeitig kommen).
    const closed = setInterval(() => { if (popup?.closed) setTimeout(() => done(() => reject(new Error("The sign-in window was closed."))), 800); }, 1000);
    ch.onmessage = (e: MessageEvent<Return>) => {
      if (e.data?.state !== state) return;
      done(() => (e.data.code ? resolve(e.data.code) : reject(new Error(`Sign-in cancelled: ${e.data.error ?? "no reason given"}.`))));
    };
    signal?.addEventListener("abort", () => done(() => reject(new Error("Cancelled."))));
  });
}

export async function waitAtServer(server: { url: string; token: string }, state: string, signal?: AbortSignal): Promise<string> {
  const until = Date.now() + WAIT_MS;
  let broken = 0;
  while (Date.now() < until) {
    if (signal?.aborted) throw new Error("Cancelled.");
    const res = await fetch(`${server.url.replace(/\/+$/, "")}/local/oauth/result?state=${encodeURIComponent(state)}`, { headers: { Authorization: `Bearer ${server.token}` }, ...(signal ? { signal } : {}) })
      .catch((e: unknown) => { throw signal?.aborted ? new Error("Cancelled.") : e; });
    if (res.status === 404) throw new Error("Your local Based server is too old for this sign-in. Update the app and try again.");
    const body = (await res.json().catch(() => ({}))) as { code?: string; error?: string; pending?: boolean };
    if (body.code) return body.code;
    if (body.error) throw new Error(`Sign-in cancelled: ${body.error}.`);
    // Weiter wartet nur, wem der Server sagt, dass die Anmeldung noch offen ist. Ein einzelner Aussetzer zählt nicht (E8-030).
    broken = res.ok ? 0 : broken + 1;
    if (broken >= 3) throw new Error("Your server could not check the sign-in. Try again.");
    await new Promise<void>((r) => {
      const go = () => { clearTimeout(timer); signal?.removeEventListener("abort", go); r(); };
      const timer = setTimeout(go, 1500);
      signal?.addEventListener("abort", go);
    });
  }
  throw new Error("The sign-in took too long. Try again.");
}

// MARK: Anmelden

export interface SignInHooks {
  /** Zum Testen: Anmelde-Adresse öffnen und den Code liefern (E2E ohne echten Anbieter). */
  open?: (url: URL, state: string) => Promise<string>;
  signal?: AbortSignal;
  /** Browser popup reserved during the initiating click, before discovery and encrypted storage. */
  popup?: Window;
}

const testLogin = () => (globalThis as { __based?: { oauthOpen?: SignInHooks["open"] } }).__based?.oauthOpen;

export function reserveSignInWindow(): Window | undefined {
  if (isTauri() || testLogin()) return undefined;
  const popup = window.open("about:blank", "_blank", "popup,width=520,height=720");
  if (!popup) throw new Error("Allow pop-ups for Based, then try again.");
  popup.opener = null;
  return popup;
}

const redirectFor = (server: { url: string } | undefined) =>
  server ? `${server.url.replace(/\/+$/, "")}/oauth/callback` : `${location.origin}${location.pathname}`;

/** Die Weiterleitungsadresse, die `signIn` auf diesem Gerät benutzt (für den Einrichtungs-Prompt). In der Mac-App
 *  ohne laufenden lokalen Server gibt es keine. */
export async function signInRedirect(): Promise<string | undefined> {
  if (!isTauri()) return redirectFor(undefined);
  const server = await localServer().syncConfig().catch(() => undefined);
  return server ? redirectFor(server) : undefined;
}

/** Anmeldung für eine Connection mit `auth: "oauth"` von vorn bis zum gespeicherten Token. */
export async function signIn(c: Connection, hooks: SignInHooks = {}): Promise<void> {
  if (c.data.transport !== "http" || !c.data.url) throw new Error("Only server connections can sign in.");
  if (c.data.oauthClient === "google" && !trustedGoogleService(c)) throw new Error("Choose a Google Workspace service from the catalogue.");
  const open = hooks.open ?? testLogin();
  if (hooks.signal?.aborted) throw new Error("Cancelled.");
  const tauri = isTauri() && !open;
  const server = tauri ? await localServer().syncConfig().catch(() => undefined) : undefined;
  if (tauri && !server) throw new Error("Based's local server is not running. Turn it on in Settings → Sync & server, then try again.");
  const redirectUrl = redirectFor(server);
  const client = c.data.oauthClient === "google" ? await googleClient.get() : undefined;
  if (c.data.oauthClient === "google" && !client) throw new Error("Add your Google client first.");
  // Anbieter ohne Registrierung zur Laufzeit (Slack, Asana …): ohne die eigene App des Nutzers liefe die Anmeldung ins Leere.
  const entry = catalogEntry(c.data.catalogID);
  if (entry?.ownApp && entry.url === c.data.url && !(await hasOwnApp(secretVault(), oauthRefFor(c.id)))) {
    throw new Error(`The client ID of your ${entry.name} app is not on this device. Remove ${c.name} and connect it again.`);
  }
  const fetchFn = await oauthFetch();
  const begun = await beginSignIn(c.data.url, {
    key: oauthRefFor(c.id), name: c.name, vault: secretVault(), redirectUrl, scopes: c.data.scopes, client,
    ...(c.data.oauthClient === "google" ? { authParams: { ...GOOGLE_AUTH_PARAMS } } : {}),
  }, fetchFn);
  if (hooks.signal?.aborted) throw new Error("Cancelled.");
  if ("done" in begun) return;
  let code: string;
  if (open) code = await open(begun.url, begun.state);
  else if (server) {
    // Über denselben Weg wie jeder Link der App (nur https nach außen, lib.rs): wohin ein Anbieter zur Anmeldung
    // schickt, steht erst in seinen Metadaten und lässt sich nicht vorab je Host freigeben.
    if (begun.url.protocol !== "https:") throw new Error("The sign-in page is not encrypted (https).");
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("open_external", { url: begun.url.href });
    code = await waitAtServer(server, begun.state, hooks.signal);
  } else {
    const popup = hooks.popup ?? reserveSignInWindow();
    if (!popup || popup.closed) throw new Error("The sign-in window was closed.");
    remember(begun.state, true);
    try { popup.location.replace(begun.url.href); }
    catch (e) { remember(begun.state, false); popup.close(); throw e; }
    code = await waitInBrowser(begun.state, popup, hooks.signal);
  }
  if (hooks.signal?.aborted) throw new Error("Cancelled.");
  await finishSignIn(c.data.url, begun.provider, code, c.data.scopes, fetchFn);
  if (hooks.signal?.aborted) throw new Error("Cancelled.");
}

/** Abmelden: Tokens und registrierten Client auf diesem Gerät vergessen. */
export async function signOut(id: string): Promise<void> {
  await secretVault().setSecret(oauthRefFor(id), undefined);
}
