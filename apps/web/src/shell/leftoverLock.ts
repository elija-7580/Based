// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** So lange darf die Sperre einer gerade beendeten Seite nachhängen. */
export const LEFTOVER_MS = 5_000;

/**
 * Führt `body` unter der Sperre `name` aus, sobald sie frei ist, spätestens nach `wait`; sonst `undefined`.
 *
 * Nach dem Neuladen oder einem Absturz gibt der Browser die Sperren der alten Seite erst kurz nach dem Start der neuen
 * frei. Wer nur einmal nachsieht (`ifAvailable`), hält die Aufnahme der alten Seite für eine laufende in einem anderen
 * Fenster und bietet sie erst beim übernächsten Start an (24.12.2026, in der CI dreimal). Hält ein anderes Fenster die
 * Sperre wirklich, bleibt es nach der Wartezeit dabei.
 */
export async function whenReleased<T>(locks: Pick<LockManager, "request">, name: string, body: () => Promise<T>, wait = LEFTOVER_MS): Promise<T | undefined> {
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), wait);
  let got = false;
  try {
    return await locks.request(name, { signal: giveUp.signal }, () => { got = true; clearTimeout(timer); return body(); }) as T;
  } catch (e) {
    if (got || !giveUp.signal.aborted) throw e;
    return undefined;
  } finally { clearTimeout(timer); }
}
