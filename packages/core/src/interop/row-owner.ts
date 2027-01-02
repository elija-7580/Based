// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mehrere Tabellen teilen sich einen Ordner (gleichnamige Datenbanken, mehrere Datenquellen): zu welcher gehört eine
// Zeilenseite (GitHub #622)? Der Export sagt es nicht. Im Zweifel zu keiner: dann bleibt sie eine eigene Seite, und keine
// der Tabellen, zu denen sie gehören könnte, beweist noch, dass ihr eine Zeile fehlt (`reimport-clear.ts`).

/** Was für eine Tabelle spricht. */
export interface RowClaim {
  /** Nennt sie den Titel, ohne dass ein Wert widerspricht? 2: genau so, 1: anders geschrieben, 0: nein. */
  title: 0 | 1 | 2;
  /** So viele Eigenschaften der Seite sind Spalten dieser Tabelle. */
  columns: number;
  /** So viele gefüllte Werte stimmen überein. */
  shared: number;
  /** Nennt die Tabelle jede Zeile und Spalte? */
  complete: boolean;
}

/** `owner`: Platz der Tabelle, wenn nur eine in Frage kommt. `open`: Tabellen, zu denen die Seite auch gehören könnte. */
export function ownerOf(claims: readonly RowClaim[]): { owner?: number; open: number[] } {
  const all = claims.map((c, i) => ({ ...c, i })), most = Math.max(...all.map((c) => c.columns));
  const best = (list: typeof all, by: (c: RowClaim) => number) => { const top = Math.max(...list.map(by)); return list.filter((c) => by(c) === top); };
  // Eine vollständige Tabelle ohne eine Spalte der Seite ist es nicht. Einer Ansicht kann die Spalte nur fehlen.
  const possible = all.filter((c) => c.columns === most || !c.complete), listed = possible.filter((c) => c.title > 0), hiding = possible.filter((c) => !c.complete);
  const among = listed.length > 0 ? listed : hiding.length > 0 ? hiding : possible;
  const [first, more] = best(best(best(among, (c) => c.columns), (c) => c.title), (c) => c.shared);
  const open = (listed.length > 0 ? possible.filter((c) => c.title > 0 || !c.complete) : possible).map((c) => c.i);
  return { ...(first !== undefined && more === undefined ? { owner: first.i } : {}), open: open.length > 1 ? open : [] };
}
