// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Welche Aufträge gerade eine Antwort bekommen. Ändert sich währenddessen das Ergebnis, entsteht die Karte neu und
// wüsste nichts mehr von der laufenden Antwort: Der zweite Klick eines Doppelklicks nähme dann ein Ergebnis ab, das
// niemand gelesen hat. Darum merkt sich das der Auftrag, nicht die Karte.
import { useSyncExternalStore } from "react";

/** So lange nach einer Antwort gilt für denselben Auftrag keine weitere: Der Worker weist oft schneller ab, als ein Doppelklick dauert. */
export const ANSWER_PAUSE_MS = 500;
/** Bleibt eine Antwort ganz aus, ist der Auftrag danach trotzdem wieder frei. Ob ein Ergebnis noch gilt, prüft der Worker am `resultKey`; hier geht es nur um ungeduldige Klicks. */
export const ANSWER_LIMIT_MS = 30_000;

/** Je Auftrag die laufende Antwort: Eine verspätete gibt nur ihre eigene Sperre frei, nicht die der nächsten. */
let answering: ReadonlyMap<string, symbol> = new Map();
const listeners = new Set<() => void>();
const change = (next: ReadonlyMap<string, symbol>) => { answering = next; for (const tell of [...listeners]) tell(); };
const subscribe = (tell: () => void) => { listeners.add(tell); return () => void listeners.delete(tell); };

export const isAnswering = (taskID: string): boolean => answering.has(taskID);

/** Führt `send` aus, wenn für den Auftrag keine andere Antwort unterwegs oder eben erst angekommen ist. Sonst geschieht nichts. */
export async function answerOnce(taskID: string, send: () => unknown): Promise<unknown> {
  if (isAnswering(taskID)) return undefined;
  const mine = Symbol(taskID);
  const release = () => { if (answering.get(taskID) === mine) change(new Map([...answering].filter(([id]) => id !== taskID))); };
  change(new Map([...answering, [taskID, mine]]));
  const limit = setTimeout(release, ANSWER_LIMIT_MS);
  try { return await send(); }
  finally { clearTimeout(limit); setTimeout(release, ANSWER_PAUSE_MS); }
}

export const useAnswering = (taskID: string): boolean => {
  const read = () => isAnswering(taskID);
  return useSyncExternalStore(subscribe, read, read);
};
