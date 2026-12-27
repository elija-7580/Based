// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender in der iPhone-App: Tag, mehrere Tage, Monat und Liste (CalendarScreen.swift). Welche Termine zu sehen sind,
// was sich ziehen lässt und was ein Tipp bewirkt, entscheidet weiter calendar/CalendarScreen.tsx.
import type { CalendarEvent } from "@based/brain/calendar";
import type { DatedSource } from "@based/brain/home";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { openExternal } from "../desktop.js";
import { dueDate, type DayTask } from "../calendar/dayTasks.js";
import { meetingLink } from "../calendar/eventTime.js";
import { atMinutes, clock, dayEntries, eventKey, firstVisibleMinute, minutes, nextDay, place, startOfDay, weekDates, type View } from "../calendar/planner.js";
import { calendarDays, calendarDueTasks, calendarPageSources, calendarRemind, calendarWorkHours, calendarZoom, type WorkHours } from "../shell/storage.js";
import { useNativeForm } from "./nativeForm.js";
import { NATIVE_TINTS, nativeRows, useNativePart, type NativeChoice, type NativeEmpty, type NativeParts, type NativeRow } from "./nativeScreens.js";

/** Tage zählen seit 1970, ohne Zeitzone: dieselbe Zahl hier und in der Hülle (`DayNumber`). */
export const dayNumber = (ms: number) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000; };
export const dayStart = (n: number) => { const d = new Date(n * 86_400_000); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime(); };

const LIST_DAYS = 28;
/**
 * So viele Tage stehen nebeneinander, wenn die Einstellung nichts anderes sagt. Sieben gehen nur am iPad: Am iPhone blieben
 * für zwei Termine zur gleichen Zeit je 22 Punkte, und der Titel zerfiel in Buchstaben (Astra, 26.12.2026, F008).
 */
export const nativeColumns = (days: number, wide = innerWidth >= 700) => (days >= 2 && days <= 7 ? Math.min(days, wide ? 7 : 5) : 3);
/** Was geladen wird. Tag und mehrere Tage: drei Wochen, damit der nächste Tag beim Wischen schon da ist. */
export function nativeRange(day: number, view: View, first: number, month: { from: number; to: number }, pages: number, searching: boolean) {
  if (searching) return { from: nextDay(day, -30), to: nextDay(day, 180) };
  if (view === "month") return month;
  if (view === "list") return { from: startOfDay(day), to: nextDay(day, LIST_DAYS * pages) };
  const week = nextDay(startOfDay(day), -((new Date(day).getDay() - first + 7) % 7));
  return { from: nextDay(week, -7), to: nextDay(week, 14) };
}

/**
 * Neuer Beginn, wenn ein Termin von Tag `held` an Minute `minute` von Tag `n` gezogen wurde. Geht er über Mitternacht, hält der
 * Finger am zweiten Tag nur ein Stück davon, das um 0 Uhr anfängt: Verschoben wird der Termin um den Weg dieses Stücks.
 */
export function movedStart(e: Pick<CalendarEvent, "startMs">, held: number, n: number, minute: number) {
  const day = dayStart(held);
  return e.startMs >= day ? atMinutes(dayStart(n), minute) : atMinutes(nextDay(startOfDay(e.startMs), n - held), minutes(e.startMs) + minute);
}

const heading = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });
const monthName = (ms: number, now: number) => new Date(ms).toLocaleDateString("en-GB", { month: "long", ...(new Date(ms).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });

export interface NativeCalendarProps {
  view: View; day: number; today: number; now: number; first: number; from: number; to: number; pages: number;
  loading: boolean; /** Für diesen Zeitraum sind die Termine da. Beim Blättern ist es noch der von davor. */ known: { from: number; to: number } | undefined; events: readonly CalendarEvent[]; tasks: ReadonlyMap<number, DayTask[]>; conflicts: ReadonlySet<string>;
  color: (calendarID: string | undefined) => number; several: boolean; searching: boolean;
  calendars: { id: string; label: string; on: boolean }[]; /** Auswahlen unter einem Namen; leer: alle Kalender. */ sets: NativeChoice[]; free?: { label: string; startMs: number; endMs: number } | undefined;
  canWrite: boolean; canSchedule: boolean; note?: { text: string; button: string } | undefined; empty?: NativeEmpty | undefined;
  movable: (e: CalendarEvent) => boolean; removable: (e: CalendarEvent) => boolean;
  go: (day: number, view: View) => void; onOpen: (e: CalendarEvent) => void; onTask: (t: DayTask) => void; onFinish?: ((t: DayTask) => void) | undefined;
  onCreate: (at?: { defaultStart: number; defaultEnd: number }) => void; onMove: (e: CalendarEvent, startMs: number) => void; onCopy: (e: CalendarEvent) => void; onRemove: (e: CalendarEvent) => void;
  onNotes?: ((e: CalendarEvent) => void) | undefined; onSearch: (words: string) => void; onCalendar: (id: string) => void; onSet: (name: string) => void; onQuick: () => void; onSchedule: () => void;
  onNote: () => void; onClear: () => void; onMore: () => void; onRefresh: () => unknown;
}

/** Tage, für die „nichts da“ auch „frei“ heißt: der erste und der nach dem letzten. */
export function knownDays(day: number, from: number, to: number, known: { from: number; to: number } | undefined): [number, number] {
  const a = known ? Math.max(from, known.from) : day, b = known ? Math.min(to, known.to) : day;
  return b > a ? [dayNumber(a), dayNumber(b)] : [dayNumber(day), dayNumber(day)];
}

/** Der Kalender, während er nachlädt: was zuletzt dastand, am gewählten Tag. Blättern geht weiter; was etwas ändert, wartet, bis alles da ist. */
export function waitingCalendar(last: NativeParts["calendar"], day: number): NativeParts["calendar"] {
  const still = ({ moves: _, actions: __, ...row }: NativeRow): NativeRow => row;
  const { create: _, ...rest } = last;
  return { ...rest, day, range: [day, day], days: last.days.map((d) => ({ ...d, whole: d.whole.map(still), rows: d.rows.map(still) })) };
}

export function NativeCalendar(p: NativeCalendarProps) {
  const rows = nativeRows(), byID = new Map<string, CalendarEvent>();
  const { day, today, now } = p, listed = p.searching || p.view === "list";
  const wantedDays = useSyncExternalStore(calendarDays.subscribe, calendarDays.get), columns = nativeColumns(wantedDays);
  const work = useSyncExternalStore(calendarWorkHours.subscribe, calendarWorkHours.get);
  const zoom = useSyncExternalStore(calendarZoom.subscribe, calendarZoom.get);
  // iOS kann Tag und Ansicht nacheinander wechseln, bevor hier neu gezeichnet ist: Es gilt, was zuletzt verlangt war.
  const wanted = useRef({ day, view: p.view });
  useLayoutEffect(() => { wanted.current = { day, view: p.view }; }, [day, p.view]);
  const go = (next: { day?: number; view?: View }) => { wanted.current = { ...wanted.current, ...next }; p.go(wanted.current.day, wanted.current.view); };

  const eventRow = (e: CalendarEvent, d: number, spot?: NativeRow["spot"]) => {
    const id = dayNumber(d) + ":" + eventKey(e), end = nextDay(d), meeting = meetingLink(e.url, e.location, e.notes), clash = p.conflicts.has(eventKey(e));
    byID.set(id, e);
    const detail = [e.location?.trim(), p.several && !spot ? e.calendar : undefined, clash ? "Overlap" : undefined].filter(Boolean).join(" · ");
    return rows.row({
      id, title: e.title || "Untitled", ...(detail ? { detail } : {}), tint: NATIVE_TINTS[p.color(e.calendarID) % NATIVE_TINTS.length]!,
      ...(e.allDay ? { end: "All day" } : { end: e.startMs < d ? "00:00" : clock(e.startMs), until: e.endMs >= end ? "24:00" : clock(e.endMs) }),
      ...(clash ? { clash: true as const } : {}), ...(e.free ? { free: true as const } : {}), ...(spot ? { spot } : {}), ...(!e.allDay && p.movable(e) ? { moves: true as const } : {}),
    }, () => p.onOpen(e), [
      ...(meeting ? [{ id: "join", label: "Join " + meeting.name, symbol: "video", edge: "leading" as const, run: () => void openExternal(meeting.url.href) }] : []),
      ...(p.onNotes && !e.id.startsWith("page:") ? [{ id: "notes", label: "Meeting notes", symbol: "note.text", run: () => p.onNotes!(e) }] : []),
      ...(p.movable(e) ? [{ id: "copy", label: "Duplicate", symbol: "plus.square.on.square", run: () => p.onCopy(e) }] : []),
      ...(p.removable(e) ? [{ id: "delete", label: "Delete", symbol: "trash", danger: true as const, edge: "trailing" as const, leaves: true as const, run: () => p.onRemove(e) }] : []),
    ]);
  };
  const taskRow = (t: DayTask) => rows.row({
    id: "task:" + t.rowID, title: t.title || "Untitled", detail: t.list, lead: p.onFinish ? { check: true } : { state: "open" },
    ...(t.overdue ? { end: dueDate(t), tone: "danger" as const } : t.allDay ? {} : { end: clock(t.dueMs) }),
  }, () => p.onTask(t), p.onFinish ? [{ id: "done", label: "Complete", symbol: "checkmark.circle", edge: "leading", leaves: true, run: () => p.onFinish!(t) }] : []);

  const grid = !listed && p.view !== "month";
  const count = Math.round((startOfDay(p.to) - p.from) / 86_400_000);
  const days = (listed || grid ? weekDates(p.from, count) : [day]).flatMap((d) => {
    const items = dayEntries(p.events, d), whole = [...(p.searching ? [] : p.tasks.get(d) ?? []).map(taskRow), ...items.filter((e) => e.allDay).map((e) => eventRow(e, d))];
    const timed = grid ? place(items, d, 24 / Math.min(1, zoom)).map((s) => eventRow(s.item, d, [s.from, s.to, s.column, s.columns])) : items.filter((e) => !e.allDay).map((e) => eventRow(e, d));
    // Im Raster und in der Liste zählt nur, wo etwas steht.
    if (!whole.length && !timed.length) return [];
    const name = d === today ? "Today" : d === nextDay(today) ? "Tomorrow" : d === nextDay(today, -1) ? "Yesterday" : "";
    return [{ day: dayNumber(d), label: name ? `${name} · ${heading.format(d)}` : heading.format(d), whole, rows: timed }];
  });
  const marks: Record<number, number> = {};
  if (!listed) for (const d of weekDates(p.from, count)) { const n = dayEntries(p.events, d).length + (p.tasks.get(d)?.length ?? 0); if (n) marks[dayNumber(d)] = n; }

  const views: NativeChoice[] = [{ id: "day", label: "Day", symbol: "calendar.day.timeline.left" }, { id: "week", label: columns + " days", symbol: "rectangle.split.3x1" }, { id: "month", label: "Month", symbol: "calendar" }, { id: "list", label: "List", symbol: "list.bullet" }]
    .map((v) => ({ ...v, on: v.id === p.view }));
  const [kept] = useState<{ last?: NativeParts["calendar"] }>({});
  const model: NativeParts["calendar"] | undefined = p.loading ? undefined : {
    title: monthName(day, now), layout: listed ? "list" : p.view === "week" ? "days" : p.view === "month" ? "month" : "day", views,
    tools: [
      ...(p.canWrite ? [{ id: "quick", label: "Quick entry", symbol: "text.cursor" }] : []),
      ...(p.canSchedule ? [{ id: "schedule", label: "Schedule a task", symbol: "checkmark.circle" }] : []),
      ...(p.free ? [{ id: "free", label: p.free.label, symbol: "clock" }] : []),
      ...(p.calendars.length > 1 ? [{ id: "calendars", label: "Calendars", symbol: "calendar", many: true as const, on: p.calendars.some((c) => !c.on), choices: p.calendars }] : []),
      ...(p.sets.length ? [{ id: "sets", label: "Sets", symbol: "square.stack", choices: p.sets }] : []),
    ],
    day: dayNumber(day), range: knownDays(day, p.from, p.to, p.known), today: dayNumber(today), weekStart: p.first, columns, zoom, ...(work ? { work: [work.from, work.to] as [number, number] } : {}),
    open: openingHour(now, day === today, dayEntries(p.events, day), day),
    days, marks, ...(p.searching ? { searching: true as const } : {}), ...(p.canWrite ? { create: true as const } : {}), ...(p.note ? { note: p.note } : {}),
    ...(listed && !p.searching && p.pages < 13 ? { more: true as const } : {}),
    // Steht so bald nichts an, sucht der Knopf weiter: Nachgeladen wird sonst beim Scrollen, und hier gibt es keine Liste.
    ...(p.empty ? { empty: p.empty } : listed && !days.length ? { empty: p.searching ? { title: "No matches", text: "Searched the last month and the next six.", symbol: "magnifyingglass" } : { title: "No events", text: `Nothing planned in the next ${LIST_DAYS * p.pages} days.`, symbol: "calendar", ...(p.pages < 13 ? { button: "Look further ahead" } : {}) } } : {}),
  };
  useLayoutEffect(() => { if (model) kept.last = model; });
  const on = {
    ...rows.on, search: p.onSearch, note: p.onNote, clear: () => { if (listed && !p.searching && !p.empty) p.onMore(); else p.onClear(); }, more: p.onMore, refresh: p.onRefresh,
    view: (id: string) => go({ view: id as View }), day: (n: number) => go({ day: dayStart(n) }),
    // Ein anderer Monat: Heute, wenn es darin liegt, sonst sein erster Tag.
    month: (n: number) => { const at = new Date(dayStart(n)), same = (ms: number) => { const d = new Date(ms); return d.getMonth() === at.getMonth() && d.getFullYear() === at.getFullYear(); }; if (!same(wanted.current.day)) go({ day: same(today) ? today : new Date(at.getFullYear(), at.getMonth(), 1).getTime() }); },
    create: (n: number, minute: number) => { const start = atMinutes(dayStart(n), minute); p.onCreate({ defaultStart: start, defaultEnd: start + 3_600_000 }); },
    move: (id: string, n: number, minute: number) => { const e = byID.get(id); if (e) p.onMove(e, movedStart(e, parseInt(id, 10), n, minute)); },
    tool: (id: string, value?: string) => {
      if (id === "quick") p.onQuick();
      else if (id === "schedule") p.onSchedule();
      else if (id === "free" && p.free) p.onCreate({ defaultStart: p.free.startMs, defaultEnd: p.free.endMs });
      else if (id === "calendars" && value) p.onCalendar(value);
      else if (id === "sets") p.onSet(value ?? "");
    },
  };
  // Solange nachgeladen wird, bleibt stehen, was da war, und man kann weiterblättern: Ohne Empfänger ginge der nächste Tipp verloren.
  const { search, view, day: turn, month, refresh } = on;
  useNativePart("calendar", model ?? (kept.last && waitingCalendar(kept.last, dayNumber(day))), model ? on : { search, view, day: turn, month, refresh });
  return <div hidden data-native-page="calendar" />;
}

/** Volle Stunde, mit der der Tag beginnt. Ein kurzer Termin, der dort schon läuft, steht ganz da: Sein Name läge sonst über dem Rand. */
export function openingHour(now: number, isToday: boolean, entries: readonly CalendarEvent[], day: number) {
  const at = Math.floor(firstVisibleMinute(now, isToday, entries, 480) / 60) * 60;
  const cut = entries.filter((e) => !e.allDay).map((e) => [Math.floor((e.startMs - day) / 60_000), Math.floor((e.endMs - day) / 60_000)] as const).filter(([from, to]) => from < at && to > at && at - from <= 90);
  return Math.max(0, Math.floor(Math.min(at, ...cut.map(([from]) => from)) / 60) * 60);
}

const hour = (h: number) => String(h).padStart(2, "0") + ":00";
/** So viele Datenbanken merkt sich `calendarPageSources`. */
const MOST_PAGES = 50;
const ZOOMS = [0.75, 1, 1.25, 1.5, 2];

/** „Calendars and display“: was zu sehen ist, Arbeitszeit, Erinnerungen. */
export function NativeCalendarOptions(p: {
  calendars: { id: string; label: string; on: boolean; readOnly: boolean }[]; sources: readonly DatedSource[]; connected: boolean; meetings: boolean;
  onCalendar: (id: string) => void; onFiles: () => void; onManage: () => void; onMeetings: () => void; onClose: () => void;
}) {
  const days = useSyncExternalStore(calendarDays.subscribe, calendarDays.get), work = useSyncExternalStore(calendarWorkHours.subscribe, calendarWorkHours.get);
  const zoom = useSyncExternalStore(calendarZoom.subscribe, calendarZoom.get), due = useSyncExternalStore(calendarDueTasks.subscribe, calendarDueTasks.get);
  const pages = useSyncExternalStore(calendarPageSources.subscribe, calendarPageSources.get), remind = useSyncExternalStore(calendarRemind.subscribe, calendarRemind.get);
  const [full, setFull] = useState(false);
  const setWork = (next: WorkHours | null) => calendarWorkHours.set(next);
  useNativeForm({
    id: "calendar-options", title: "Calendars and display", close: "Done", sections: [
      ...(p.calendars.length ? [{ id: "calendars", title: "Calendars", note: "Hidden calendars still count toward availability.", items: p.calendars.map((c) => ({ kind: "toggle" as const, id: "calendar:" + c.id, label: c.label, on: c.on, ...(c.readOnly ? { detail: "Read only" } : {}) })) }] : []),
      { id: "show", title: "Also show", ...(full ? { note: `Up to ${MOST_PAGES} databases fit. Turn one off first.` } : p.sources.length ? { note: "Pages from databases stand on their date. A tap opens the page." } : {}), items: [
        { kind: "toggle", id: "due", label: "Tasks on their due date", detail: "Overdue tasks move to today until they are done.", on: due },
        ...p.sources.map((s) => ({ kind: "toggle" as const, id: "source:" + s.databaseID, label: s.title, detail: "By “" + s.property + "”", on: pages.includes(s.databaseID) }))] },
      { id: "display", title: "Display", items: [
        { kind: "pick", id: "days", label: "Several days", value: String(nativeColumns(days)), choices: [2, 3, 4, 5, ...(innerWidth >= 700 ? [7] : [])].map((n) => ({ id: String(n), label: n + " days" })) },
        { kind: "pick", id: "zoom", label: "Height of an hour", value: String(zoom), choices: [...new Set([...ZOOMS, zoom])].sort((a, b) => a - b).map((z) => ({ id: String(z), label: z === 1 ? "Normal" : Math.round(z * 100) + " %" })) },
        { kind: "pick", id: "from", label: "Working day starts", value: work ? String(work.from) : "off", choices: [{ id: "off", label: "Off" }, ...Array.from({ length: 24 }, (_, h) => ({ id: String(h), label: hour(h) }))] },
        ...(work ? [{ kind: "pick" as const, id: "to", label: "Working day ends", value: String(work.to), choices: Array.from({ length: 24 - work.from }, (_, i) => work.from + 1 + i).map((h) => ({ id: String(h), label: hour(h) })) }] : []),
        { kind: "pick", id: "remind", label: "Remind me", value: String(remind), choices: [{ id: "-1", label: "Off" }, { id: "0", label: "At the start" }, ...[5, 10, 15, 30, 60].map((n) => ({ id: String(n), label: n + " minutes before" }))] }] },
      { id: "end", items: [
        { kind: "button", id: "manage", label: p.connected ? "Manage calendars" : "Connect a calendar", symbol: "gearshape" }, { kind: "button", id: "files", label: "Import & export", symbol: "square.and.arrow.up" },
        ...(p.meetings ? [{ kind: "button" as const, id: "meetings", label: "Meetings", symbol: "phone" }] : [])] },
    ],
  }, {
    close: p.onClose,
    press: (id) => { (id === "manage" ? p.onManage : id === "files" ? p.onFiles : p.onMeetings)(); },
    set: (id, value) => {
      const text = String(value), source = id.startsWith("source:") ? id.slice(7) : undefined;
      if (id.startsWith("calendar:")) p.onCalendar(id.slice(9));
      else if (source) {
        const rest = pages.filter((x) => x !== source), next = rest.length < MOST_PAGES ? rest : rest.filter((x) => p.sources.some((s) => s.databaseID === x));
        // Lieber eine nicht dazu als still eine andere weg.
        setFull(!!value && next.length >= MOST_PAGES);
        if (!value || next.length < MOST_PAGES) calendarPageSources.set(value ? [...next, source] : rest);
      }
      else if (id === "due") calendarDueTasks.set(!!value);
      else if (id === "days") calendarDays.set(+text === 3 ? 0 : +text);
      else if (id === "zoom") calendarZoom.set(+text);
      else if (id === "from") setWork(text === "off" ? null : { from: +text, to: Math.max(+text + 1, work?.to ?? 18) });
      else if (id === "to" && work) setWork({ ...work, to: +text });
      else if (id === "remind") {
        calendarRemind.set(+text);
        if (+text >= 0 && typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission().catch(() => undefined);
      }
    },
  });
  return null;
}
