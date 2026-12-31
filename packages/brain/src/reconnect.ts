// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine laufende Antwort übersteht einen kurzen Ausfall des Servers: Neustart, Update, Funkloch, WLAN-Wechsel. Bis
// 24. 12. 2026 beendete die erste gescheiterte Abfrage den ganzen Turn, obwohl der Agent am Server weiterarbeitete.
import { AbortError } from "./messages.js";

/** Steht als Fehler im Transkript, wenn der Server die laufende Antwort beim Neustart verloren hat. */
export const SERVER_RESTARTED = "Your server restarted while Based was answering. Retry to continue from here.";

/** Der Server war nicht zu erreichen (Netzfehler, oder ein Proxy davor meldet ihn als weg). HTTP-Fehler zählen nicht. */
export function isUnreachable(e: unknown): boolean {
  if (e instanceof TypeError) return true; // so meldet `fetch` in jedem Browser einen Netzfehler
  const status = (e as { status?: unknown } | undefined)?.status;
  return status === 502 || status === 503 || status === 504;
}

export interface WaitOptions {
  signal: AbortSignal;
  /** Einmal `true`, wenn das Warten beginnt, einmal `false`, wenn es vorbei ist. */
  onWaiting?: ((waiting: boolean) => void) | undefined;
  delays?: readonly number[];
  /** Danach gilt der Server als weg. Ein Update mit neuem Image dauert ein, zwei Minuten. */
  giveUpMs?: number;
}

const DELAYS = [500, 1000, 2000, 3000, 5000];

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new AbortError());
    const stop = () => { clearTimeout(timer); reject(new AbortError()); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });
}

// Sitzungs- und Kontoabfragen nehmen kein Signal entgegen. Stop beendet das Warten
// auch dort sofort. Ein späteres Ergebnis darf den Turn nicht fortsetzen.
async function askUntilStopped<T>(ask: () => Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw new AbortError();
  let stop!: () => void;
  try {
    return await new Promise<T>((resolve, reject) => {
      stop = () => reject(new AbortError());
      signal.addEventListener("abort", stop, { once: true });
      ask().then(resolve, reject);
    });
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/** `ask` wiederholen, solange der Server nicht erreichbar ist. Nur für Aufrufe, die man gefahrlos wiederholen kann. */
export async function waitForServer<T>(ask: () => Promise<T>, o: WaitOptions): Promise<T> {
  const delays = o.delays ?? DELAYS;
  const deadline = Date.now() + (o.giveUpMs ?? 3 * 60_000);
  let waiting = false;
  try {
    for (let n = 0; ; n++) {
      try {
        return await askUntilStopped(ask, o.signal);
      } catch (e) {
        const remaining = deadline - Date.now();
        if (o.signal.aborted || !isUnreachable(e) || remaining <= 0) throw e;
        if (!waiting) { waiting = true; o.onWaiting?.(true); }
        await sleep(Math.min(remaining, delays[Math.min(n, delays.length - 1)]!), o.signal);
        // Im Ruhezustand kann der Timer deutlich später aufwachen.
        if (Date.now() >= deadline) throw e;
      }
    }
  } finally {
    if (waiting) o.onWaiting?.(false);
  }
}
