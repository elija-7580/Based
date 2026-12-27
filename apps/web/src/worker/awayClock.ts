// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

const TICK_MS = 1000;
/** So viel Verspätung eines Zeitgebers ist normal (gedrosselt im Hintergrund, kurze Arbeit). Darüber zählt die ganze Lücke. */
const SLACK_MS = 1000;

/**
 * Zählt die Zeit, in der dieser Tab gar nicht lief: Ruhezustand des Rechners, eingefrorener oder stark gedrosselter Tab,
 * oder der Hauptthread hing. Eine Anfrage, die währenddessen offen war, war deshalb nicht langsam (im Diagnose-Log
 * standen sonst Store-Anfragen von einer halben Stunde). Der Takt läuft nur, solange `busy` etwas zu tun meldet.
 */
export class AwayClock {
  private away = 0;
  private last = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly now: () => number, private readonly busy: () => boolean) {}

  /** Vor jeder neuen Anfrage; liefert den Stand, von dem aus `since` rechnet. */
  start(): number {
    if (this.timer === undefined) {
      this.last = this.now();
      this.timer = setTimeout(this.tick, TICK_MS);
    }
    return this.total();
  }

  /** Zeit ohne Lauf seit `start`; auch dann richtig, wenn die Antwort vor dem verspäteten Zeitgeber ankommt. */
  since(start: number): number {
    return this.total() - start;
  }

  private total(): number {
    const gap = this.timer === undefined ? 0 : this.now() - this.last;
    return this.away + (gap > TICK_MS + SLACK_MS ? gap : 0);
  }

  private tick = () => {
    this.away = this.total();
    this.last = this.now();
    this.timer = this.busy() ? setTimeout(this.tick, TICK_MS) : undefined;
  };
}
