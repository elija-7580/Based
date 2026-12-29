// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vorschauen, die einmal nicht kamen: nach einer Wartezeit noch einmal, erst nach zwei Sekunden, dann immer seltener bis
// zu einer Minute. Nach Aufrufen zu zählen half nicht: Ein ruhendes Board fragt nie wieder (Astra, E13-014).
export const retryDelay = (tries: number) => Math.min(60_000, 2000 * 2 ** tries);

export class Retry {
  private readonly tries = new Map<string, number>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  /** `again` läuft nach der Wartezeit; ob dann noch jemand fragt, zeigt sich beim Zeichnen. */
  later(key: string, again: () => void) {
    const n = this.tries.get(key) ?? 0;
    this.tries.set(key, n + 1);
    clearTimeout(this.timers.get(key));
    this.timers.set(key, setTimeout(() => { this.timers.delete(key); again(); }, retryDelay(n)));
  }
  /** Schon einmal gescheitert und noch nicht da. */
  failed(key: string): boolean { return this.tries.has(key); }
  done(key: string) { this.tries.delete(key); clearTimeout(this.timers.get(key)); this.timers.delete(key); }
  stop() { for (const t of this.timers.values()) clearTimeout(t); this.timers.clear(); }
}
