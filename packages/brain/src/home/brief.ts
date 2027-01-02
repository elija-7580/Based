// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Startseite „Good morning“ (Elija 11.12.2026): der Überblick über das, was ansteht – rein, ohne DOM und ohne Uhr.
// Aus den fälligen Datenbank-Zeilen (due.ts) werden drei Listen (überfällig, heute, die nächsten sieben Tage) und
// eine Reihe „fällig je Tag“ für die kleine Wochen-Grafik. Tage sind Kalendertage der Ortszeit des Geräts; nichts
// davon wird gespeichert.
import { dayText } from "./dayText.js";
import type { DueItem } from "./due.js";

/** So viele Tage zeigt die Wochen-Grafik, heute eingeschlossen. */
export const BRIEF_DAYS = 7;
/** So weit zurück zählt „überfällig“. */
export const BRIEF_OVERDUE_DAYS = 90;

export interface BriefDay {
  /** Lokale Mitternacht des Tages. */
  startMs: number;
  /** „Fri“. */
  label: string;
  count: number;
  today: boolean;
}

export interface MorningBrief {
  /** „Friday, December 11“. */
  date: string;
  /** Offen und vor heute fällig, älteste zuerst. */
  overdue: DueItem[];
  /** Heute fällig (auch wenn die Uhrzeit schon vorbei ist). */
  today: DueItem[];
  /** Morgen bis einschließlich Tag 7. */
  upcoming: DueItem[];
  days: BriefDay[];
  /** Höchste Zahl eines Tages (mindestens 1), für die Höhe der Balken. */
  peak: number;
  /** Nichts fällig und nichts überfällig: der Überblick entfällt. */
  empty: boolean;
}

/** Lokale Mitternacht `offset` Kalendertage nach dem Tag von `ms` (Sommerzeit-fest: rechnet im Kalender, nicht in 24 h). */
export function dayStart(ms: number, offset = 0): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime();
}

/** Zeitfenster für die Abfrage der fälligen Zeilen: [überfällig ab, heute 0:00, Ende von Tag 7]. */
export function briefWindow(nowMs: number): { fromMs: number; todayMs: number; toMs: number } {
  return { fromMs: dayStart(nowMs, -BRIEF_OVERDUE_DAYS), todayMs: dayStart(nowMs), toMs: dayStart(nowMs, BRIEF_DAYS) - 1 };
}

/** Home and the main conversation use the same per-day limit. Request one extra to mark incomplete days. */
export const HOME_DUE_LIMIT = 50;

export function homeDuePage(due: readonly DueItem[], nowMs: number): { items: DueItem[]; cutDays: number[] } {
  const { fromMs, todayMs, toMs } = briefWindow(nowMs);
  const starts = [fromMs, ...Array.from({ length: BRIEF_DAYS }, (_, i) => dayStart(todayMs, i))];
  const items: DueItem[] = [], cutDays: number[] = [];
  for (const [i, start] of starts.entries()) {
    const end = starts[i + 1] ?? toMs + 1;
    // The query may have retained older, explicitly linked commitments.
    const part = due.filter(d => (i === 0 || d.dueMs >= start) && d.dueMs < end);
    if (part.length > HOME_DUE_LIMIT) cutDays.push(start);
    items.push(...part.slice(0, HOME_DUE_LIMIT));
  }
  return { items, cutDays };
}

export function morningBrief(items: readonly DueItem[], nowMs: number): MorningBrief {
  const today = dayStart(nowMs);
  const days: BriefDay[] = Array.from({ length: BRIEF_DAYS }, (_, i) => {
    const startMs = dayStart(nowMs, i);
    return { startMs, label: dayText(startMs, "weekday"), count: 0, today: i === 0 };
  });
  const end = dayStart(nowMs, BRIEF_DAYS);
  const brief: MorningBrief = {
    date: dayText(nowMs, "long"),
    overdue: [], today: [], upcoming: [], days, peak: 1, empty: true,
  };
  for (const it of [...items].sort((a, b) => a.dueMs - b.dueMs || (a.rowID < b.rowID ? -1 : 1))) {
    if (it.dueMs >= end) continue;
    if (it.dueMs < today) { brief.overdue.push(it); continue; }
    let i = days.length - 1;
    while (i > 0 && it.dueMs < days[i]!.startMs) i--;
    days[i]!.count++;
    (i === 0 ? brief.today : brief.upcoming).push(it);
  }
  brief.peak = Math.max(1, ...days.map((d) => d.count));
  brief.empty = brief.overdue.length + brief.today.length + brief.upcoming.length === 0;
  return brief;
}

/** „3 overdue“, „1 due today“, „5 in the next 7 days“ – Beschriftung der drei Auswahlen; `capped`: die Abfrage war voll. */
export function briefLabel(kind: "overdue" | "today" | "upcoming", count: number, capped = false): string {
  const n = `${count}${capped ? "+" : ""}`;
  return kind === "overdue" ? `${n} overdue` : kind === "today" ? `${n} due today` : `${n} in the next ${BRIEF_DAYS - 1} days`;
}

/** Text für Screenreader zur Wochen-Grafik: „Due per day: Fri 2, Sat 0, …“. */
export function briefChartLabel(b: MorningBrief): string {
  return `Due per day: ${b.days.map((d) => `${d.today ? "today" : d.label} ${d.count}`).join(", ")}`;
}
