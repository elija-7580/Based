// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Der Worker meldet den Fehler, wie er kam („HTTP 401 on sync/v2/pull: {"error":…}“). Den Satz dazu schreibt
// shell/syncText.ts; hier steht nur die Frage, ob das Gerät sich neu anmelden muss („Sign in again…“).

/** Der Server kennt das Token dieses Geräts nicht mehr: abgemeldet, widerrufen oder Haupt-Token von außen abgeschaltet. */
export function accessDenied(detail: string | undefined): boolean {
  return !!detail && /\bHTTP 401\b/.test(detail);
}
