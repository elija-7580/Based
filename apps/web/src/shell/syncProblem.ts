// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Was neben „Sync error“ steht. Der Worker meldet den Fehler, wie er kam („HTTP 401 on sync/v2/pull: {"error":…}“).
// Für die Fälle, bei denen der Nutzer selbst etwas tun kann, steht hier ein Satz statt der Rohmeldung; alles andere
// bleibt, wie es ist (die Diagnose braucht den Wortlaut).

/** Der Server kennt das Token dieses Geräts nicht mehr: abgemeldet, widerrufen oder Haupt-Token von außen abgeschaltet. */
export function accessDenied(detail: string | undefined): boolean {
  return !!detail && /\bHTTP 401\b/.test(detail);
}

/** Satz für die Statuszeile; `undefined`, wenn es nichts zu sagen gibt. */
export function syncProblem(detail: string | undefined): string | undefined {
  if (!detail) return undefined;
  if (accessDenied(detail)) return "This device no longer has access to the server";
  if (/\bHTTP 403\b/.test(detail)) return "The server does not allow this device to sync";
  if (/\bHTTP 429\b/.test(detail)) return "Too many attempts. The server accepts this device again in a few minutes";
  return detail;
}

/** Stand der Verbindung: Der Server lässt dieses Gerät nicht mehr herein, und nur der Nutzer kann das ändern. */
export function deviceDenied(status: { state: string; detail?: string | undefined }): boolean {
  return status.state === "error" && accessDenied(status.detail);
}

// „Sign in again…“ von dort, wo der Nutzer gerade ist (shell/SyncDenied.tsx): die Einstellungen öffnen und der Dialog
// gleich mit. Settings → Sync & server holt den Wunsch ab (screens/settings/AccountGroup.tsx).
let signInWanted = false;
export const requestSignInAgain = () => { signInWanted = true; };
export function takeSignInAgain(): boolean {
  const wanted = signInWanted;
  signInWanted = false;
  return wanted;
}
