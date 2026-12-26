// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// „Sign in with OpenRouter“ statt API-Key: OpenRouters PKCE-Anmeldung ohne Rückkehradresse. Die Seite zeigt nach
// der Zustimmung einen Code, den nur dieses Gerät (mit seinem Verifier) gegen einen eigenen Schlüssel tauscht.
// https://openrouter.ai/docs/guides/overview/auth/oauth
import { OPENROUTER_AUTH_URL } from "../shell/support.js";
import type { CodeFlow } from "./CodeSignIn.js";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
type Fetch = (input: string, init: RequestInit) => Promise<Response>;

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function openRouterChallenge(): Promise<{ verifier: string; url: string }> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const url = new URL(OPENROUTER_AUTH_URL);
  url.searchParams.set("code_challenge", base64url(digest));
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("key_label", "Based");
  return { verifier, url: url.href };
}

/** Tauscht den Code gegen den Schlüssel. Keine Antwort des Anbieters landet in einer Meldung. */
export async function openRouterKey(code: string, verifier: string, signal: AbortSignal, request: Fetch = fetch): Promise<string> {
  let response: Response;
  try {
    response = await request(OPENROUTER_BASE_URL + "/auth/keys", {
      method: "POST", credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer", signal,
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
    });
  } catch { throw new Error("Could not reach OpenRouter. Check your connection and try again."); }
  const key = response.ok ? ((await response.json().catch(() => undefined)) as { key?: unknown } | undefined)?.key : undefined;
  if (typeof key !== "string" || !/^[\x21-\x7e]{16,512}$/.test(key))
    throw new Error("OpenRouter did not accept that code. Start again to get a new one.");
  return key;
}

export function openRouterFlow(onKey: (key: string) => void, request?: () => Promise<Fetch | undefined>): CodeFlow {
  let verifier = "";
  return {
    async start() {
      const challenge = await openRouterChallenge();
      verifier = challenge.verifier;
      return challenge.url;
    },
    async submit(code, signal) {
      const mine = verifier;
      const send = (await request?.()) ?? fetch;
      signal.throwIfAborted();
      const key = await openRouterKey(code, mine, signal, send);
      // Abgebrochen heißt abgebrochen, auch wenn die Antwort noch ankam (der Fetch der Mac-App bricht nicht immer ab).
      signal.throwIfAborted();
      if (verifier === mine) verifier = "";
      onKey(key);
    },
  };
}
