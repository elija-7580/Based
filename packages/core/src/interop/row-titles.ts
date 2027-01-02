// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeilentitel vergleichen (GitHub #622). Regel: im Zweifel nie zusammenführen. Satzzeichen, Emojis, Umlaute und
// Groß-/Kleinschreibung unterscheiden Titel („C“ und „C++“); gleich ist nur, was Notion selbst verschieden schreibt.

/** Derselbe Titel in Seite und CSV-Datei; eine Zeile ohne Titel heißt im Export „Untitled“. */
export function exactTitle(title: string): string {
  const t = title.normalize("NFC").trim();
  return t === "Untitled" ? "" : t;
}

/** Notion kürzt den Titel auf der Seite auf 1000 Zeichen; ohne Leerzeichen und Zusätze sind es weniger. */
const COMPARED_LENGTH = 700;
/** Mehr wird von einem Titel nicht gelesen. */
const READ_LENGTH = 5000;

/**
 * Titel ohne das, was Notion nachweislich nur in einer der beiden Dateien schreibt: Zeilenumbrüche fehlen auf der Seite,
 * Links und Erwähnungen stehen in der CSV mit ihrem Ziel, auf der Seite die Erwähnung mit „@“, und vor Adressen ergänzt die
 * CSV „http://“ oder „mailto:“. Nur als zweite Wahl, siehe `identity.ts`.
 */
export const plainTitle = (title: string): string => plainWriting(title.slice(0, READ_LENGTH)).slice(0, COMPARED_LENGTH);

/** Dasselbe für einen beliebigen Wert, ungekürzt. */
export const plainWriting = (text: string): string => exactTitle(plainLinks(text)
  .replace(/https?:\/\/|mailto:/gi, "")
  .replace(/(^|[^\p{L}\p{N}])@(?=\S)/gu, "$1"))
  .replace(/\s+/gu, "");

/** Nur der Name eines Links, einer Erwähnung oder Beziehung, ohne ihr Ziel im Export oder in Notion. */
export const plainLinks = (text: string): string => text
  .replace(/\[([^[\]]*)\]\((?:[^\s()]|\([^\s()]*\))*\)/g, "$1")
  .replace(/(^|\s)\(\S*?%20[0-9a-f]{32}\.(?:md|html)\)/gi, "")
  .replace(/ ?\(https:\/\/(?:www|app)\.notion\.(?:so|com)\/[^\s()]*\)/gi, "");

/** So viele Zeilen gleichen Titels werden höchstens mit einer Zeilenseite verglichen. */
export const MAX_NAMESAKES = 200;

export function groupBy<T>(list: Iterable<T>, key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of list) { const k = key(x), had = out.get(k); if (had) had.push(x); else out.set(k, [x]); }
  return out;
}
