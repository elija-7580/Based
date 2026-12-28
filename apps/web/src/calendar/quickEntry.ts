// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Quick Entry: ein Termin aus einem Satz („Lunch with Joe Tuesday 12:00 [45m] /work“), Englisch und Deutsch.
// Der Satz wird Stück für Stück gelesen; was erkannt ist, verschwindet aus dem Titel. Steht nur ein Datum da
// („next week“, „3 days“, „dec 2027“), ist es ein Sprung dorthin. Rein, ohne Oberfläche: getestet in quickEntry.test.ts.
// Zeiten sind die Wanduhr des Geräts. Ohne Uhrzeit wird der Termin ganztägig.
import type { EventRecurrence } from "@based/brain/calendar";

export interface QuickEntry {
  /** `task`: eine Aufgabe („todo …“ oder „- …“); `dated` sagt, ob ein Tag genannt ist. `event`: anlegen. `jump`: nur ein Datum, die Ansicht springt dorthin. `empty`: noch nichts Brauchbares. */
  kind: "event" | "task" | "jump" | "empty";
  dated?: boolean;
  title: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
  location?: string;
  url?: string;
  /** Text hinter „/“, noch nicht einem Kalender zugeordnet (siehe matchCalendar). */
  calendar?: string;
  recurrence?: EventRecurrence;
}

const MONTHS = ["jan(?:uary|uar)?", "feb(?:ruary|ruar)?", "m(?:ar(?:ch)?|ärz|är|aerz)", "apr(?:il)?", "ma[yi]", "jun[ei]?", "jul[yi]?",
  "aug(?:ust)?", "sep(?:t(?:ember)?)?", "o[ck]t(?:ober)?", "nov(?:ember)?", "de[cz](?:ember)?"];
const DAYS = ["sun(?:day)?|sonntag", "mon(?:day)?|montag", "tue(?:s(?:day)?)?|dienstag", "wed(?:nesday)?|mittwoch",
  "thu(?:r(?:s(?:day)?)?)?|donnerstag", "fri(?:day)?|freitag", "sat(?:urday)?|samstag|sonnabend"];
const MONTH = "(" + MONTHS.join("|") + ")";
const DAY = "(" + DAYS.join("|") + ")";
const index = (list: string[], word: string) => list.findIndex((p) => new RegExp("^(?:" + p + ")$", "i").test(word));
// \b kennt keine Umlaute: eigene Wortgrenzen.
const B = "(?<![\\p{L}\\p{N}])", E = "(?![\\p{L}\\p{N}])";
const re = (body: string) => new RegExp(B + "(?:" + body + ")" + E, "iu");

const day = (y: number, m: number, d: number) => new Date(y, m, d).getTime();
const parts = (ms: number) => { const d = new Date(ms); return { y: d.getFullYear(), m: d.getMonth(), d: d.getDate(), w: d.getDay() }; };
const addDays = (ms: number, n: number) => { const p = parts(ms); return day(p.y, p.m, p.d + n); };
function addMonths(ms: number, n: number) {
  const p = parts(ms);
  const last = new Date(p.y, p.m + n + 1, 0).getDate();
  return day(p.y, p.m + n, Math.min(p.d, last));
}
const real = (y: number, m: number, d: number) => {
  const ms = day(y, m, d), p = parts(ms);
  return p.y === y && p.m === m && p.d === d ? ms : undefined;
};
const year = (text: string | undefined) => text === undefined ? undefined : text.length <= 2 ? 2000 + +text : +text;
/** Ohne Jahr gilt das nächste Vorkommen ab heute. */
function upcoming(today: number, m: number, d: number, y?: number) {
  if (y !== undefined) return real(y, m, d);
  const now = parts(today);
  const here = real(now.y, m, d);
  return here !== undefined && here >= today ? here : real(now.y + 1, m, d) ?? here;
}

type Found = { index: number; length: number; day: number };
type Rule = [RegExp, (m: RegExpExecArray, today: number) => number | undefined];
const UNITS: Record<string, "d" | "w" | "m" | "y"> = {};
for (const [unit, words] of [["d", "d day days tag tage tagen"], ["w", "w week weeks woche wochen"],
  ["m", "m month months monat monate monaten"], ["y", "y year years jahr jahre jahren"]] as const) {
  for (const word of words.split(" ")) UNITS[word] = unit;
}
const UNIT = "(days?|tage?n?|weeks?|wochen?|months?|monate?n?|years?|jahre?n?)";
function offset(today: number, n: number, unit: string) {
  const u = UNITS[unit.toLowerCase()];
  return u === "d" ? addDays(today, n) : u === "w" ? addDays(today, 7 * n) : u === "m" ? addMonths(today, n) : addMonths(today, 12 * n);
}
const ON = "(?:(?:on|am|den|der|vom)\\s+)?";
const DATE_RULES: Rule[] = [
  [re("(\\d{4})-(\\d{2})-(\\d{2})"), (m) => real(+m[1]!, +m[2]! - 1, +m[3]!)],
  [re(ON + "(today|heute)"), (_, t) => t],
  [re(ON + "(day after tomorrow|übermorgen|uebermorgen)"), (_, t) => addDays(t, 2)],
  [re(ON + "(tomorrow|tmrw|morgen)"), (_, t) => addDays(t, 1)],
  [re(ON + "(yesterday|gestern)"), (_, t) => addDays(t, -1)],
  [re("in\\s+(\\d{1,3})\\s+" + UNIT), (m, t) => offset(t, +m[1]!, m[2]!)],
  [re("(next|nächste[nrs]?|naechste[nrs]?|kommende[nrs]?)\\s+" + UNIT), (m, t) => offset(t, 1, m[2]!)],
  [re(ON + "(?:(next|nächste[nrs]?|naechste[nrs]?|kommende[nrs]?)\\s+)?" + DAY), (m, t) => {
    const ahead = (index(DAYS, m[2]!) - parts(t).w + 7) % 7;
    return addDays(t, ahead === 0 && m[1] ? 7 : ahead);
  }],
  // „7 Nov“, „7. November 2027“, „Nov 7th, 2027“
  [re(ON + "(\\d{1,2})(?:\\.|st|nd|rd|th)?\\s+" + MONTH + "\\.?(?:,?\\s+(\\d{4}))?"), (m, t) => upcoming(t, index(MONTHS, m[2]!), +m[1]!, year(m[3]))],
  [re(ON + MONTH + "\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\s*[:.]\\d)(?:,?\\s+(\\d{4}))?"), (m, t) => upcoming(t, index(MONTHS, m[1]!), +m[2]!, year(m[3]))],
  // „24.12.“ und „24.12.2027“; ohne Schlusspunkt wäre „14.30“ eine Uhrzeit.
  [re(ON + "(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4}|\\d{2})?"), (m, t) => upcoming(t, +m[2]! - 1, +m[1]!, year(m[3]))],
  // Tag/Monat wie überall in Based (en-GB); nur wenn das nicht aufgeht, Monat/Tag.
  [re(ON + "(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?"), (m, t) => {
    const a = +m[1]!, b = +m[2]!;
    return b > 12 && a <= 12 ? upcoming(t, a - 1, b, year(m[3])) : upcoming(t, b - 1, a, year(m[3]));
  }],
];
function findDate(text: string, today: number): Found | undefined {
  let best: Found | undefined;
  for (const [rule, read] of DATE_RULES) {
    const m = rule.exec(text);
    if (!m) continue;
    const value = read(m, today);
    if (value !== undefined && (!best || m.index < best.index)) best = { index: m.index, length: m[0].length, day: value };
  }
  return best;
}

/** Nur fürs Springen: Dinge, die als Titel eines Termins nichts wären. */
const JUMP_RULES: Rule[] = [
  [new RegExp("^(\\d{1,3})\\s*(" + UNIT.slice(1, -1) + "|d|w|m|y)$", "iu"), (m, t) => offset(t, +m[1]!, m[2]!)],
  [new RegExp("^" + MONTH + "\\.?(?:\\s+(\\d{4}))?$", "iu"), (m, t) => {
    const month = index(MONTHS, m[1]!), now = parts(t);
    const y = year(m[2]) ?? (month < now.m ? now.y + 1 : now.y);
    return day(y, month, 1);
  }],
  [/^(\d{4})$/u, (m) => day(+m[1]!, 0, 1)],
];

type Clock = { minute: number; meridiem: boolean };
const TIME = "(\\d{1,2})(?:[:.](\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?|uhr|h)?";
function clock(hour: string | undefined, min: string | undefined, suffix: string | undefined, word?: string): Clock | undefined {
  if (word) return { minute: /^(noon|mittags?)$/i.test(word) ? 720 : 0, meridiem: true };
  if (hour === undefined) return;
  let h = +hour;
  const m = min ? +min : 0;
  const s = (suffix ?? "").toLowerCase().replaceAll(".", "");
  if (m > 59 || h > 24 || (h === 24 && m)) return;
  if (s === "am" || s === "pm") {
    if (h < 1 || h > 12) return;
    h = h % 12 + (s === "pm" ? 12 : 0);
    return { minute: h * 60 + m, meridiem: true };
  }
  // „at 2“ meint den Nachmittag; „02:00“ und „14 Uhr“ meinen, was dasteht.
  const guess = !s && hour.length === 1 && h >= 1 && h <= 6;
  return { minute: (guess ? h + 12 : h) * 60 + m, meridiem: !guess };
}
const WORD = "(noon|midnight|mittags?|mitternacht)";
const RANGE = re("(?:(?:from|von|at|um)\\s+)?" + TIME + "\\s*(?:-|–|—|to|bis)\\s*" + TIME);
const AT = re("(?:at|um|@|ab)\\s*(?:" + TIME + "|" + WORD + ")(?!\\s*[:.]?\\d)");
const BARE = re("(\\d{1,2}):(\\d{2})\\s*(a\\.?m\\.?|p\\.?m\\.?|uhr|h)?");
const SUFFIXED = re("(\\d{1,2})(?:[:.](\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?|uhr)");
const NAMED = re(WORD);
function findTime(text: string, datedAt = -1): { index: number; length: number; start: number; end?: number } | undefined {
  const range = RANGE.exec(text);
  if (range) {
    const [, h1, m1, s1, h2, m2, s2] = range;
    // „2-3pm“: die Angabe am Ende gilt für beide; „9-5“: das Ende liegt nach dem Beginn.
    // „6–7 Uhr“: die Einheit gilt für beide Zahlen, sonst würde aus der 6 der Abend.
    const unit = /^(?:uhr|h)$/i;
    const end = clock(h2, m2, s2 ?? (unit.test(s1 ?? "") && +h2! > +h1! ? s1 : undefined));
    let start = clock(h1, m1, s1 ?? (unit.test(s2 ?? "") || (/[ap]/i.test(s2 ?? "") && +h1! <= +h2!) ? s2 : undefined));
    if (!s1 && !s2 && start && h1!.length === 1 && +h1! > +h2!) start = { minute: +h1! * 60 + (m1 ? +m1 : 0), meridiem: true };
    // Zwei Zahlen ohne Doppelpunkt und Einheit sind keine Zeit („Room 2-3“).
    // Direkt nach einem Datum zählen sie doch: „tomorrow 12-1“, „Freitag 9-5“.
    const dated = datedAt >= 0 && datedAt <= range.index && text.slice(datedAt, range.index).trim() === "";
    const marked = !!(m1 || m2 || s1 || s2) || /^(?:from|von|at|um)/i.test(range[0]) || dated;
    if (start && end && marked) {
      let stop = end.minute;
      if (stop <= start.minute && stop + 720 <= 1440 && !end.meridiem) stop += 720;
      // „22:00-02:00“ endet am nächsten Tag, gerechnet ab der Zahl, die dasteht (ein geratener Nachmittag zählt nicht).
      if (stop < start.minute) stop = end.minute - (end.meridiem ? 0 : 720) + 1440;
      if (stop > start.minute) return { index: range.index, length: range[0].length, start: start.minute, end: stop };
    }
  }
  for (const rule of [AT, BARE, SUFFIXED, NAMED]) {
    const m = rule.exec(text);
    if (!m) continue;
    const time = rule === NAMED ? clock(undefined, undefined, undefined, m[1]) : clock(m[1], m[2], m[3], rule === AT ? m[4] : undefined);
    if (time && time.minute < 1440) return { index: m.index, length: m[0].length, start: time.minute };
  }
}

const REPEAT_WORDS: Array<[RegExp, EventRecurrence]> = [
  [re("every\\s+weekday|weekdays|werktags|jeden\\s+werktag"), { frequency: "weekly", weekdays: [1, 2, 3, 4, 5] }],
  [re("every\\s+day|daily|täglich|taeglich|jeden\\s+tag"), { frequency: "daily" }],
  [re("biweekly|fortnightly|every\\s+other\\s+week|alle\\s+zwei\\s+wochen"), { frequency: "weekly", interval: 2 }],
  [re("every\\s+week|weekly|wöchentlich|woechentlich|jede\\s+woche"), { frequency: "weekly" }],
  [re("quarterly|vierteljährlich"), { frequency: "monthly", interval: 3 }],
  [re("bimonthly"), { frequency: "monthly", interval: 2 }],
  [re("every\\s+month|monthly|monatlich|jeden\\s+monat"), { frequency: "monthly" }],
  [re("every\\s+year|yearly|annually|jährlich|jaehrlich|jedes\\s+jahr"), { frequency: "yearly" }],
];
const EVERY_N = re("(?:every|alle)\\s+(\\d{1,2})\\s+" + UNIT);
const EVERY_DAYS = re("(?:every|jeden|jede)\\s+(other\\s+|zweiten\\s+)?" + DAY + "((?:\\s*(?:,|and|und|&)\\s*" + DAY.replace("(", "(?:") + ")*)");
const UNTIL = new RegExp(B + "(?:until|through|thru|till|bis(?:\\s+zum)?)\\s+", "iu");
const iso = (ms: number) => { const p = parts(ms); return p.y + "-" + String(p.m + 1).padStart(2, "0") + "-" + String(p.d).padStart(2, "0"); };

/** Kalender zu „/work“: zuerst der Anfang des Namens, sonst die Buchstaben in dieser Reihenfolge („/pjt“ = „Project Titan“). */
export function matchCalendar<T extends { name: string }>(query: string, calendars: readonly T[]): T | undefined {
  const q = query.toLowerCase();
  if (!q) return;
  const starts = calendars.find((c) => c.name.toLowerCase().startsWith(q))
    ?? calendars.find((c) => c.name.toLowerCase().split(/\s+/).some((word) => word.startsWith(q)));
  if (starts) return starts;
  return calendars.find((c) => {
    let at = 0;
    for (const ch of c.name.toLowerCase()) if (ch === q[at]) at++;
    return at === q.length;
  });
}

/** „todo Rechnung schreiben morgen 15:00“, „- Milch kaufen“, „Task: …“ (BusyCal: „-“ oder „todo“). Ohne Doppelpunkt zählt „task“ nicht: „Task force Tuesday“ ist ein Termin. */
const TASK = /^(?:[-–]\s*|to-?do(?::\s*|\s+)|(?:task|aufgabe):\s*)/iu;
const TRAILING = /(?:\s|^)(?:on|at|am|um|from|von|ab|by|due|bis|fällig|,|-|–)$/iu;

/** Aus einer Aufgabe werden nur Tag und Uhrzeit gelesen; alles andere („@ Studio“, „/work“) bleibt im Titel stehen. */
function parseTask(text: string, today: number, empty: QuickEntry): QuickEntry {
  const quoted: string[] = [];
  let rest = text.replace(/"([^"]*)"/g, (_, q: string) => { quoted.push(q); return "\uE000" + (quoted.length - 1) + "\uE001"; });
  const date = findDate(rest, today);
  if (date) rest = rest.slice(0, date.index) + " " + rest.slice(date.index + date.length);
  const time = date && findTime(rest, date.index);
  if (time) rest = rest.slice(0, time.index) + " " + rest.slice(time.index + time.length);
  rest = rest.replace(/\s+/g, " ").trim();
  while (TRAILING.test(rest)) rest = rest.replace(TRAILING, "").trim();
  const title = rest.replace(/^[,;\s]+|[,;\s]+$/g, "").replace(/\uE000(\d+)\uE001/g, (_, i: string) => quoted[+i] ?? "");
  if (!title) return empty;
  const day = date?.day ?? today, p = parts(day);
  const startMs = time ? new Date(p.y, p.m, p.d, 0, time.start).getTime() : day;
  return { kind: "task", title, dated: !!date, startMs, endMs: time ? startMs : addDays(day, 1), allDay: !time };
}

/** `fallbackDay`: der in der Ansicht gewählte Tag; er gilt, wenn der Satz kein Datum nennt. */
export function parseQuickEntry(input: string, nowMs: number, fallbackDay?: number): QuickEntry {
  const today = new Date(nowMs).setHours(0, 0, 0, 0);
  const empty: QuickEntry = { kind: "empty", title: "", startMs: today, endMs: addDays(today, 1), allDay: true };
  const whole = input.trim().replace(/\s+/g, " ");
  if (!whole) return empty;
  const task = TASK.exec(whole);
  if (task) return parseTask(whole.slice(task[0].length), today, empty);
  for (const [rule, read] of JUMP_RULES) {
    const m = rule.exec(whole);
    const value = m && m[0].length === whole.length ? read(m, today) : undefined;
    if (value !== undefined) return { ...empty, kind: "jump", startMs: value, endMs: addDays(value, 1) };
  }

  // Text in geraden Anführungszeichen bleibt wörtlich im Titel.
  const quoted: string[] = [];
  let rest = whole.replace(/"([^"]*)"/g, (_, text: string) => { quoted.push(text); return "\uE000" + (quoted.length - 1) + "\uE001"; });
  const cut = (found: { index: number; length: number }) => { rest = rest.slice(0, found.index) + " " + rest.slice(found.index + found.length); };
  const take = (rule: RegExp) => { const m = rule.exec(rest); if (m) cut({ index: m.index, length: m[0].length }); return m; };

  const link = take(/<\s*([^<>\s]+)\s*>/u);
  const url = link ? (/^https?:\/\//i.test(link[1]!) ? link[1]! : "https://" + link[1]!) : undefined;
  const calendar = take(/(?:^|\s)\/([\p{L}\p{N}][\p{L}\p{N}_-]*)(?=\s|$)/u)?.[1];
  const length = take(/\[\s*(?:(\d+(?:[.,]\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?|uten)?)?)?\s*\]/iu);
  const duration = length ? Math.round(+(length[1] ?? "0").replace(",", ".") * 60) + +(length[2] ?? 0) : 0;
  const wholeDay = !!take(re("all[- ]?day|ganztägig|ganztaegig|ganztags"));

  let recurrence: EventRecurrence | undefined;
  const count = take(EVERY_N);
  if (count) {
    const unit = UNITS[count[2]!.toLowerCase()];
    recurrence = { frequency: unit === "d" ? "daily" : unit === "w" ? "weekly" : unit === "m" ? "monthly" : "yearly", ...(+count[1]! > 1 ? { interval: +count[1]! } : {}) };
  }
  let repeatDay: number | undefined;
  if (!recurrence) {
    const named = take(EVERY_DAYS);
    if (named) {
      // „und“ trennt nur als eigenes Wort: es steckt auch in „Sunday“.
      const names = (named[2] + (named[3] ?? "")).split(/\s*[,&]\s*|\s+(?:and|und)\s+/i).map((word) => index(DAYS, word.trim())).filter((i) => i >= 0);
      const weekdays = [...new Set(names)].sort((a, b) => a - b);
      recurrence = { frequency: "weekly", ...(named[1] ? { interval: 2 } : {}), ...(weekdays.length > 1 ? { weekdays } : {}) };
      const now = parts(today).w;
      repeatDay = addDays(today, Math.min(...weekdays.map((w) => (w - now + 7) % 7)));
    }
  }
  if (!recurrence) for (const [rule, value] of REPEAT_WORDS) if (take(rule)) { recurrence = { ...value }; break; }
  if (recurrence) {
    const until = UNTIL.exec(rest);
    const last = until && findDate(rest.slice(until.index + until[0].length), today);
    if (until && last && last.index === 0) {
      recurrence.until = iso(last.day);
      cut({ index: until.index, length: until[0].length + last.length });
    }
  }

  const date = findDate(rest, today);
  if (date) cut(date);
  const time = wholeDay ? undefined : findTime(rest, date ? date.index : -1);
  if (time) cut(time);

  // Ort: „@ Room 2“, „at Jimmys“ oder „in Library“ am Ende. Bei „in“ nur mit großem Anfang, sonst träfe es zu viel.
  rest = rest.replace(/\s+/g, " ").trim();
  let location: string | undefined;
  const place = /(?:^|\s)(?:@\s*|(?:at|bei)\s+)(\S.*)$/iu.exec(rest) ?? /(?:^|\s)(?:in|im)\s+([\p{Lu}\d].*)$/u.exec(rest);
  if (place && place[1]!.trim() && place.index > 0) {
    location = place[1]!.trim();
    rest = rest.slice(0, place.index);
  }
  const restore = (text: string) => text.replace(/\uE000(\d+)\uE001/g, (_, i: string) => quoted[+i] ?? "");
  const title = restore(rest.replace(/\s+/g, " ").replace(/(?:\s|^)(?:on|at|am|um|from|von|ab|,|-|–)$/iu, "").replace(/^[,;\s]+|[,;\s]+$/g, ""));
  if (location) location = restore(location);

  let base = date?.day ?? repeatDay ?? fallbackDay ?? today;
  // „every weekday“ am Samstag beginnt am Montag; nur ein genanntes Datum erweitert die Regel (unten).
  const days = recurrence?.weekdays;
  if (days?.length && !date) base = addDays(base, Math.min(...days.map((w) => (w - parts(base).w + 7) % 7)));
  if (!title) {
    return date && !time && !recurrence && !location && !url ? { ...empty, kind: "jump", startMs: base, endMs: addDays(base, 1) } : empty;
  }
  // Wochentage einer Wiederholung müssen den ersten Termin enthalten.
  if (recurrence?.weekdays && !recurrence.weekdays.includes(parts(base).w)) recurrence.weekdays = [...recurrence.weekdays, parts(base).w].sort((a, b) => a - b);
  const p = parts(base);
  const allDay = !time;
  const startMs = allDay ? base : new Date(p.y, p.m, p.d, 0, time.start).getTime();
  // Eine Dauer vergeht ab dem Beginn, auch über die Zeitumstellung; nur ein genanntes Ende ist eine Uhrzeit.
  const endMs = allDay ? addDays(base, 1) : time.end !== undefined ? new Date(p.y, p.m, p.d, 0, time.end).getTime() : startMs + (duration || 60) * 60_000;
  return {
    kind: "event", title, startMs, endMs, allDay,
    ...(location ? { location } : {}), ...(url ? { url } : {}), ...(calendar ? { calendar } : {}), ...(recurrence ? { recurrence } : {}),
  };
}
