// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tage als Text („Fri“, „Dec 12“, „Friday, December 25“). `toLocaleDateString` baut je Aufruf einen neuen Formatierer
// (~0,1 ms); Home tut das für jede Zeile und jeden Tag der Leiste bei jedem Zeichnen. Hier gibt es je Form einen.
// Er rechnet in UTC und bekommt den lokalen Kalendertag hineingereicht: So stimmt der Text auch, wenn das Gerät die
// Zeitzone wechselt, während Based offen ist.

const FORMS = {
  /** „Fri“ */
  weekday: { weekday: "short" },
  /** „Dec 12“ */
  day: { day: "numeric", month: "short" },
  /** „Dec 12, 2026“ */
  dayYear: { day: "numeric", month: "short", year: "numeric" },
  /** „Fri, Dec 12“ */
  weekdayDay: { weekday: "short", day: "numeric", month: "short" },
  /** „Friday, December 25“ */
  long: { weekday: "long", day: "numeric", month: "long" },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

export type DayForm = keyof typeof FORMS;
const formats = new Map<DayForm, Intl.DateTimeFormat>();

/** Der lokale Kalendertag von `ms`, wie `toLocaleDateString("en-US", …)` ihn schreibt. */
export function dayText(ms: number, form: DayForm): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "Invalid Date";
  let f = formats.get(form);
  if (!f) formats.set(form, (f = new Intl.DateTimeFormat("en-US", { ...FORMS[form], timeZone: "UTC" })));
  return f.format(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}
