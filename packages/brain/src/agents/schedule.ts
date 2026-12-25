// BSD-160 / BSD-196 (Aktion schedule): menschenlesbare Zeitpläne wie in Swift `Schedule` (BasedBrain/Agent/Scheduler.swift):
// „every 15m“, „every 2h“, „every 2d 08:00“ (jeden zweiten Tag zur Uhrzeit), „hourly“, „daily 07:30“, „weekdays 18:00“, „weekly mon,thu 09:00“, „monthly 1 08:00“ und
// einmalig „2026-11-12 09:00“ / „2026-11-12“. Lokale Zeit. Rein (Uhr kommt von außen).

export type ScheduleKind =
  | { kind: "every"; ms: number }
  | { kind: "daily"; hour: number; minute: number; weekdays?: number[]; /** Nur jeder n-te Kalendertag (Tage seit 1970 in der Zone der Routine, teilbar durch n). */ everyDays?: number }
  | { kind: "monthly"; day: number; hour: number; minute: number }
  | { kind: "once"; at: number };

export interface Schedule {
  source: string;
  rule: ScheduleKind;
}

const DAYS: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

function hm(t: string | undefined): [number, number] | undefined {
  if (!t) return undefined;
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (!m) return undefined;
  const h = Number(m[1]), min = Number(m[2]);
  return h < 24 && min < 60 ? [h, min] : undefined;
}

// MARK: Zeitzonen (12.12.2026, docs/architecture/automation-reliability.md)
//
// „daily 07:00“ heißt 07:00 dort, wo der Mensch die Routine angelegt hat – nicht dort, wo sie gerade ausgeführt wird
// (der Server läuft in UTC). Deshalb steht die Zeitzone im Record (`ScheduleData.timeZone`, additiv; ohne Feld gilt wie
// bisher die Zeitzone des Geräts). Umrechnung nur mit Intl, ohne Bibliothek.

/** IANA-Zeitzone dieses Geräts („Europe/Berlin“); `undefined`, wenn Intl sie nicht kennt. */
export function deviceTimeZone(): string | undefined {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
}

/** Gültige IANA-Zeitzone? */
export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function zonedParts(ms: number, tz: string): { y: number; mo: number; d: number; h: number; mi: number; s: number } {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    fmtCache.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(ms)) if (x.type !== "literal") p[x.type] = Number(x.value);
  return { y: p.year!, mo: p.month! - 1, d: p.day!, h: p.hour! % 24, mi: p.minute!, s: p.second! };
}

/** Abstand der Zeitzone zu UTC in ms zum Zeitpunkt `ms`. */
function offsetAt(ms: number, tz: string): number {
  const z = zonedParts(ms, tz);
  return Date.UTC(z.y, z.mo, z.d, z.h, z.mi, z.s) - Math.floor(ms / 1000) * 1000;
}

/**
 * Wanduhrzeit in einer Zeitzone → ms. Gibt es die Uhrzeit nicht (Sommerzeit-Lücke, 02:30 im März), liegt das Ergebnis
 * eine Stunde später; gibt es sie zweimal (Oktober), gilt die erste.
 */
export function zonedTime(y: number, mo: number, d: number, h: number, mi: number, tz: string): number {
  const wall = Date.UTC(y, mo, d, h, mi);
  // Abstand kurz davor und kurz danach: verschieden nur rund um eine Umstellung. Gesucht wird um den Zeitpunkt selbst;
  // um die Wanduhrzeit in UTC gesucht, lag die Umstellung weit weg von Greenwich außerhalb (Kalifornien, Sydney).
  const near = wall - offsetAt(wall, tz);
  const cands = [...new Set([wall - offsetAt(near - 3 * 3_600_000, tz), wall - offsetAt(near + 3 * 3_600_000, tz)])];
  const hits = cands.filter((t) => { const z = zonedParts(t, tz); return z.h === h && z.mi === mi; });
  return hits.length ? Math.min(...hits) : Math.max(...cands);
}

/**
 * Zusatz zur Fehlermeldung, wenn `when` zwar lesbar, aber zu kurz getaktet ist („every 1m“). Sonst sah es aus, als
 * verstehe Based die Angabe nicht, und man probierte andere Schreibweisen.
 */
export function scheduleTooOften(when: string): string {
  const m = /^\s*every\s+(\d+(?:\.\d+)?)\s*(m|min|mins|minutes?)\s*$/i.exec(when);
  return m && Number(m[1]) < 5 ? " The shortest interval is 5 minutes." : "";
}

export function parseSchedule(raw: string, timeZone?: string): Schedule | undefined {
  const source = raw.trim();
  const s = source.toLowerCase().replace(/\s+/g, " ");
  if (!s) return undefined;
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ t](\d{1,2}):(\d{2}))?$/.exec(s);
  if (iso) {
    const y = Number(iso[1]), mo = Number(iso[2]) - 1, d = Number(iso[3]), h = iso[4] ? Number(iso[4]) : 9, mi = iso[5] ? Number(iso[5]) : 0;
    if (timeZone && isTimeZone(timeZone)) {
      const check = new Date(Date.UTC(y, mo, d));
      if (h > 23 || mi > 59 || check.getUTCMonth() !== mo || check.getUTCDate() !== d) return undefined;
      return { source, rule: { kind: "once", at: zonedTime(y, mo, d, h, mi, timeZone) } };
    }
    const date = new Date(y, mo, d, h, mi);
    return Number.isNaN(date.getTime()) || date.getMonth() !== mo ? undefined : { source, rule: { kind: "once", at: date.getTime() } };
  }
  const parts = s.split(" ");
  switch (parts[0]) {
    case "hourly": return { source, rule: { kind: "every", ms: 3_600_000 } };
    case "every": {
      // „every 2d 08:00“ (Elijá 24.12.2026: alle zwei Tage): Kalendertage zur festen Uhrzeit. Welche Tage es sind, folgt
      // allein aus dem Datum, damit zwei Geräte und ein verspäteter Lauf denselben nächsten Termin errechnen.
      const dm = /^(\d{1,2})\s*(?:d|days?) (\d{1,2}:\d{2})$/.exec(parts.slice(1).join(" "));
      if (dm) {
        const n = Number(dm[1]), t = hm(dm[2]);
        return t && n >= 1 && n <= 31 ? { source, rule: { kind: "daily", hour: t[0], minute: t[1], ...(n > 1 ? { everyDays: n } : {}) } } : undefined;
      }
      const m = /^(\d+(?:\.\d+)?)\s*(m|min|mins|minutes?|h|hours?|d|days?)$/.exec(parts.slice(1).join(" "));
      if (!m) return undefined;
      const n = Number(m[1]);
      const unit = m[2]!.startsWith("m") ? 60_000 : m[2]!.startsWith("h") ? 3_600_000 : 86_400_000;
      // unter 5 Minuten nicht (Doppel-Läufe, Kosten)
      return n * unit >= 300_000 ? { source, rule: { kind: "every", ms: n * unit } } : undefined;
    }
    case "daily": {
      const t = parts.length > 1 ? hm(parts[1]) : [9, 0] as [number, number];
      return t ? { source, rule: { kind: "daily", hour: t[0], minute: t[1] } } : undefined;
    }
    case "weekdays": {
      const t = parts.length > 1 ? hm(parts[1]) : [9, 0] as [number, number];
      return t ? { source, rule: { kind: "daily", hour: t[0], minute: t[1], weekdays: [1, 2, 3, 4, 5] } } : undefined;
    }
    case "weekly": {
      const days = (parts[1] ?? "").split(",").map((d) => DAYS[d.slice(0, 3)]).filter((d): d is number => d !== undefined);
      const t = parts.length > 2 ? hm(parts[2]) : [9, 0] as [number, number];
      return days.length > 0 && t ? { source, rule: { kind: "daily", hour: t[0], minute: t[1], weekdays: [...new Set(days)].sort() } } : undefined;
    }
    case "monthly": {
      const day = Number(parts[1]);
      const t = parts.length > 2 ? hm(parts[2]) : [9, 0] as [number, number];
      return Number.isInteger(day) && day >= 1 && day <= 31 && t ? { source, rule: { kind: "monthly", day, hour: t[0], minute: t[1] } } : undefined;
    }
  }
  return undefined;
}

/**
 * Nächster Termin nach `after` (ms). `undefined`: einmaliger Termin liegt davor. Mit `timeZone` (IANA) gelten Uhrzeit,
 * Wochentag und Monatstag in dieser Zone, sonst in der des Geräts (wie bisher).
 */
export function nextFire(s: Schedule, after: number, timeZone?: string): number | undefined {
  const r = s.rule;
  if (timeZone && isTimeZone(timeZone) && (r.kind === "daily" || r.kind === "monthly")) return nextFireIn(r, after, timeZone);
  switch (r.kind) {
    case "once": return r.at > after ? r.at : undefined;
    case "every": return after + r.ms;
    case "daily": {
      const d = new Date(after);
      d.setSeconds(0, 0);
      d.setHours(r.hour, r.minute);
      for (let i = 0; i < 8 + (r.everyDays ?? 0); i++) {
        if (d.getTime() > after && (!r.weekdays || r.weekdays.includes(d.getDay())) && onInterval(r, Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))) return d.getTime();
        d.setDate(d.getDate() + 1);
        d.setHours(r.hour, r.minute);
      }
      return undefined;
    }
    case "monthly": {
      const d = new Date(after);
      for (let i = 0; i < 24; i++) {
        const c = new Date(d.getFullYear(), d.getMonth() + i, r.day, r.hour, r.minute);
        // 31. in kurzen Monaten: überspringen
        if (c.getDate() === r.day && c.getTime() > after) return c.getTime();
      }
      return undefined;
    }
  }
}

/** „every 2d“: zählt dieser Kalendertag (als UTC-Mitternacht seines Datums)? */
const onInterval = (r: { everyDays?: number }, dayUTC: number): boolean => !r.everyDays || Math.round(dayUTC / 86_400_000) % r.everyDays === 0;

function nextFireIn(r: Extract<ScheduleKind, { kind: "daily" | "monthly" }>, after: number, tz: string): number | undefined {
  const z = zonedParts(after, tz);
  if (r.kind === "daily") {
    for (let i = 0; i < 9 + (r.everyDays ?? 0); i++) {
      const day = new Date(Date.UTC(z.y, z.mo, z.d + i));
      if ((r.weekdays && !r.weekdays.includes(day.getUTCDay())) || !onInterval(r, day.getTime())) continue;
      const t = zonedTime(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), r.hour, r.minute, tz);
      if (t > after) return t;
    }
    return undefined;
  }
  for (let i = 0; i < 24; i++) {
    const m = new Date(Date.UTC(z.y, z.mo + i, 1));
    const last = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 0)).getUTCDate();
    if (r.day > last) continue; // 31. in kurzen Monaten: überspringen
    const t = zonedTime(m.getUTCFullYear(), m.getUTCMonth(), r.day, r.hour, r.minute, tz);
    if (t > after) return t;
  }
  return undefined;
}

/** „23:00“, „Mon 09:00“, „12 Nov 09:00“ für Pillen. */
export function formatFire(ms: number, now: number): string {
  const d = new Date(ms);
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const n = new Date(now);
  if (d.toDateString() === n.toDateString()) return time;
  if (ms - now < 6 * 86_400_000) return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${time}`;
  return `${d.getDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]} ${time}`;
}
