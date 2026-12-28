// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Kennung je Handlung (senden, Termin anlegen, Konto verbinden …). Bricht die Leitung ab, bevor die Antwort da ist,
// wiederholt der Browser den POST von selbst, oder der Mensch drückt noch einmal: der Server erkennt die Kennung wieder
// und gibt das erste Ergebnis, statt die Handlung ein zweites Mal auszuführen (apps/server/src/once.ts).
//
// Sie steht in der Adresse, nicht im Körper: ältere Server überlesen sie dort, ihre strengen Schemas lehnten ein
// unbekanntes Feld ab.

export const newOperation = (): string => crypto.randomUUID();
export const withOperation = (path: string, op: string = newOperation()): string => `${path}${path.includes("?") ? "&" : "?"}op=${op}`;

/** Kam keine Antwort? Dann weiß niemand, ob es geschah. */
export const unanswered = (e: unknown): boolean => (e as { unanswered?: unknown } | null)?.unanswered === true;
export const markUnanswered = <T extends Error>(e: T): T => Object.assign(e, { unanswered: true as const });
/** 5xx ohne Grund dieses Servers: die Seite eines Proxys davor. Die Anfrage kann trotzdem angekommen sein. */
export const noReply = (status: number, data: { error?: unknown }): boolean => status >= 500 && !data.error;

/** Dieselbe Handlung behält ihre Kennung, bis der Server geantwortet hat; danach ist ein neuer Klick eine neue. */
export class OpenOperations {
  private readonly open = new Map<string, string>();
  async run<T>(what: unknown, call: (op: string) => Promise<T>): Promise<T> {
    const key = JSON.stringify(what), op = this.open.get(key) ?? newOperation();
    this.open.set(key, op);
    try {
      const result = await call(op);
      this.open.delete(key);
      return result;
    } catch (e) {
      if (!unanswered(e)) this.open.delete(key);
      throw e;
    }
  }
}
