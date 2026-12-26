// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender-Abos (iCalendar, RFC 5545) lesen: Google („Secret address in iCal format“), iCloud (öffentlicher
// Kalender-Link) und jeder andere Dienst, der eine .ics-Adresse hergibt. Reine Funktionen ohne Netz: Text hinein,
// Termine eines Zeitfensters heraus. Wiederholungen (RRULE: täglich, wöchentlich, monatlich, jährlich mit INTERVAL,
// COUNT, UNTIL, BYDAY, BYMONTHDAY), Ausnahmen (EXDATE), verschobene Einzeltermine (RECURRENCE-ID) und Zeitzonen
// (TZID, UTC, „floating“, ganztägig) werden aufgelöst. Was die Regel nicht kennt (BYSETPOS, stündlich …), zeigt nur
// den ersten Termin – lieber einer zu wenig als falsche.
import { windowsZone } from "./windowsZones.js";

export interface EventRecurrence {
  frequency: "daily" | "weekly" | "monthly" | "yearly";
  interval?: number;
  /** Inclusive local calendar date (YYYY-MM-DD) in the recurrence zone. */
  until?: string;
  /** Sunday = 0. An omitted weekly list repeats on the original weekday. */
  weekdays?: number[];
}

export interface CalendarEvent {
  zone?: string;
  notes?: string;
  url?: string;
  free?: boolean;
  /** Minutes before the start at which to remind; -1 means no reminder. Absent: the device's own setting applies. */
  remind?: number;
  recurrence?: EventRecurrence;
  seriesID?: string;
  originalStartMs?: number;
  seriesStartMs?: number;
  seriesEndMs?: number;
  seriesFields?: CalendarEventFields;
  /** Optional reference to a Based task. Not included in iCalendar exports. */
  taskID?: string;
  /** UID des Termins, bei Wiederholungen mit dem Beginn dahinter (eindeutig je Vorkommen). */
  id: string;
  title: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
  location?: string;
  /** Name des Kalenders, aus dem der Termin kommt (setzt der Aufrufer). */
  calendar?: string;
  /** Kennung des Kalenders (Abo-ID bzw. CalDAV-Adresse; setzt der Aufrufer). Namen können doppelt sein (Audit A06). */
  calendarID?: string;
  /** Einladende und Eingeladene mit Adresse (ORGANIZER, ATTENDEE), ohne Räume und Geräte. Höchstens `ICS_MAX_PEOPLE`. */
  people?: EventPerson[];
  /** Nur bei Kalendern mit Schreibrecht (CalDAV): Adresse der Datei, zum Ändern. */
  ref?: string;
  /** Based-Kalender: jemand anderes hat den Termin geschrieben (Buchung, importierte Datei). */
  outside?: boolean;
  /** Mit `ref`: Gäste oder Wiederholung – in Based nicht änderbar. */
  locked?: boolean;
  /** Mit `ref`: Fassung der Datei auf dem Server (ETag), als der Termin gelesen wurde. Wer ändert, gibt sie mit:
   *  hat inzwischen ein anderes Gerät den Termin geändert, wird nichts überschrieben. */
  etag?: string;
}

export type CalendarEventFields = Pick<CalendarEvent, "title" | "startMs" | "endMs" | "allDay" | "location" | "taskID"
  | "zone" | "notes" | "url" | "free" | "remind">;

export interface EventPerson { email: string; name?: string; organizer?: boolean }
export const ICS_MAX_PEOPLE = 40;

export interface ICSWindow {
  fromMs: number;
  toMs: number;
  /** IANA-Zeitzone des Betrachters: für ganztägige und „floating“-Zeiten. Standard: die des Geräts. */
  zone?: string;
}

/** Obergrenzen: ein Abo darf die App nicht aufhalten. */
export const ICS_MAX_EVENTS = 5000;
export const ICS_MAX_OCCURRENCES = 2000;
const MAX_STEPS = 20000;
/** So viele Vorkommen rechnet ein Fenster etwa aus, über alle Reihen des Kalenders; danach folgen nur noch einzelne Termine. */
const MAX_WORK = 10_000_000;
/** Der späteste Zeitpunkt, den ein `Date` kennt. */
const MAX_TIME = 8.64e15;

export interface Prop { name: string; params: Record<string, string>; value: string }
/** Zeit „an der Wand“: als wäre sie UTC gerechnet, dazu woher sie stammt. */
interface Wall { wall: number; zone: "utc" | "float" | string; date: boolean }
interface Raw {
  uid: string;
  title: string;
  location?: string;
  people?: EventPerson[];
  notes?: string;
  url?: string;
  free?: boolean;
  start: Wall;
  durationMs: number;
  rrule?: Record<string, string>;
  exdates: number[];
  recurrenceID?: number;
  cancelled: boolean;
}

const DAY = 86_400_000;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

export function unfold(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

export function parseLine(line: string): Prop | undefined {
  // Name und Parameter bis zum ersten Doppelpunkt außerhalb von Anführungszeichen. Ohne Anführungszeichen davor (fast
  // jede Zeile) genügt der erste Doppelpunkt.
  const plain = line.indexOf(":"), quote = line.indexOf('"');
  if (plain > 0 && (quote < 0 || quote > plain)) {
    const semi = line.indexOf(";");
    const params: Record<string, string> = {};
    if (semi < 0 || semi > plain) return { name: line.slice(0, plain).toUpperCase(), params, value: line.slice(plain + 1) };
    for (const p of line.slice(semi + 1, plain).split(";")) {
      const eq = p.indexOf("=");
      if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1);
    }
    return { name: line.slice(0, semi).toUpperCase(), params, value: line.slice(plain + 1) };
  }
  let quoted = false, colon = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (c === ":" && !quoted) { colon = i; break; }
  }
  if (colon <= 0) return undefined;
  const head = line.slice(0, colon).split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  const params: Record<string, string> = {};
  for (const p of head.slice(1)) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: head[0]!.toUpperCase(), params, value: line.slice(colon + 1) };
}

const unescapeText = (s: string) => s.replace(/\\([nN,;\\])/g, (_, c: string) => (c === "n" || c === "N" ? " " : c)).trim();

function parseTime(value: string, params: Record<string, string>): Wall | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s, z] = m;
  const date = h === undefined;
  const wall = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h ?? 0), Number(mi ?? 0), Number(s ?? 0));
  if (Number.isNaN(wall)) return undefined;
  if (date) return { wall, zone: "float", date: true };
  if (z) return { wall, zone: "utc", date: false };
  const tz = params.TZID && !zoneKnown(params.TZID) ? windowsZone(params.TZID) : params.TZID;
  return { wall, zone: tz && zoneKnown(tz) ? tz : "float", date: false };
}

function parseDuration(value: string): number | undefined {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (!m) return undefined;
  const ms = (Number(m[2] ?? 0) * 7 + Number(m[3] ?? 0)) * DAY + Number(m[4] ?? 0) * 3_600_000 + Number(m[5] ?? 0) * 60_000 + Number(m[6] ?? 0) * 1000;
  return m[1] === "-" ? 0 : ms;
}

const formatters = new Map<string, Intl.DateTimeFormat | null>();
function formatter(zone: string): Intl.DateTimeFormat | null {
  let f = formatters.get(zone);
  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    } catch {
      f = null; // unbekannter Name (z. B. „W. Europe Standard Time“)
    }
    formatters.set(zone, f);
  }
  return f;
}
export const zoneKnown = (zone: string) => formatter(zone) !== null;

/**
 * Der Abstand Wandzeit − UTC je Zone und UTC-Tag. `formatToParts` kostet rund 5 µs, und eine tägliche Reihe fragt je
 * Vorkommen mehrmals: 5.000 Termine hielten den Worker dafür 0,3 s an. Gemerkt wird nur der Wert zum Tagesbeginn; er
 * gilt für den ganzen Tag, wenn der nächste Tag mit demselben beginnt. Am Tag einer Umstellung wird wie bisher genau
 * gerechnet, ebenso vor 1973 (damals gab es noch Abstände und Umstellungen auf die Sekunde).
 */
const offsets = new Map<string, Map<number, number>>();
const OFFSETS_FROM = Date.UTC(1973, 0, 1);
const MAX_OFFSETS = 20_000;
function dayOffset(day: number, zone: string, known: Map<number, number>): number {
  let offset = known.get(day);
  if (offset === undefined) {
    if (known.size >= MAX_OFFSETS) known.clear();
    known.set(day, (offset = exactWallAt(day * DAY, zone) - day * DAY));
  }
  return offset;
}

/** Die Wandzeit der Zone zu einem Zeitpunkt, als UTC-Zahl gerechnet. */
export function wallAt(ms: number, zone: string): number {
  if (!(ms >= OFFSETS_FROM && ms < 8e15) || !Number.isInteger(ms) || !formatter(zone)) return exactWallAt(ms, zone);
  let known = offsets.get(zone);
  if (!known) offsets.set(zone, (known = new Map()));
  const day = Math.floor(ms / DAY), offset = dayOffset(day, zone, known);
  return offset === dayOffset(day + 1, zone, known) ? ms + offset : exactWallAt(ms, zone);
}

function exactWallAt(ms: number, zone: string): number {
  const f = formatter(zone);
  if (!f) return ms;
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(new Date(ms))) if (part.type !== "literal") p[part.type] = Number(part.value);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!, new Date(ms).getUTCMilliseconds());
}

/** Wandzeit einer Zone → Zeitpunkt. Zeiten in der Lücke der Zeitumstellung rutschen eine Stunde nach hinten. */
export function fromWall(wall: number, zone: string): number {
  const guess = wall - (wallAt(wall, zone) - wall);
  const observed = wallAt(guess, zone);
  if (observed === wall) return guess;
  const alternate = guess + wall - observed;
  // When the requested wall time does not exist, use the post-gap clock.
  return wallAt(alternate, zone) === wall ? alternate : Math.max(guess, alternate);
}

export const deviceZone = (): string => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; }
};

const toReal = (w: Wall, viewer: string, wall = w.wall): number => (w.zone === "utc" ? wall : fromWall(wall, w.zone === "float" ? viewer : w.zone));

function parseRule(value: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of value.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0) out[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1).toUpperCase();
  }
  return out;
}

/** Alle VEVENT-Blöcke lesen (ohne sie aufzulösen). */
function parseEvents(text: string): Raw[] {
  const out: Raw[] = [];
  let cur: Prop[] | undefined;
  let depth = 0; // VALARM u. Ä. innerhalb eines Termins überspringen
  for (const line of unfold(text)) {
    if (!line) continue;
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === "BEGIN") {
      if (p.value.toUpperCase() === "VEVENT" && !cur) { cur = []; depth = 0; }
      else if (cur) depth++;
      continue;
    }
    if (p.name === "END") {
      if (cur && depth > 0) { depth--; continue; }
      if (cur && p.value.toUpperCase() === "VEVENT") {
        const raw = toRaw(cur);
        if (raw) out.push(raw);
        cur = undefined;
        if (out.length >= ICS_MAX_EVENTS) break;
      }
      continue;
    }
    if (cur && depth === 0) cur.push(p);
  }
  return out;
}

function toRaw(props: Prop[]): Raw | undefined {
  const get = (name: string) => props.find((p) => p.name === name);
  const dtstart = get("DTSTART");
  const start = dtstart && parseTime(dtstart.value, dtstart.params);
  if (!start) return undefined;
  const dtend = get("DTEND");
  const end = dtend && parseTime(dtend.value, dtend.params);
  const dur = get("DURATION");
  let durationMs = start.date ? DAY : 0;
  if (end) {
    // Gleiche Zone wie der Beginn angenommen (üblich); sonst über echte Zeitpunkte rechnen.
    // Named zones can cross DST between DTSTART and DTEND. Preserve elapsed duration.
    if (start.date || (end.zone === start.zone && (start.zone === "float" || start.zone === "utc"))) {
      durationMs = end.wall - start.wall;
    } else {
      const viewer = start.zone === "float" || end.zone === "float" ? deviceZone() : "UTC";
      durationMs = toReal(end, viewer) - toReal(start, viewer);
    }
  } else if (dur) durationMs = parseDuration(dur.value) ?? durationMs;
  if (!(durationMs >= 0)) durationMs = 0;
  const exdates: number[] = [];
  for (const p of props) {
    if (p.name !== "EXDATE") continue;
    for (const v of p.value.split(",")) {
      const t = parseTime(v, p.params);
      if (t) exdates.push(t.wall);
    }
  }
  const rid = get("RECURRENCE-ID");
  const ridTime = rid && parseTime(rid.value, rid.params);
  const rrule = get("RRULE");
  const location = unescapeText(get("LOCATION")?.value ?? "");
  const notes = get("DESCRIPTION")?.value.replace(/\\([nN,;\\])/g, (_, c: string) => /n/i.test(c) ? "\n" : c);
  const rawURL = get("URL")?.value.trim();
  let url: string | undefined;
  if (rawURL && rawURL.length <= 2048 && !/[\p{Cc}\p{Cf}]/u.test(rawURL)) {
    try {
      const parsed = new URL(rawURL);
      if (/^https?:$/.test(parsed.protocol) && !parsed.username && !parsed.password) url = rawURL;
    } catch { /* Keep an invalid or private link out of clickable event details. */ }
  }
  const people: EventPerson[] = [];
  for (const p of props) {
    if (p.name !== "ATTENDEE" && p.name !== "ORGANIZER") continue;
    const email = p.value.trim().replace(/^mailto:/i, "").toLowerCase();
    const kind = (p.params.CUTYPE ?? "").toUpperCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || kind === "ROOM" || kind === "RESOURCE" || people.some((x) => x.email === email)) continue;
    const name = unescapeText((p.params.CN ?? "").replace(/^"|"$/g, ""));
    people.push({ email, ...(name && name.toLowerCase() !== email ? { name } : {}), ...(p.name === "ORGANIZER" ? { organizer: true } : {}) });
    if (people.length >= ICS_MAX_PEOPLE) break;
  }
  return {
    uid: get("UID")?.value.trim() || `${dtstart.value}:${get("SUMMARY")?.value ?? ""}`,
    title: unescapeText(get("SUMMARY")?.value ?? "") || "Untitled event",
    ...(location ? { location } : {}),
    ...(notes ? { notes } : {}), ...(url ? { url } : {}),
    ...(get("TRANSP")?.value.trim().toUpperCase() === "TRANSPARENT" ? { free: true } : {}),
    ...(people.length ? { people } : {}),
    start,
    durationMs,
    ...(rrule ? { rrule: parseRule(rrule.value) } : {}),
    exdates,
    ...(ridTime ? { recurrenceID: ridTime.wall } : {}),
    cancelled: get("STATUS")?.value.trim().toUpperCase() === "CANCELLED",
  };
}

const utcParts = (wall: number) => {
  const d = new Date(wall);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), dow: d.getUTCDay(), time: wall - Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) };
};
const daysIn = (y: number, mo: number) => new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();

/** Die Tage eines Monats, die `BYDAY` mit Ordnungszahl meint (z. B. 2TU, -1FR) oder alle dieses Wochentags. */
function monthDays(y: number, mo: number, byday: string[]): number[] {
  const n = daysIn(y, mo), firstDow = new Date(Date.UTC(y, mo, 1)).getUTCDay();
  const out = new Set<number>();
  for (const item of byday) {
    const m = /^([+-]?\d+)?([A-Z]{2})$/.exec(item);
    if (!m) continue;
    const dow = WEEKDAYS.indexOf(m[2]!);
    if (dow < 0) continue;
    const days: number[] = [];
    for (let d = ((dow - firstDow + 7) % 7) + 1; d <= n; d += 7) days.push(d);
    if (!m[1]) days.forEach((d) => out.add(d));
    else {
      const ord = Number(m[1]);
      const pick = ord > 0 ? days[ord - 1] : days[days.length + ord];
      if (pick) out.add(pick);
    }
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * Wandzeiten aller Vorkommen bis `untilWall` (aufsteigend). Ohne Regel oder mit einer, die wir nicht kennen: nur
 * der Beginn.
 */
function occurrences(e: Raw, untilWall: number): number[] {
  const r = e.rrule;
  const first = e.start.wall;
  if (!r) return [first];
  const freq = r.FREQ;
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq ?? "") || r.BYSETPOS || r.BYWEEKNO || r.BYYEARDAY || r.BYHOUR || r.BYMINUTE) return [first];
  if (freq === "YEARLY" && (r.BYDAY || r.BYMONTHDAY || (r.BYMONTH && r.BYMONTH.includes(",")))) return [first];
  const interval = Math.max(1, Number(r.INTERVAL ?? 1) || 1);
  const count = r.COUNT ? Number(r.COUNT) : Infinity;
  let until = untilWall;
  if (r.UNTIL) {
    const u = parseTime(r.UNTIL, {});
    // UNTIL steht meist in UTC, der Beginn in einer Zone: einen Tag Spielraum, damit der letzte Termin nicht fehlt.
    if (u) until = Math.min(until, u.date ? u.wall + DAY - 1 : u.wall + (u.zone === "utc" && e.start.zone !== "utc" ? DAY : 0));
  }
  const s = utcParts(first);
  const byday = r.BYDAY ? [...new Set(r.BYDAY.split(","))] : [];
  const out: number[] = [];
  const push = (wall: number): boolean => {
    if (wall < first) return true;
    if (!(wall <= MAX_TIME) || wall > until || out.length >= count) return false;
    out.push(wall);
    return out.length < count;
  };
  let steps = 0;
  if (freq === "DAILY") {
    const days = byday.map((d) => WEEKDAYS.indexOf(d)).filter((d) => d >= 0);
    for (let w = first; steps++ < MAX_STEPS; w += interval * DAY) {
      if (days.length && !days.includes(new Date(w).getUTCDay())) { if (w > until) break; continue; }
      if (!push(w)) break;
    }
  } else if (freq === "WEEKLY") {
    const wkst = Math.max(0, WEEKDAYS.indexOf(r.WKST ?? "MO"));
    const days = (byday.length ? [...new Set(byday.map((d) => WEEKDAYS.indexOf(d.slice(-2))))].filter((d) => d >= 0) : [s.dow]).sort((a, b) => ((a - wkst + 7) % 7) - ((b - wkst + 7) % 7));
    const weekStart = first - s.time - ((s.dow - wkst + 7) % 7) * DAY;
    outer: for (let w = weekStart; steps++ < MAX_STEPS; w += interval * 7 * DAY) {
      for (const d of days) if (!push(w + ((d - wkst + 7) % 7) * DAY + s.time)) break outer;
    }
  } else if (freq === "MONTHLY") {
    const bymonthday = r.BYMONTHDAY ? [...new Set(r.BYMONTHDAY.split(",").map(Number))].filter((n) => Number.isInteger(n) && n !== 0) : [];
    outer: for (let i = 0; steps++ < MAX_STEPS; i += interval) {
      const y = s.y + Math.floor((s.mo + i) / 12), mo = (s.mo + i) % 12;
      const n = daysIn(y, mo);
      const days = byday.length ? monthDays(y, mo, byday) : bymonthday.length ? bymonthday.map((d) => (d > 0 ? d : n + 1 + d)).filter((d) => d >= 1 && d <= n).sort((a, b) => a - b) : s.d <= n ? [s.d] : [];
      if (Date.UTC(y, mo, 1) > until) break;
      for (const d of days) if (!push(Date.UTC(y, mo, d) + s.time)) break outer;
    }
  } else {
    const mo = r.BYMONTH ? Number(r.BYMONTH) - 1 : s.mo;
    for (let y = s.y; steps++ < MAX_STEPS; y += interval) {
      if (s.d > daysIn(y, mo)) { if (Date.UTC(y, mo, 1) > until) break; continue; } // 29. Februar
      if (!push(Date.UTC(y, mo, s.d) + s.time)) break;
    }
  }
  return out;
}

/** Ein gelesener Kalender: der Text wird einmal zerlegt, die Termine je Fenster daraus gerechnet. */
export interface ICSCalendar { events(window: ICSWindow): CalendarEvent[] }

/**
 * Für Texte, aus denen mehrere Fenster gelesen werden (Abo, gemerkte CalDAV-Datei): das Zerlegen ist der teure Teil
 * (5.000 Termine, 1,6 MB: rund 0,2 s je Blättern). Zerlegt wird erst beim ersten Fenster.
 */
export function openCalendar(text: string): ICSCalendar {
  let raws: Raw[] | undefined, source = text;
  return {
    events(window) {
      if (!raws) { raws = parseEvents(source); source = ""; }
      return expand(raws, window);
    },
  };
}

/**
 * Die Termine eines Abos, die das Fenster berühren, nach Beginn sortiert. Abgesagte fehlen; ein verschobener
 * Einzeltermin ersetzt sein Vorkommen in der Reihe.
 */
export function eventsInWindow(text: string, window: ICSWindow): CalendarEvent[] { return expand(parseEvents(text), window); }

function expand(raws: readonly Raw[], window: ICSWindow): CalendarEvent[] {
  const viewer = window.zone && zoneKnown(window.zone) ? window.zone : deviceZone();
  // Verschobene oder abgesagte Einzeltermine je UID: deren ursprüngliche Zeit fällt aus der Reihe.
  const moved = new Map<string, Set<number>>();
  for (const e of raws) {
    if (e.recurrenceID === undefined) continue;
    let set = moved.get(e.uid);
    if (!set) moved.set(e.uid, (set = new Set()));
    set.add(e.recurrenceID);
  }
  const out: CalendarEvent[] = [];
  // Wandzeit und echte Zeit liegen höchstens gut einen Tag auseinander: so weit über das Fenster hinaus rechnen.
  const untilWall = window.toMs + 2 * DAY;
  let work = 0;
  for (const e of raws) {
    if (e.cancelled || (e.rrule && work > MAX_WORK)) continue;
    const walls = e.recurrenceID !== undefined ? [e.start.wall] : occurrences(e, untilWall);
    work += walls.length;
    const skip = e.recurrenceID === undefined ? moved.get(e.uid) : undefined;
    const ex = e.exdates.length ? new Set(e.exdates) : undefined;
    const repeats = Boolean(e.rrule) || e.recurrenceID !== undefined;
    for (const wall of walls) {
      if (wall + e.durationMs < window.fromMs - 2 * DAY || wall > untilWall) continue;
      if (skip?.has(wall) || ex?.has(wall)) continue;
      const startMs = toReal(e.start, viewer, wall);
      // Ganztägig und „floating“ behalten ihre Dauer an der Wand (ein Tag bleibt ein Tag, auch bei Zeitumstellung).
      const endMs = e.start.date ? toReal(e.start, viewer, wall + e.durationMs) : startMs + e.durationMs;
      if (endMs < window.fromMs || startMs >= window.toMs) continue;
      // Ein Termin, der genau am Fensterbeginn endet, gehört nicht mehr dazu (ganztägig von gestern).
      if (endMs === window.fromMs && endMs > startMs) continue;
      out.push({ id: repeats ? `${e.uid}@${startMs}` : e.uid, title: e.title, startMs, endMs, allDay: e.start.date, ...(e.location ? { location: e.location } : {}), ...(e.people ? { people: e.people } : {}),
        ...(e.notes ? { notes: e.notes } : {}), ...(e.url ? { url: e.url } : {}), ...(e.free ? { free: true } : {}),
        ...(e.start.zone !== "float" && e.start.zone !== "utc" ? { zone: e.start.zone } : {}) });
      if (out.length >= ICS_MAX_OCCURRENCES) break;
    }
    if (out.length >= ICS_MAX_OCCURRENCES) break;
  }
  return out.sort((a, b) => a.startMs - b.startMs || Number(b.allDay) - Number(a.allDay) || a.title.localeCompare(b.title));
}

/**
 * Die Termine eines VEVENT-Blocks mit ihrer ersten Zeit, ohne Zone des Betrachters. `wall`: `startMs`/`endMs` sind
 * Wandzeiten, als UTC gerechnet (ganztägig oder ohne bekannte Zone).
 */
export function wallEvents(lines: readonly string[]) {
  return parseEvents(lines.join("\n")).map((e) => {
    const wall = e.start.zone === "float", startMs = wall ? e.start.wall : toReal(e.start, "UTC");
    return { uid: e.uid, title: e.title, location: e.location, notes: e.notes, url: e.url, allDay: e.start.date, wall, startMs, endMs: startMs + e.durationMs,
      ...(wall || e.start.zone === "utc" ? {} : { zone: e.start.zone }) };
  });
}

/** Die Wiederholung eines VEVENT-Blocks, wenn der Kalender von Based sie genauso kennt; sonst nichts. */
export function eventRecurrence(lines: readonly string[]): EventRecurrence | undefined {
  const e = parseEvents(lines.join("\n"))[0], r = e?.rrule;
  if (!e || !r || e.exdates.length || lines.some((l) => /^RDATE[;:]/i.test(l))) return undefined;
  const s = utcParts(e.start.wall), day = WEEKDAYS[s.dow]!;
  const frequency = ({ DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly", YEARLY: "yearly" } as Record<string, EventRecurrence["frequency"] | undefined>)[r.FREQ ?? ""];
  const interval = Number(r.INTERVAL ?? 1);
  if (!frequency || !Number.isInteger(interval) || interval < 1 || interval > 999) return undefined;
  const known = new Set(["FREQ", "INTERVAL", "UNTIL", "COUNT", "WKST", ...(frequency === "weekly" ? ["BYDAY"] : frequency === "monthly" ? ["BYMONTHDAY"] : frequency === "yearly" ? ["BYMONTH", "BYMONTHDAY"] : [])]);
  if (Object.keys(r).some((k) => !known.has(k))) return undefined;
  if ((r.BYMONTHDAY && Number(r.BYMONTHDAY) !== s.d) || (r.BYMONTH && Number(r.BYMONTH) !== s.mo + 1)) return undefined;
  if (frequency === "weekly" && interval > 1 && r.WKST && r.WKST !== "MO") return undefined;
  const days = r.BYDAY?.split(",");
  if (days && (!days.includes(day) || days.some((d) => !WEEKDAYS.includes(d)))) return undefined;
  let until: string | undefined;
  if (r.COUNT || r.UNTIL) {
    // Das letzte Vorkommen selbst zählt: UNTIL steht meist in UTC und meint dort womöglich schon den nächsten Tag.
    const end = r.UNTIL ? parseTime(r.UNTIL, {}) : undefined;
    if (r.UNTIL && !end) return undefined;
    const limit = end && end.zone === "utc" && e.start.zone !== "utc" && e.start.zone !== "float" ? wallAt(end.wall, e.start.zone) : end?.date ? end.wall + DAY - 1 : end?.wall;
    const last = occurrences(e, limit ?? Infinity).filter((w) => limit === undefined || w <= limit).at(-1);
    if (last === undefined) return undefined;
    until = new Date(last).toISOString().slice(0, 10);
  }
  return { frequency, ...(interval > 1 ? { interval } : {}), ...(until ? { until } : {}), ...(days && days.length > 1 ? { weekdays: days.map((d) => WEEKDAYS.indexOf(d)).sort() } : {}) };
}

/** Sieht der Text nach einem Kalender aus? (Für die Meldung „That link is not a calendar“.) */
export const looksLikeICS = (text: string): boolean => /^\s*BEGIN:VCALENDAR/i.test(text);

/** Name des Kalenders, wie ihn der Dienst nennt (X-WR-CALNAME), falls vorhanden. */
export function calendarName(text: string): string | undefined {
  const m = /^X-WR-CALNAME[^:\n]*:(.+)$/im.exec(text.slice(0, 4000).replace(/\r/g, ""));
  const name = m ? unescapeText(m[1]!) : "";
  return name ? name.slice(0, 80) : undefined;
}

/**
 * Eine Abo-Adresse prüfen und vereinheitlichen: `webcal://` wird `https://`, nur https, ohne Zugangsdaten in der
 * Adresse. Gibt die Adresse oder den Grund zurück, warum sie nicht geht.
 */
export function normalizeCalendarURL(input: string): { url: string } | { problem: string } {
  const raw = input.trim().replace(/^webcals?:\/\//i, "https://");
  let u: URL;
  try { u = new URL(raw); } catch { return { problem: "That is not a link. Paste the calendar's address (it starts with https:// or webcal://)." }; }
  if (u.protocol !== "https:") return { problem: "Calendar links must start with https:// or webcal://." };
  if (u.username || u.password) return { problem: "Links with a user name or password are not supported." };
  return { url: u.href };
}
