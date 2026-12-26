// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rückkehr der Anmeldung per Browser (MCP-Verbindungen, apps/web/src/connections/oauth.ts). Die Mac-App öffnet die
// Anmeldung im Standardbrowser; der Anbieter schickt ihn danach an http://127.0.0.1:<Port>/oauth/callback zurück.
// Diese Seite ist öffentlich (der Browser hat kein Token), merkt sich Code und state höchstens zehn Minuten im
// Speicher und gibt sie nur dem Besitzer heraus (GET /local/oauth/result?state=…), genau einmal. Nichts davon wird
// gespeichert oder protokolliert.
import { json, type Router } from "./router.js";

export const OAUTH_RESULT_TTL_MS = 10 * 60_000;
const MAX_PENDING = 50;

interface Pending { code?: string; error?: string; at: number }

const page = (title: string, text: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>body{font:15px/1.5 -apple-system,system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;color:#222;background:#f6f5f2}@media(prefers-color-scheme:dark){body{color:#eee;background:#1c1c1c}}main{max-width:28rem;padding:2rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .5rem}</style>
</head><body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function registerOAuthRoutes(router: Router, now: () => number = Date.now) {
  const pending = new Map<string, Pending>();
  // Wonach der Besitzer schon gefragt hat: diese Antworten weichen nicht, wenn Fremde die Seite oft aufrufen.
  const asked = new Map<string, number>();
  const sweep = () => {
    for (const [k, v] of pending) if (now() - v.at > OAUTH_RESULT_TTL_MS) pending.delete(k);
    for (const [k, at] of asked) if (now() - at > OAUTH_RESULT_TTL_MS || asked.size > MAX_PENDING) asked.delete(k);
    for (const k of pending.keys()) if (pending.size > MAX_PENDING && !asked.has(k)) pending.delete(k);
  };

  router.add("GET", "/oauth/callback", async ({ url }) => {
    sweep();
    const state = url.searchParams.get("state") ?? "";
    const code = url.searchParams.get("code") ?? undefined;
    const err = url.searchParams.get("error_description") ?? url.searchParams.get("error") ?? undefined;
    if (!state || state.length > 200 || (!code && !err)) return { status: 400, html: page("Sign-in incomplete", "This page only finishes a sign-in that Based started. Go back to Based and try again.") };
    pending.set(state, { ...(code ? { code: code.slice(0, 4096) } : {}), ...(err ? { error: err.slice(0, 300) } : {}), at: now() });
    return err
      ? { status: 200, html: page("Sign-in cancelled", `${escape(err.slice(0, 300))}. You can close this window and try again in Based.`) }
      : { status: 200, html: page("Signed in", "You can close this window and go back to Based.") };
  }, { access: "public" });

  router.add("GET", "/local/oauth/result", async ({ url }) => {
    sweep();
    const state = url.searchParams.get("state") ?? "";
    const got = pending.get(state);
    if (!got) {
      if (state && state.length <= 200) { asked.delete(state); asked.set(state, now()); }
      return json({ pending: true });
    }
    pending.delete(state);
    asked.delete(state);
    return got.code ? json({ code: got.code }) : json({ error: got.error ?? "cancelled" });
  });
  return { size: () => pending.size };
}


