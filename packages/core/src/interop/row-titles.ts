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

/** Kein Titel, oder das Wort, das dann dort steht: daran ist nichts wiederzuerkennen. */
export const isNameless = (title: string): boolean => ["", "untitled", "ohne titel"].includes(exactTitle(title).toLowerCase());

/** Notion kürzt den Titel auf der Seite auf 1000 Zeichen; ohne Zusätze sind es weniger. */
const COMPARED_LENGTH = 700;
/** Mehr wird von einem Titel nicht gelesen. */
const READ_LENGTH = 5000;

/**
 * Zum Suchen: Titel, die Notion in Seite und CSV verschieden schreibt, haben hier denselben Schlüssel, andere aber auch.
 * Ob es derselbe ist, sagt `sameHeading`.
 */
export const plainTitle = (title: string): string => heading(title.slice(0, READ_LENGTH), "", true).replace(/\s+/gu, "").slice(0, COMPARED_LENGTH);

/** Nur der Name eines Links, einer Erwähnung oder Beziehung, ohne ihr Ziel im Export oder in Notion. */
const plainLinks = (text: string): string => text
  .replace(/\[([^[\]]*)\]\((?:[^\s()]|\([^\s()]*\))*\)/g, "$1")
  .replace(/(^|\s)\(\S*?%20[0-9a-f]{32}\.(?:md|html)\)/gi, "")
  .replace(/ ?\(https:\/\/(?:www|app)\.notion\.(?:so|com)\/[^\s()]*\)/gi, "");

/** Der Titel, wie ihn eine Überschrift zeigt: Links und Erwähnungen mit ihrem Namen, Adressen ohne „http://“, in einer Zeile. */
function heading(title: string, lineBreak: string, mention: boolean): string {
  const t = plainLinks(title).replace(/https?:\/\/|mailto:/gi, "");
  return exactTitle((mention ? t.replace(/(^|[^\p{L}\p{N}])@(?=\S)/gu, "$1") : t).replace(/[ \t]*\r?\n[ \t]*/g, lineBreak));
}

/**
 * Derselbe Titel, nur so verschieden, wie Notion ihn in Seite und CSV schreibt: ohne Zeilenumbruch, Link ohne sein Ziel, auf
 * der Seite gekürzt. `mention`: im Titel steht eine Erwähnung, dann fehlt in einer der Dateien das „@“.
 */
export function sameHeading(a: string, b: string, mention = false): boolean {
  return ["", " "].some((lineBreak) => {
    const x = heading(a, lineBreak, mention), y = heading(b, lineBreak, mention), [short, long] = x.length < y.length ? [x, y] : [y, x];
    return x === y || (short.length >= COMPARED_LENGTH && long.startsWith(short.replace(/(?:…|\.\.\.)$/, "")));
  });
}

/** Steht im Titel der CSV eine Erwähnung („Titel (Pfad%20<id>.md)“)? */
export const hasMention = (raw: string): boolean => /%20[0-9a-f]{32}\.(?:md|html)\)|notion\.(?:so|com)\//i.test(raw);

/** So viele Zeilen gleichen Titels werden höchstens mit einer Zeilenseite verglichen. */
export const MAX_NAMESAKES = 200;

export function groupBy<T>(list: Iterable<T>, key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of list) { const k = key(x), had = out.get(k); if (had) had.push(x); else out.set(k, [x]); }
  return out;
}
