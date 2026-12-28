// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Suche im Inhalt von Drive-Dateien (Elija 11.12.2026: private Knowledge Base). Rein: Treffer je Seite mit einem
// Ausschnitt rund um die Fundstelle. Den Text liefert contentIndex.ts (PDF seitenweise, Textdateien als eine Seite).

export interface ContentHit {
  /** Seite ab 1; 0 = Datei ohne Seiten (Text, CSV). */
  page: number;
  before: string;
  match: string;
  after: string;
  /** Fundstellen auf dieser Seite; gezeigt wird die erste. */
  count: number;
}

/** So viele Zeichen stehen vor und hinter der Fundstelle. */
export const SNIPPET_AROUND = 60;
/** Ab so vielen Zeichen wird im Inhalt gesucht. */
export const CONTENT_QUERY_MIN = 2;

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Erste Fundstelle je Seite und ihre Zahl, mit `max` höchstens so viele Seiten. Groß/klein egal, Leerraum und Zeilenwechsel zählen als ein Leerzeichen. */
export function contentHits(pages: readonly string[], query: string, opts: { paged: boolean; max?: number } = { paged: true }): ContentHit[] {
  const q = squash(query).toLowerCase();
  if (q.length < CONTENT_QUERY_MIN) return [];
  const hits: ContentHit[] = [];
  for (const [i, raw] of pages.entries()) {
    const text = squash(raw);
    const low = text.toLowerCase(), at = low.indexOf(q);
    if (at < 0) continue;
    const from = Math.max(0, at - SNIPPET_AROUND), to = Math.min(text.length, at + q.length + SNIPPET_AROUND);
    let count = 0;
    for (let next = at; next >= 0; next = low.indexOf(q, next + q.length)) count++;
    hits.push({
      count,
      page: opts.paged ? i + 1 : 0,
      before: (from > 0 ? "…" : "") + text.slice(from, at),
      match: text.slice(at, at + q.length),
      after: text.slice(at + q.length, to) + (to < text.length ? "…" : ""),
    });
    if (hits.length >= (opts.max ?? Infinity)) break;
  }
  return hits;
}

/** „3 matches in 2 documents“ für die Zeile über den Treffern. */
export function contentSummary(matches: number, documents: number, scanning: boolean): string {
  if (matches === 0) return scanning ? "Searching inside documents…" : "";
  const text = `${matches === 1 ? "1 match" : `${matches} matches`} in ${documents === 1 ? "1 document" : `${documents} documents`}`;
  return scanning ? `${text} so far…` : text;
}
