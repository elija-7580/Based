// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { nextFire, parseSchedule } from "@based/brain";

export const repeats = [
  { id: "once", label: "Once" }, { id: "daily", label: "Daily" },
  { id: "weekdays", label: "Weekdays" }, { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
] as const;
export const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
  .map(label => ({ id: label.slice(0, 3).toLowerCase(), label }));

export interface Timing {
  repeat: typeof repeats[number]["id"];
  date: string;
  day: string;
  monthDay: string;
  time: string;
}

export function tomorrow(now: Date): Timing {
  const date = new Date(now);
  date.setDate(date.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    repeat: "once", time: "09:00", day: weekdays[(date.getDay() + 6) % 7]!.id,
    monthDay: String(date.getDate()),
    date: [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-"),
  };
}

// Preview and save use exactly the same wall clock and scheduler as the worker.
export function previewSchedule(t: Timing, now: number, zone: string) {
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(t.time)) return { error: "Enter a time like 09:30." };
  if (t.repeat === "once" && !/^\d{4}-\d{2}-\d{2}$/.test(t.date)) return { error: "Use YYYY-MM-DD for the date." };
  if (t.repeat === "monthly" && !/^(0?[1-9]|[12]\d|3[01])$/.test(t.monthDay)) return { error: "Choose a day from 1 to 31." };
  const rule = t.repeat === "once" ? t.date : t.repeat === "weekly" ? "weekly " + t.day :
    t.repeat === "monthly" ? "monthly " + t.monthDay : t.repeat;
  const when = rule + " " + t.time;
  const parsed = parseSchedule(when, zone);
  if (!parsed) return { error: "Choose a valid date." };
  const next = nextFire(parsed, now, zone);
  if (next === undefined) return { error: "Choose a time in the future." };
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
  if (t.repeat === "once" && clock.format(next) !== t.time.padStart(5, "0")) {
    return { error: "The clocks change at that time. Choose another time." };
  }
  const date = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short", year: "numeric" });
  return { when, next, label: date.format(next) + " · " + clock.format(next) + " · " + zone };
}
