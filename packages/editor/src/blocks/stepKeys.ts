// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/**
 * Schlüssel der Knopf-Schritte nach einer Änderung. Im Datenformat haben Schritte keine Kennung, nur ihren Platz; hier
 * zählt, was gleich geblieben ist. Zwischen Gleichgebliebenem gilt bei gleicher Anzahl der Platz (ein Schritt wurde
 * geändert), sonst ist nicht zu sagen, welcher Schritt es war: Er bekommt einen neuen Schlüssel.
 */
export function followSteps(before: readonly string[], keys: readonly number[], after: readonly string[], next: number): { keys: number[]; next: number } {
  const out: number[] = Array(after.length);
  const match = (a: number, aEnd: number, b: number, bEnd: number): void => {
    while (a < aEnd && b < bEnd && before[a] === after[b]) out[b++] = keys[a++]!;
    while (a < aEnd && b < bEnd && before[aEnd - 1] === after[bEnd - 1]) out[--bEnd] = keys[--aEnd]!;
    for (let i = b; i < bEnd; i++) {
      const at = before.indexOf(after[i]!, a);
      if (at < 0 || at >= aEnd) continue;
      match(a, at, b, i);
      match(at, aEnd, i, bEnd);
      return;
    }
    const same = aEnd - a === bEnd - b;
    for (let i = b; i < bEnd; i++) out[i] = same ? keys[a + i - b]! : next++;
  };
  match(0, before.length, 0, after.length);
  return { keys: out, next };
}
