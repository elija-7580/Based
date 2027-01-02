// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Xorshift, damit ein Fall sich über seine Nummer wiederholen lässt. */
export class Dice {
  private state: number;
  constructor(seed: number) { this.state = (seed * 2654435761) >>> 0; for (let i = 0; i < 9; i++) this.next(); }
  next(): number { let a = this.state; a ^= a << 13; a >>>= 0; a ^= a >>> 17; a ^= a << 5; a >>>= 0; this.state = a; return a / 4294967296; }
  below(n: number): number { return Math.floor(this.next() * n); }
  of<T>(list: readonly T[]): T { return list[this.below(list.length)]!; }
  chance(p: number): boolean { return this.next() < p; }
}
