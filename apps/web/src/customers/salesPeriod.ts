// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeiträume für das Abschlussdatum im Vertrieb. Die Grenzen sind örtliche Kalendertage, das Ende gehört nicht dazu.
// Die Kennungen stehen in gespeicherten Ansichten (SalesViews.tsx): nur neue ergänzen, keine umdeuten.

export const SALES_PERIODS = [
  { id: "", label: "All dates" },
  { id: "last-month", label: "Last month" },
  { id: "month", label: "This month" },
  { id: "next-month", label: "Next month" },
  { id: "quarter", label: "This quarter" },
] as const;

export interface PeriodRange { fromMs: number; untilMs: number }

export const isSalesPeriod = (id: string): boolean => SALES_PERIODS.some((p) => p.id === id);

/** `undefined`: kein Zeitraum gewählt oder einer, den diese Version nicht kennt. */
export function periodRange(period: string, now: number): PeriodRange | undefined {
  const today = new Date(now);
  const year = today.getFullYear(), month = today.getMonth();
  const range = (first: number, months: number): PeriodRange =>
    ({ fromMs: new Date(year, first, 1).getTime(), untilMs: new Date(year, first + months, 1).getTime() });
  switch (period) {
    case "last-month": return range(month - 1, 1);
    case "month": return range(month, 1);
    case "next-month": return range(month + 1, 1);
    case "quarter": return range(month - (month % 3), 3);
    default: return undefined;
  }
}
