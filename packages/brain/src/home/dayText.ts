// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tage als Text („Fri“, „12 Dec“, „Friday 25 December“). `toLocaleDateString` baut je Aufruf einen neuen Formatierer
// (~0,1 ms); Home tut das für jede Zeile und jeden Tag der Leiste bei jedem Zeichnen. Hier gibt es je Form einen.
// Er rechnet in UTC und bekommt den lokalen Kalendertag hineingereicht: So stimmt der Text auch, wenn das Gerät die
// Zeitzone wechselt, während Based offen ist.

const FORMS = {
  /** „Fri“ */
  weekday: { weekday: "short" },
  /** „12 Dec“ */
  day: { day: "numeric", month: "short" },
  /** „Fri 12 Dec“ */
  weekdayDay: { weekday: "short", day: "numeric", month: "short" },
  /** „Friday 25 December“ */
  long: { weekday: "long", day: "numeric", month: "long" },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

export type DayForm = keyof typeof FORMS;
const formats = new Map<DayForm, Intl.DateTimeFormat>();

/** Der lokale Kalendertag von `ms`, wie `toLocaleDateString("en-GB", …)` ihn schreibt. */
export function dayText(ms: number, form: DayForm): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "Invalid Date";
  let f = formats.get(form);
  if (!f) formats.set(form, (f = new Intl.DateTimeFormat("en-GB", { ...FORMS[form], timeZone: "UTC" })));
  return f.format(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}
