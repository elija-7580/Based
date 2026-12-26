// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rückfragen unter einer Antwort ordnen (ChatRequests.tsx). Rein, ohne DOM.
import type { RequestState, Review } from "../inbox/approval.js";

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
export function requestGroups(rows: readonly RequestState[]): { pages: Review[]; single: Review[]; answered: RequestState[] } {
  const open = rows.flatMap((r) => r.review ?? []);
  const trash = open.filter((r) => r.tool === "trash_page" && trashedPage(r.input));
  const pages = trash.length > 1 ? trash : [];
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
    const text = all.length === 1 ? all[0]!.title : all.every((r) => r.title.startsWith("Move to Trash: ")) ? `Move ${all.length} pages to the Trash` : `${all.length} requests`;
    return { status, text, ...(reason ? { reason } : {}) };
  });
}
