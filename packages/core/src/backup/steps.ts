// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Lange Arbeit in Portionen: Sicherungen gehen über den ganzen Workspace (150 000 Records: 1–2 s Rechenzeit). Am Stück
// stünde so lange der Server; in Portionen kommen dazwischen Anfragen dran. Plattformneutral, ohne Worker: ein Worker
// bräuchte erst eine Kopie aller Records, und die kostet am Stück selbst eine halbe Sekunde.

export interface StepOptions {
  /** Höchstens so lange am Stück rechnen (ms). */
  sliceMs?: number;
  /** Andere Arbeit vorlassen; Standard: `setImmediate`, sonst `setTimeout(0)`. */
  pause?: () => Promise<void>;
}

const host = globalThis as { setImmediate?: (f: () => void) => unknown; setTimeout: (f: () => void, ms: number) => unknown };
const nextTurn = () => new Promise<void>((resolve) => { if (host.setImmediate) host.setImmediate(resolve); else host.setTimeout(resolve, 0); });

/** Lange Arbeit, die nach jedem kleinen Stück (Ziel: unter 2 ms) anhält und am Ende ihr Ergebnis zurückgibt. */
export type Work<T> = Generator<void, T, void>;

/** Zeitscheiben für eine Arbeit: in der Schleife `if (steps.due) await steps.pause();`. */
export class Steps {
  private readonly slice: number;
  private readonly wait: () => Promise<void>;
  private until: number;

  constructor(opts: StepOptions = {}) {
    this.slice = opts.sliceMs ?? 8;
    this.wait = opts.pause ?? nextTurn;
    this.until = Date.now() + this.slice;
  }

  get due(): boolean { return Date.now() >= this.until; }

  async pause(): Promise<void> {
    await this.wait();
    this.until = Date.now() + this.slice;
  }

  /** Einen Generator zu Ende laufen lassen; jedes `yield` ist eine Stelle, an der unterbrochen werden darf. */
  async run<T>(work: Work<T>): Promise<T> {
    for (;;) {
      const r = work.next();
      if (r.done) return r.value;
      if (this.due) await this.pause();
    }
  }
}

/** Denselben Generator am Stück ausführen. */
export function runAtOnce<T>(work: Work<T>): T {
  for (;;) {
    const r = work.next();
    if (r.done) return r.value;
  }
}

/** Stabil sortieren wie `Array.sort`, mit Unterbrechungen: kurze Läufe sortieren, dann paarweise mischen. */
export function* sortSteps<T>(list: readonly T[], compare: (a: T, b: T) => number): Work<T[]> {
  let runs: T[][] = [];
  for (let i = 0; i < list.length; i += 2_048) { runs.push(list.slice(i, i + 2_048).sort(compare)); yield; }
  while (runs.length > 1) {
    const next: T[][] = [];
    for (let r = 0; r < runs.length; r += 2) {
      const a = runs[r]!, b = runs[r + 1];
      if (!b) { next.push(a); continue; }
      // Schon in Reihenfolge (Records aus der Datei sind meist nach ID geladen): nur aneinanderhängen.
      if (compare(a[a.length - 1]!, b[0]!) <= 0) { next.push(a.concat(b)); yield; continue; }
      const out: T[] = [];
      let i = 0, j = 0;
      while (i < a.length && j < b.length) {
        out.push(compare(a[i]!, b[j]!) <= 0 ? a[i++]! : b[j++]!);
        if ((out.length & 1_023) === 0) yield;
      }
      while (i < a.length) out.push(a[i++]!);
      while (j < b.length) out.push(b[j++]!);
      next.push(out);
      yield;
    }
    runs = next;
  }
  return runs[0] ?? [];
}
