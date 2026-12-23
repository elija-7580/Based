// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Fälligkeit am rechten Rand einer Aufgabe am Telefon (Vorbild Things): kurz gesagt und nur auffällig, wenn sie drängt.
import { formatDateShort, localDay, type DateValue, type PropertySchema } from "@based/core";

const daysFrom = (day: string) => Date.parse(day + "T00:00:00Z") / 86_400_000;

/** „Today“, „Yesterday“, „Fri“ … und ob der Tag schon vorbei oder heute ist. */
export function dueLabel(value: DateValue, prop: PropertySchema | undefined, now = new Date()): { text: string; tone: "late" | "today" | undefined } {
  const day = value.day ?? localDay(value.start);
  const today = localDay(now.getTime() / 1000 - 978_307_200);
  const diff = daysFrom(day) - daysFrom(today);
  const text = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : diff === -1 ? "Yesterday"
    : diff > 1 && diff < 7 ? new Date(day + "T12:00:00").toLocaleDateString("en-US", { weekday: "short" })
    : formatDateShort(value, prop, now);
  return { text, tone: diff < 0 ? "late" : diff === 0 ? "today" : undefined };
}
