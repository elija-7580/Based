// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Tagesindex, Wochen- und Monatsraster (Erklärung in calendar.ts). Eigene Datei ohne Werte und Formeln: Startseite,
// Kalenderfeld und Wochenbeginn brauchen sie schon beim Start.
import { dateFromSwift, dateToSwift } from "../json.js";

const DAY_MS = 86_400_000;

// MARK: Tagesindex

/** Tagesindex (lokaler Kalender) eines Swift-Datums. */
export function dayOf(swiftSeconds: number): number {
  const d = dateFromSwift(swiftSeconds);
  return dayFromYMD(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Tagesindex aus Jahr, Monat (0–11) und Tag; Überläufe werden normalisiert (Monat 12 = Januar des Folgejahrs). */
export function dayFromYMD(year: number, month: number, day: number): number {
  const u = new Date(0);
  u.setUTCFullYear(year, month, day);
  return Math.floor(u.getTime() / DAY_MS);
}

/** Jahr, Monat (0–11), Tag eines Tagesindex. */
export function ymdOf(day: number): { year: number; month: number; day: number } {
  const u = new Date(day * DAY_MS);
  return { year: u.getUTCFullYear(), month: u.getUTCMonth(), day: u.getUTCDate() };
}

/** Lokale Mitternacht eines Tages als Swift-Datum (bei Sommerzeit um Mitternacht die erste gültige Uhrzeit). */
export function dayStart(day: number): number {
  const { year, month, day: d } = ymdOf(day);
  const j = new Date(2000, 0, 1);
  j.setFullYear(year, month, d);
  j.setHours(0, 0, 0, 0);
  return dateToSwift(j);
}

/** Lokales JS-Datum (Mitternacht) eines Tages – für Intl-Formatierung. */
export const dateOfDay = (day: number): Date => dateFromSwift(dayStart(day));

/** Heute als Tagesindex. */
export const today = (now: Date = new Date()): number => dayFromYMD(now.getFullYear(), now.getMonth(), now.getDate());

/** Wochentag 0 = Sonntag … 6 = Samstag (1970-01-01 war ein Donnerstag). */
export const weekdayOf = (day: number): number => (((day + 4) % 7) + 7) % 7;

/** Erster Tag der Woche, die `day` enthält (`weekStart` 0 = Sonntag, 1 = Montag …). */
export const startOfWeek = (day: number, weekStart: number): number => day - ((weekdayOf(day) - weekStart + 7) % 7);

/** Erster Tag des Monats von `day`. */
export function startOfMonth(day: number): number {
  const { year, month } = ymdOf(day);
  return dayFromYMD(year, month, 1);
}

/** Monat ± n, Tag auf das Monatsende begrenzt (31. Jan + 1 Monat = 28./29. Feb), wie Calendar.date(byAdding:). */
export function addMonths(day: number, n: number): number {
  const { year, month, day: d } = ymdOf(day);
  const last = ymdOf(dayFromYMD(year, month + n + 1, 0)).day;
  return dayFromYMD(year, month + n, Math.min(d, last));
}

export const daysInMonth = (year: number, month: number): number => ymdOf(dayFromYMD(year, month + 1, 0)).day;

/** Erster Tag des Quartals von `day`. */
export function startOfQuarter(day: number): number {
  const { year, month } = ymdOf(day);
  return dayFromYMD(year, month - (month % 3), 1);
}

export function startOfYear(day: number): number {
  return dayFromYMD(ymdOf(day).year, 0, 1);
}

/** Monatsraster: erster sichtbarer Tag (Wochenbeginn) und Anzahl Wochen (4–6), wie Swift `gridDays`. */
export function monthGrid(year: number, month: number, weekStart: number): { first: number; weeks: number; monthStart: number; monthEnd: number } {
  const monthStart = dayFromYMD(year, month, 1);
  const monthEnd = dayFromYMD(year, month + 1, 0);
  const first = startOfWeek(monthStart, weekStart);
  return { first, weeks: Math.ceil((monthEnd - first + 1) / 7), monthStart, monthEnd };
}

/**
 * Der Browser meldet oft nur die Sprache der Oberfläche: Eine englische App auf einem Mac in Wien steht auf en-US und
 * begänne die Woche am Sonntag. Ohne ausdrückliches Locale zählt deshalb bei en-US in Europa die Zeitzone.
 */
export function usEnglishInEurope(language: string, zone: string | undefined): boolean {
  return /^en(-US)?$/i.test(language) && !!zone?.startsWith("Europe/");
}

/** Wochenbeginn 0–6 (0 = Sonntag) für ein Locale (Intl `weekInfo`); 1 (Montag), wenn der Browser es nicht kennt. */
export function weekStartForLocale(tag?: string): number {
  try {
    if (tag === undefined && typeof navigator !== "undefined" && usEnglishInEurope(navigator.language, Intl.DateTimeFormat().resolvedOptions().timeZone)) return 1;
    const loc = new Intl.Locale(tag ?? (typeof navigator !== "undefined" ? navigator.language : "en-US")) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number };
    };
    const info = loc.getWeekInfo?.() ?? loc.weekInfo;
    if (info && info.firstDay >= 1 && info.firstDay <= 7) return info.firstDay % 7;
  } catch { /* ungültiges Locale */ }
  return 1;
}
