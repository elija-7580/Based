// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Pull mit vielen Runden änderte je Runde die ganze Gliederung (170 KB) und, wenn Läufe dabei waren, den ganzen
// Agenten-Stand (400 KB). Das erste Mal geht sofort raus, danach höchstens einmal je `PULL_VIEW_MS`; der letzte Stand
// kommt immer. Eigene Änderungen (`urgent`) warten nie, das Speichern hängt nicht daran.

/** So oft erscheinen Seiten eines laufenden Pulls in der Seitenleiste. */
export const PULL_VIEW_MS = 250;

export class PullLane {
  /** Der nächste Stand darf nicht warten. */
  urgent = false;
  private last = -Infinity;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(private readonly flush: () => void, private readonly now: () => number = () => performance.now()) {}

  /** Darf der Stand jetzt raus? Sonst ruft die Spur `flush`, sobald er es darf. */
  open(): boolean {
    const wait = this.urgent ? 0 : this.last + PULL_VIEW_MS - this.now();
    if (wait > 0) {
      if (!this.stopped) this.timer ??= setTimeout(() => { this.timer = undefined; this.urgent = true; this.flush(); }, wait);
      return false;
    }
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.urgent = false;
    this.last = this.now();
    return true;
  }

  stop() {
    this.stopped = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
