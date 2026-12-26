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

export interface Slot { startMs: number; endMs: number }
/**
 * Was aus den Vorschlägen genommen ist. `omit` gilt den Vorschlägen, die gerade zu sehen sind; `out` und `picked` halten
 * dasselbe als Zeiten fest, damit es auch gilt, wenn Länge, Uhrzeiten oder Woche wechseln und wieder zurück.
 * `cleared`: Tage, an denen man von null aus wählt (alles abgewählt, dann einzelne an); `seen`: Tage, die schon zu sehen waren.
 */
export interface Choice { omit: ReadonlySet<number>; cleared: ReadonlySet<number>; out: readonly Slot[]; picked: readonly Slot[]; seen: ReadonlySet<number> }
export const NO_CHOICE: Choice = { omit: new Set(), cleared: new Set(), out: [], picked: [], seen: new Set() };
const dayOf = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
const daysOf = (slots: readonly Slot[]) => new Set(slots.map((s) => dayOf(s.startMs)));
const overlap = (a: Slot, b: Slot) => a.startMs < b.endMs && b.startMs < a.endMs;
/** `times` ohne die Zeit `gone`; ein Rest davor und danach bleibt. */
const without = (times: readonly Slot[], gone: Slot): Slot[] => times.flatMap((t) => !overlap(t, gone) ? [t] :
  [{ startMs: t.startMs, endMs: gone.startMs }, { startMs: gone.endMs, endMs: t.endMs }].filter((x) => x.endMs > x.startMs));

/** Einige Zeiten an- oder abwählen. */
export function choose(slots: readonly Slot[], choice: Choice, items: readonly Slot[], include: boolean): Choice {
  const omit = new Set(choice.omit), cleared = new Set(choice.cleared);
  let { out, picked } = choice;
  for (const { startMs, endMs } of items) {
    const time = { startMs, endMs };
    out = without(out, time);
    picked = without(picked, time);
    if (include) { omit.delete(startMs); picked = [...picked, time]; }
    else { omit.add(startMs); out = [...out, time]; }
  }
  for (const day of daysOf(items)) {
    const on = slots.filter((s) => dayOf(s.startMs) === day).map((s) => !omit.has(s.startMs));
    if (!on.includes(true)) cleared.add(day);
    else if (!on.includes(false)) cleared.delete(day);
  }
  return { omit, cleared, out, picked, seen: new Set([...choice.seen, ...daysOf(slots)]) };
}

/**
 * Die Auswahl für andere Vorschläge: andere Länge, Uhrzeiten oder Woche, oder der Kalender hat sich geändert (Astra,
 * 26.12.2026, Befund 28: aus 30 wurden 60 Minuten, und die eine gewählte Zeit war still weg). An Tagen, die man von null
 * aus wählt, bleibt eine Zeit gewählt, wenn sie noch passt, und nichts kommt dazu; wer irgendwo von null aus wählt,
 * beginnt auch an neuen Tagen leer. An den übrigen Tagen bleibt frei, was man herausgenommen hat, auch wenn es zwischendurch
 * nicht zu sehen war. `lost`: gewählte Zeiten, von denen nichts mehr übrig ist.
 */
export function refit(before: readonly Slot[], after: readonly Slot[], choice: Choice): Choice & { lost: number } {
  const known = new Set([...choice.seen, ...daysOf(before)]);
  const cleared = new Set(choice.cleared);
  if (cleared.size) for (const day of daysOf(after)) if (!known.has(day)) cleared.add(day);
  const omit = new Set<number>();
  for (const s of after) {
    const out = cleared.has(dayOf(s.startMs))
      ? !choice.picked.some((c) => c.startMs === s.startMs || (c.startMs <= s.startMs && s.endMs <= c.endMs))
      : choice.out.some((b) => overlap(b, s));
    if (out) omit.add(s.startMs);
  }
  const chosen = before.filter((s) => !choice.omit.has(s.startMs)), kept = after.filter((s) => !omit.has(s.startMs));
  return { omit, cleared, out: choice.out, picked: choice.picked, seen: new Set([...known, ...daysOf(after)]),
    lost: chosen.filter((c) => !kept.some((s) => overlap(s, c))).length };
}

/** Die nächste freie Zeit gleicher Länge am selben Tag, höchstens bis `untilMs`. */
export function nextFree(events: readonly { startMs: number; endMs: number; free?: boolean }[], startMs: number, endMs: number, untilMs: number): Slot | undefined {
  const length = endMs - startMs;
  let at = startMs;
  for (const e of events.filter((x) => !x.free && x.endMs > x.startMs).sort((a, b) => a.startMs - b.startMs)) {
    if (e.startMs < at + length && e.endMs > at) at = e.endMs;
  }
  return at + length <= untilMs ? { startMs: at, endMs: at + length } : undefined;
}
