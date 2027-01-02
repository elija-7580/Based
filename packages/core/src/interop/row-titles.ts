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

/**
 * Titel ohne das, was Notion nachweislich nur in einer der beiden Dateien schreibt: Zeilenumbrüche fehlen auf der Seite,
 * Links und Erwähnungen stehen in der CSV mit ihrem Ziel, auf der Seite die Erwähnung mit „@“. Nur als zweite Wahl, siehe `uniquePairs`.
 */
export function plainTitle(title: string): string {
  return exactTitle(title
    .replace(/\[([^\]]*)\]\((?:[^\s()]|\([^\s()]*\))*\)/g, "$1")
    .replace(/ ?\((?:[^\s()]|\([^\s()]*\))*%20[0-9a-f]{32}\.(?:md|html)\)/gi, "")
    .replace(/(^|\s)@(?=\S)/gu, "$1"))
    .replace(/\s+/gu, "");
}

export function groupBy<T>(list: Iterable<T>, key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of list) { const k = key(x), had = out.get(k); if (had) had.push(x); else out.set(k, [x]); }
  return out;
}

/**
 * Paare über `plainTitle`: nur aus dem, was über den genauen Titel offen blieb (`openA`, `openB`), und nur, wenn der
 * Schlüssel auf beiden Seiten insgesamt einmal vorkommt.
 */
export function uniquePairs<A, B>(a: readonly A[], b: readonly B[], openA: ReadonlySet<A>, openB: ReadonlySet<B>, titleA: (x: A) => string, titleB: (x: B) => string): [A, B][] {
  if (openA.size === 0 || openB.size === 0) return [];
  const inA = groupBy(a, (x) => plainTitle(titleA(x))), inB = groupBy(b, (x) => plainTitle(titleB(x)));
  return [...inA].flatMap(([key, [x, moreA]]): [A, B][] => {
    const [y, moreB] = inB.get(key) ?? [];
    return key !== "" && x !== undefined && y !== undefined && moreA === undefined && moreB === undefined && openA.has(x) && openB.has(y) ? [[x, y]] : [];
  });
}
