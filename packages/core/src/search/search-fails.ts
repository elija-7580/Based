// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** So lange Ruhe muss zwischen zwei Fehlschlägen liegen, damit der zweite ohne „Retry“ als neuer zählt. */
export const SEARCH_FAIL_GAP_MS = 5_000;

/** `fails`: So viele Versuche einer Suche sind hintereinander gescheitert; ab dem zweiten rät der Hinweis zum Neuladen. */
export interface SearchFails { fails?: number; failedAt?: number }

/** Beim Tippen sucht jeder Buchstabe: Das ist ein Versuch. Neu zählt erst „Retry“ oder ein Fehlschlag nach einer Pause. */
export function countSearchFail(before: SearchFails, { now, retried }: { now: number; retried: boolean }): Required<SearchFails> {
  const fails = before.fails ?? 0;
  const counts = fails === 0 || retried || now - (before.failedAt ?? 0) >= SEARCH_FAIL_GAP_MS;
  return { fails: counts ? fails + 1 : fails, failedAt: now };
}
