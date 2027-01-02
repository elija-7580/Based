// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Teile, die niemand öffnet (Erinnerungen), kann auch niemand neu laden. Sie versuchen es selbst wieder: mit wachsendem
// Abstand, und früher, sobald das Netz zurück ist oder jemand ins Fenster zurückkehrt. Aufgegeben wird nie.

export const FIRST_RETRY_MS = 5_000;
/** Größter Abstand: danach rund vier Versuche je Stunde. */
export const MAX_RETRY_MS = 15 * 60_000;
/** Netz und Fenster lösen höchstens so oft einen Versuch aus, auch wenn sie ständig wechseln. */
export const NUDGE_GAP_MS = 30_000;

export interface BackgroundRetry {
  /** Ein Versuch ist gescheitert: den nächsten ansetzen. Mehrere Stellen desselben Teils zählen als eine. */
  failed(): void;
  subscribe(run: () => void): () => void;
}

export function backgroundRetry(): BackgroundRetry {
  const runs = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = FIRST_RETRY_MS, last: number | undefined;
  const fire = () => {
    timer = undefined;
    for (const run of [...runs]) run();
  };
  const arm = (ms: number) => { clearTimeout(timer); timer = setTimeout(fire, ms); };
  const nudge = () => {
    if (timer === undefined || last === undefined || document.visibilityState === "hidden") return;
    // Nur vorziehen, nie hinausschieben.
    if (wait > NUDGE_GAP_MS) arm(Math.max(0, last + NUDGE_GAP_MS - Date.now()));
  };
  const listen = (on: boolean) => {
    const change = on ? "addEventListener" : "removeEventListener";
    window[change]("online", nudge);
    window[change]("focus", nudge);
    document[change]("visibilitychange", nudge);
  };
  return {
    failed() {
      if (timer !== undefined || runs.size === 0) return;
      if (last !== undefined) wait = Math.min(wait * 2, MAX_RETRY_MS);
      last = Date.now();
      arm(wait);
    },
    subscribe(run) {
      if (runs.size === 0) listen(true);
      runs.add(run);
      return () => {
        if (!runs.delete(run) || runs.size > 0) return;
        listen(false);
        clearTimeout(timer);
        timer = undefined;
      };
    },
  };
}
