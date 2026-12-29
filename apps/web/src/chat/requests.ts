// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rückfragen unter einer Antwort ordnen (ChatRequests.tsx). Rein, ohne DOM.
import type { RequestPage, RequestState, Review } from "../inbox/approval.js";

export type Asked = Review & { page?: RequestPage };

/** Wo die Seite liegt und was mitgeht, in einer Zeile. `inside`: Seiten darunter. */
export function placeOf(page: RequestPage | undefined, inside = 0): string {
  if (!page) return "";
  if (page.state === "missing") return "This page no longer exists.";
  if (page.state === "trashed") return "Already in the Trash.";
  return [page.place ? `In ${page.place}` : "Top level", page.rows === undefined ? "" : `Database with ${page.rows} ${page.rows === 1 ? "row" : "rows"}`,
    inside ? `${inside} ${inside === 1 ? "page" : "pages"} inside` : ""].filter(Boolean).join(" · ");
}

/**
 * Welche Zeilen einen Haken haben. Anfangs alle. Ein Haken gilt genau der Fassung, die da stand: Ändert sich eine
 * Rückfrage, ist er weg. Kommt eine dazu, nachdem jemand gewählt oder geantwortet hat, beginnt sie ohne.
 */
export interface Ticks { seen: ReadonlyMap<string, string>; on: ReadonlySet<string>; touched: boolean }
export const NO_TICKS: Ticks = { seen: new Map(), on: new Set(), touched: false };
export function nextTicks(was: Ticks, rows: readonly Pick<Review, "id" | "revision">[]): Ticks {
  if (rows.length === was.seen.size && rows.every((r) => was.seen.get(r.id) === r.revision)) return was;
  const on = rows.filter((r) => (was.seen.has(r.id) ? was.on.has(r.id) && was.seen.get(r.id) === r.revision : !was.touched));
  return { ...was, seen: new Map(rows.map((r) => [r.id, r.revision])), on: new Set(on.map((r) => r.id)) };
}

/** Die eine Seite, die ein `trash_page` meint; `undefined`, wenn der Aufruf etwas anderes ist. */
export function trashedPage(input: unknown): string | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const { id, ...more } = input as { id?: unknown };
  // Was die Liste nicht zeigt (weitere Angaben im Aufruf), bekommt eine eigene Freigabe mit allen Einzelheiten.
  return typeof id === "string" && id && !Object.keys(more).length ? id : undefined;
}

/**
 * Zusammen beantworten lässt sich nur, was sich zurücknehmen lässt: Seiten in den Papierkorb legen. Alles andere
 * (endgültig löschen, senden, teilen) bekommt jede seine eigene Freigabe.
 */
export function requestGroups(rows: readonly RequestState[]): { pages: Asked[]; single: Asked[]; answered: RequestState[] } {
  const open = rows.flatMap((r) => (r.review ? [{ ...r.review, ...(r.page ? { page: r.page } : {}) }] : []));
  // Eine Seite, die es nicht mehr gibt oder die schon im Papierkorb liegt, gehört nicht unter „Move 9 pages“.
  const trash = open.filter((r) => r.tool === "trash_page" && trashedPage(r.input) && r.page?.state === "open");
  // Fragen zwei Agenten nach derselben Seite, zählt sie einmal; die zweite Rückfrage bleibt für sich.
  const distinct = trash.filter((r, i) => trash.findIndex((x) => trashedPage(x.input) === trashedPage(r.input)) === i);
  const pages = distinct.length > 1 ? distinct : [];
  return { pages, single: open.filter((r) => !pages.includes(r)), answered: rows.filter((r) => !r.review) };
}

export interface Outcome { status: string; text: string; reason?: string }

/** Beantwortete Rückfragen in höchstens einer Zeile je Ergebnis: eine mit ihrem Titel, mehrere mit ihrer Anzahl. */
export function summaryOf(rows: readonly RequestState[]): Outcome[] {
  const by = new Map<string, RequestState[]>();
  for (const r of rows) {
    const status = r.status === "running" ? "queued" : r.status;
    by.set(status, [...(by.get(status) ?? []), r]);
  }
  return [...by].map(([status, all]) => {
    const reason = all.find((r) => r.result)?.result;
    // Zwei Anträge mit demselben Titel können dieselbe Seite meinen: dann zählen die Anträge, nicht die Seiten (Astra, E4-026).
    const text = all.length === 1 ? all[0]!.title : !all.every((r) => r.title.startsWith("Move to Trash: ")) ? `${all.length} requests`
      : new Set(all.map((r) => r.title)).size === all.length ? `Move ${all.length} pages to the Trash` : `${all.length} requests to move pages to the Trash`;
    return { status, text, ...(reason ? { reason } : {}) };
  });
}
