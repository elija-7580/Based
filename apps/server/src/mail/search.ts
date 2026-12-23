// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: Suchzeile zerlegen. Begriffe gelten zusammen (UND); `OR` zwischen zwei Begriffen lässt einen von beiden
// genügen, ein `-` davor schließt aus: `from:lisa OR from:tom -newsletter "Projekt Wien"`.

export interface SearchTerm { text: string; not: boolean }
/** Alle Gruppen müssen passen, in jeder genügt ein Begriff. */
export type SearchQuery = SearchTerm[][];

const MAX_TERMS = 12;
/** So viele getrennte Suchen gehen höchstens an den Mailserver, wenn `OR` vorkommt. */
const MAX_REMOTE = 6;

export function parseSearch(q: string | undefined): SearchQuery {
  const groups: SearchQuery = [];
  let either = false, count = 0;
  for (const raw of q?.match(/(?:[^"\s]*"[^"]*"|[^\s"]+)/g) ?? []) {
    if (raw === "OR") { either = groups.length > 0; continue; }
    const not = raw.length > 1 && raw.startsWith("-");
    const text = (not ? raw.slice(1) : raw).replaceAll('"', "").toLowerCase();
    if (!text) continue;
    if (++count > MAX_TERMS) break;
    if (either) groups.at(-1)!.push({ text, not });
    else groups.push([{ text, not }]);
    either = false;
  }
  return groups;
}

/**
 * Die Suchen für den Mailserver: je Auswahl aus den `OR`-Gruppen eine Liste von Begriffen, die zusammen gelten.
 * Ausgeschlossenes bleibt dem Zwischenspeicher überlassen, der die Treffer danach filtert.
 */
export function remoteSearches(query: SearchQuery): string[][] {
  let searches: string[][] = [[]];
  for (const group of query) {
    if (group.some((t) => t.not)) continue;
    searches = searches.flatMap((s) => group.map((t) => [...s, t.text]));
  }
  return searches.filter((s) => s.length > 0).slice(0, MAX_REMOTE);
}
