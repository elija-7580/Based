// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rückkehr der Anmeldung per Browser im kleinen Fenster (oauth.ts): klein gehalten, weil main.tsx es vor allem
// anderen lädt. Nur ein state, den dieser Browser selbst begonnen hat, wird weitergegeben.

export const OAUTH_CHANNEL = "based-oauth";
const PENDING = "based.oauth.pending";
const CHANNEL = OAUTH_CHANNEL;

export interface OAuthReturn { state: string; code?: string; error?: string }

/**
 * Im Fenster der Rückkehr (Browser): Code an den Tab geben, der die Anmeldung begonnen hat, und schließen.
 * Liefert true, wenn diese Seite nur die Rückkehr war (dann startet die App hier nicht).
 */
export function handleOAuthReturn(loc: Location = location): boolean {
  const q = new URLSearchParams(loc.search);
  const state = q.get("state");
  if (!state || (!q.get("code") && !q.get("error"))) return false;
  let pending: string[] = [];
  try { pending = JSON.parse(localStorage.getItem(PENDING) ?? "[]") as string[]; } catch { /* leer */ }
  if (!pending.includes(state)) return false;
  const msg: OAuthReturn = { state, ...(q.get("code") ? { code: q.get("code")! } : {}), ...(q.get("error") ? { error: q.get("error_description") ?? q.get("error")! } : {}) };
  new BroadcastChannel(CHANNEL).postMessage(msg);
  document.title = "Signed in · Based";
  document.body.textContent = msg.error ? "Sign-in cancelled. You can close this window." : "Signed in. You can close this window and go back to Based.";
  setTimeout(() => window.close(), 300);
  return true;
}

export function rememberPending(state: string, on: boolean) {
  let list: string[] = [];
  try { list = JSON.parse(localStorage.getItem(PENDING) ?? "[]") as string[]; } catch { /* leer */ }
  list = on ? [...list.filter((s) => s !== state), state].slice(-5) : list.filter((s) => s !== state);
  localStorage.setItem(PENDING, JSON.stringify(list));
}

