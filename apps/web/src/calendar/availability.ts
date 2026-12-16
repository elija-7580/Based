// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Work in local calendar days so the working window follows the user's clock through DST. */
export function availableSlots(events: readonly {startMs:number;endMs:number;free?:boolean}[], fromMs: number, durationMinutes = 30,
  startHour = 9, endHour = 17, days = 7, nowMs = Date.now(), includeWeekend = false) {
  const slots: { startMs: number; endMs: number }[] = [];
  if (![fromMs, durationMinutes, startHour, endHour, days, nowMs].every(Number.isFinite)
    || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440
    || startHour < 0 || startHour >= endHour || endHour > 24 || days < 1 || days > 31) return slots;
  const busy = events.filter((e) => !e.free && e.endMs > nowMs && e.endMs > e.startMs).slice().sort((a,b) => a.startMs - b.startMs);
  const duration = durationMinutes * 60_000;
  let i = 0;
  for (let n = 0; n < days; n++) {
    const date = new Date(fromMs);
    date.setDate(date.getDate() + n);
    if (!includeWeekend && [0,6].includes(date.getDay())) continue;
    const hours = (h: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, Math.round(h * 60)).getTime();
    const limit = hours(endHour);
    for (let startMs = hours(startHour); startMs + duration <= limit; startMs += duration) {
      if (startMs <= nowMs) continue;
      while (busy[i] && busy[i]!.endMs <= startMs) i++;
      const endMs = startMs + duration;
      if (!busy[i] || busy[i]!.startMs >= endMs) slots.push({ startMs, endMs });
    }
  }
  return slots;
}
