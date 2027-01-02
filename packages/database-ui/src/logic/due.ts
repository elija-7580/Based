// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kurze Daten in Zellen und Karten. Fälligkeit am rechten Rand einer Aufgabe am Telefon (Vorbild Things): kurz gesagt
// und nur auffällig, wenn sie drängt.
import { formatDateShort, localDay, type DateValue, type PropertySchema } from "@based/core";

const SWIFT_EPOCH = 978_307_200;
/** So nah an heute ist das Jahr klar, auch über den Jahreswechsel hinweg. */
const HALF_YEAR = 183 * 86_400;

/** Datum einer Zelle ohne das Jahr, solange es höchstens ein halbes Jahr entfernt ist. Ein eigenes Format der Property gilt ganz. */
export function formatDateNear(value: DateValue, prop: PropertySchema | undefined, now = new Date()): string {
  const text = formatDateShort(value, prop, now);
  if (prop?.dateFormat) return text;
  const today = now.getTime() / 1000 - SWIFT_EPOCH, ends = [value.start, value.end ?? value.start];
  return text.split(" → ").map((part, i) => Math.abs(ends[i]! - today) <= HALF_YEAR ? part.replace(/, \d{4}/, "") : part).join(" → ");
}

const daysFrom = (day: string) => Date.parse(day + "T00:00:00Z") / 86_400_000;

/** „Today“, „Yesterday“, „Fri“ … und ob der Tag schon vorbei oder heute ist. */
export function dueLabel(value: DateValue, prop: PropertySchema | undefined, now = new Date()): { text: string; tone: "late" | "today" | undefined } {
  const day = value.day ?? localDay(value.start);
  const today = localDay(now.getTime() / 1000 - SWIFT_EPOCH);
  const diff = daysFrom(day) - daysFrom(today);
  const text = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : diff === -1 ? "Yesterday"
    : diff > 1 && diff < 7 ? new Date(day + "T12:00:00").toLocaleDateString("en-US", { weekday: "short" })
    : formatDateNear(value, prop, now);
  return { text, tone: diff < 0 ? "late" : diff === 0 ? "today" : undefined };
}
