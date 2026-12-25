// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Was die HTML-Seite hinterlegt (scripts/early-store.ts); `null`: vergeben oder beendet, es startet keiner mehr. */
interface EarlyStore {
  worker: Worker;
  messages: unknown[];
  failed: boolean;
}

/**
 * Den Store-Worker übernehmen, den die HTML-Seite schon gestartet hat – einmal, und nur, wenn sein Skript lud. Sonst
 * `undefined`: dann startet der Aufrufer selbst einen. Was der Worker bis hierher gemeldet hat, kommt gleich nach dem
 * Aufruf als gewöhnliche Nachricht an.
 */
export function takeEarlyWorker(): Worker | undefined {
  const at = globalThis as { __basedEarlyStore?: EarlyStore | null };
  const early = at.__basedEarlyStore;
  at.__basedEarlyStore = null;
  if (!early) return undefined;
  const { worker, messages } = early;
  worker.onmessage = null;
  worker.onerror = null;
  if (early.failed) {
    worker.terminate();
    return undefined;
  }
  if (messages.length) queueMicrotask(() => { for (const data of messages) worker.dispatchEvent(new MessageEvent("message", { data })); });
  return worker;
}
