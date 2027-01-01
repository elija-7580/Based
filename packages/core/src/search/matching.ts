// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Quick Find uses these helpers before a workspace search index is needed.
// Keep this module independent of the store, queries and indexing code.
// eslint-disable-next-line no-control-regex -- reines ASCII hat keine Akzente
const ASCII = /^[\x00-\x7f]*$/;

/** Groß/klein und Akzente falten (Swift `folding([.caseInsensitive, .diacriticInsensitive])`). */
export function fold(s: string): string {
  if (ASCII.test(s)) return s.toLowerCase();
  return s.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC").toLowerCase().replaceAll("ß", "ss");
}

export const WORD_CHAR = /[\p{L}\p{N}]/u;

/** Die Anfangsbuchstaben der Wörter eines gefalteten Titels („based komplett fertigstellen“ → „bkf“). */
export function titleInitials(title: string): string {
  let out = "", inside = false;
  for (const c of title) {
    const word = c < "\x80" ? (c >= "a" && c <= "z") || (c >= "0" && c <= "9") : WORD_CHAR.test(c);
    if (word && !inside) out += c;
    inside = word;
  }
  return out;
}

/**
 * Abstand zweier Wörter in Tippfehlern (fehlend, zusätzlich, falsch, zwei vertauscht), höchstens `max`; sonst
 * `max + 1`. Für die Suche mit Tippfehlern im ganzen Text.
 */
const ROWS = [new Int16Array(64), new Int16Array(64), new Int16Array(64)];
export function typoDistance(a: string, b: string, max: number): number {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > max || lb >= 63) return max + 1;
  // Drei wiederverwendete Zeilen statt neuer Arrays je Vergleich (das Wörterbuch hat schnell 100 000 Wörter).
  let prev2 = ROWS[0]!, prev = ROWS[1]!, cur = ROWS[2]!;
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let best = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cb = b.charCodeAt(j - 1);
      let d = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (ca === cb ? 0 : 1));
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) d = Math.min(d, prev2[j - 2]! + 1);
      cur[j] = d;
      if (d < best) best = d;
    }
    if (best > max) return max + 1;
    const t = prev2;
    prev2 = prev;
    prev = cur;
    cur = t;
  }
  return Math.min(prev[lb]!, max + 1);
}

/** Wie viele Tippfehler ein Begriff haben darf: kurze genau, ab 4 Zeichen einer, ab 8 zwei. Ziffern immer genau. */
export const typoBudget = (term: string): number => (/\p{N}/u.test(term) || term.length < 3 ? 0 : term.length < 8 ? 1 : 2);
