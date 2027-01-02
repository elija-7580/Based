// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { LOCAL_CALENDAR, type CalendarEvent, type EventChange } from "@based/brain/calendar";

export const views = ["day", "week", "month", "year", "list"] as const;
export type View = typeof views[number];
export type Task = { id:string; label:string };
export type Editor = { event?: CalendarEvent; defaultStart?: number; defaultEnd?: number; defaultAllDay?: boolean; scheduleTask?: boolean; defaultTask?: Task; readOnly?: boolean };
export const startOfDay = (ms:number) => new Date(ms).setHours(0,0,0,0);
export const nextDay = (ms:number, n=1) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(),d.getMonth(),d.getDate()+n).getTime();
};
export function atMinutes(day:number, minute:number) {
  const d = new Date(day);
  return new Date(d.getFullYear(),d.getMonth(),d.getDate(),0,minute).getTime();
}
export const minutes = (ms:number) => { const d = new Date(ms); return d.getHours()*60+d.getMinutes(); };
const two = (n:number) => String(n).padStart(2,"0");
/** „09:05“. Von Hand statt `toLocaleTimeString`: das baut je Aufruf einen Formatierer, und jeder Termin braucht mehrere. */
export const clock = (ms:number) => { const d = new Date(ms); return two(d.getHours())+":"+two(d.getMinutes()); };
export function shiftMonth(day:number, n:number) {
  const d = new Date(day);
  const max = new Date(d.getFullYear(),d.getMonth()+n+1,0).getDate();
  return new Date(d.getFullYear(),d.getMonth()+n,Math.min(d.getDate(),max)).getTime();
}

/** Eigene Längen wie in BusyCal: `days` Tage in der Wochenansicht, `weeks` Wochen in der Monatsansicht. 0 = Woche bzw. Monat. */
export interface Span { days?: number; weeks?: number }
/** Passen `columns` Tage lesbar nebeneinander? Jede Spalte braucht 6 rem, dazu die Uhrzeiten (planner.css `--labels`). */
export const tooTight = (width:number, columns:number, rem=16) => width < (columns*6+3.75)*rem;
export function shift(day:number, view:View, delta:number, span:Span={}) {
  if (view === "year") return shiftMonth(day, 12 * delta);
  if (view === "month") return span.weeks ? nextDay(day, 7 * span.weeks * delta) : shiftMonth(day, delta);
  return nextDay(day,(view === "day" ? 1 : view === "week" && span.days ? span.days : 7)*delta);
}
/** Der kleine Schritt: ein Tag in der Woche, eine Woche im Monat. Sonst wie `shift`. */
export function nudgeView(day:number, view:View, delta:number, span:Span={}) {
  return view === "week" ? nextDay(day, delta) : view === "month" ? nextDay(day, 7 * delta) : shift(day, view, delta, span);
}
export function range(day:number, view:View, first:number, rolling=false, span:Span={}) {
  const d = new Date(day);
  let from = startOfDay(day);
  if (view === "year") {
    from = new Date(d.getFullYear(),0,1).getTime();
    return {from, to: shiftMonth(from, 12)};
  }
  // Mit eigener Länge beginnt die Woche am gewählten Tag, der Monat in dessen Woche.
  if (view === "week" && span.days) return {from, to:nextDay(from, span.days)};
  if (view === "month" && !span.weeks) from = new Date(d.getFullYear(),d.getMonth(),1).getTime();
  if (view === "month" || (view === "week" && !rolling))
    from = nextDay(from, -((new Date(from).getDay() - first + 7) % 7));
  return {from, to:nextDay(from,view === "month" ? 7 * (span.weeks || 6) : view === "day" ? 1 : 7)};
}
export function weekDates(from:number, n=7) {
  return Array.from({length:n}, (_,i) => nextDay(from,i));
}
/** Die Tage, die das Raster zeigt: ohne Wochenenden fallen Samstag und Sonntag nur in der Woche weg; bliebe kein Tag übrig, stehen alle da. */
export function gridDays(from:number, count:number|undefined, view:View, weekends?:boolean) {
  const all=weekDates(from,view==="list"?7:count);
  const work=view==="week" && weekends===false ? all.filter(d=>{const n=new Date(d).getDay(); return n!==0 && n!==6;}) : all;
  return work.length ? work : all;
}
/** Termine an mindestens einem dieser Tage. Was nicht zu sehen ist, wird auch nicht mit ausgewählt oder gelöscht. */
export const onDays=(items:readonly CalendarEvent[], days:readonly number[])=>items.filter(e=>days.some(d=>e.startMs<nextDay(d) && e.endMs>d));
export function dayEntries(items:readonly CalendarEvent[], day:number) {
  const end = nextDay(day);
  return items.filter((e) => e.startMs < end && e.endMs > day);
}
export function titleFor(view:View, day:number, from:number, to:number, weeks=0) {
  if (view === "year") return String(new Date(day).getFullYear());
  if (view === "month" && !weeks) return new Date(day).toLocaleDateString("en-US",{month:"long",year:"numeric"});
  if (view === "day") return new Date(day).toLocaleDateString("en-US",{weekday:"long",day:"numeric",month:"long",year:"numeric"});
  return plainSpaces(titleDates.formatRange(from, to-1));
}
const titleDates = new Intl.DateTimeFormat("en-US", {day:"numeric",month:"short",year:"numeric"});
/** `formatRange` setzt je Browser schmale Leerzeichen um den Strich; gesucht und verglichen wird mit gewöhnlichen. */
const plainSpaces = (text:string) => text.replace(/[\u2009\u202f\u00a0]/g, " ");

export interface Positioned { item: CalendarEvent; from:number; to:number; column:number; columns:number }
/** Each connected group of overlapping events shares the available width.
 * `shortest`: minutes the smallest chip covers. Zoomed out a short event is taller than its time. */
export function place(items:readonly CalendarEvent[], day:number, shortest=24):Positioned[] {
  const end = nextDay(day);
  const sorted = dayEntries(items,day).filter((e)=> !e.allDay).map((item)=>{
    const from = item.startMs <= day ? 0 : minutes(item.startMs);
    const to = item.endMs >= end ? 1440 : Math.max(from+1,minutes(item.endMs));
    return {item, from, to, column:0, columns:1};
  }).sort((a,b)=>a.from-b.from || b.to-a.to);
  let until = -1, group = 0;
  let lanes:number[] = [];
  function finish(stop:number) { for (let i=group;i<stop;i++) sorted[i]!.columns = lanes.length; }
  sorted.forEach((pos,i)=>{
    if (pos.from >= until) { finish(i); lanes = []; group = i; }
    const lane=lanes.findIndex((t)=>t<=pos.from);
    pos.column = lane < 0 ? lanes.length : lane;
    lanes[pos.column]=Math.max(pos.to,pos.from+shortest);
    until=Math.max(until,lanes[pos.column]!);
  });
  finish(sorted.length);
  return sorted;
}
export function changeTime(item:CalendarEvent, startMs:number, endMs:number):EventChange {
  if (!item.ref || item.locked || item.calendarID !== LOCAL_CALENDAR.id || endMs<=startMs)
    throw new Error("Open the event to change its time.");
  return {kind:"update",ref:item.ref,...(item.seriesID ? {scope:"occurrence" as const}:{}),
    fields:{ title:item.title, allDay:item.allDay, startMs, endMs }};
}
export function shiftedEnd(e:CalendarEvent, start:number) {
  if (!e.allDay) return start+e.endMs-e.startMs;
  const n=Math.round((e.endMs-e.startMs)/86400000);
  return nextDay(start,Math.max(1,n));
}
/** Shift by elapsed quarters, or by local dates while preserving the wall clock and duration.
 * The result is a preview only. changeTime still checks the original occurrence before saving. */
export function nudgeEvent(event: CalendarEvent, start: number, key: string) {
  const date = new Date(start);
  if (key === "ArrowRight" || key === "ArrowLeft") {
    start = date.setDate(date.getDate() + (key === "ArrowRight" ? 1 : -1));
  } else if (!event.allDay && (key === "ArrowUp" || key === "ArrowDown")) {
    start += key === "ArrowDown" ? 900_000 : -900_000;
  } else return;
  return { startMs: start, endMs: shiftedEnd(event, start) };
}

/** How far a selection moves: whole days, and minutes of the wall clock. */
export type Delta = { days:number; minutes:number };
export const NO_DELTA:Delta = {days:0,minutes:0};
/** The move from one start to another. An all-day event only counts days. */
export function deltaOf(e:CalendarEvent, start:number):Delta {
  const days=Math.round((startOfDay(start)-startOfDay(e.startMs))/86_400_000);
  return {days, minutes:e.allDay ? 0 : minutes(start)-minutes(e.startMs)};
}
/** One event of the selection after the move. All-day events ignore the minutes. */
export function shiftBy(e:CalendarEvent, d:Delta) {
  const day=nextDay(startOfDay(e.startMs),d.days);
  const startMs=e.allDay ? day : atMinutes(day,minutes(e.startMs)+d.minutes);
  return {startMs, endMs:shiftedEnd(e,startMs)};
}
/** Shift + arrow for a selection: one day or a quarter of an hour further. */
export function nudgeDelta(d:Delta, key:string):Delta|undefined {
  if (key==="ArrowRight" || key==="ArrowLeft") return {...d,days:d.days+(key==="ArrowRight"?1:-1)};
  if (key==="ArrowUp" || key==="ArrowDown") return {...d,minutes:d.minutes+(key==="ArrowDown"?15:-15)};
}
/** „1 day later, 30 min earlier“ */
export function deltaText({days,minutes:min}:Delta) {
  const way=(n:number)=>n>0?" later":" earlier";
  const m=Math.abs(min), time=[Math.floor(m/60)?Math.floor(m/60)+" h":"",m%60?m%60+" min":""].filter(Boolean).join(" ");
  return [days?Math.abs(days)+(Math.abs(days)===1?" day":" days")+way(days):"",min?time+way(min):""].filter(Boolean).join(", ");
}
/** All events from the selected one to `to`, in the order they are shown. */
export function between(events:readonly CalendarEvent[], from:string|undefined, to:string) {
  const keys=events.map(eventKey), b=keys.indexOf(to), a=from===undefined?b:keys.indexOf(from);
  return a<0 || b<0 ? [to] : keys.slice(Math.min(a,b),Math.max(a,b)+1);
}

export const isoDay = (ms:number) => { const d=new Date(ms); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); };
/** Zeiten für die CalDAV-Werkzeuge: ganztägig als Datum, der letzte Tag einschließlich. */
export const remoteTimes = (allDay:boolean, startMs:number, endMs:number) => allDay
  ? {start:isoDay(startMs), end:isoDay(endMs-1)} : {start:new Date(startMs).toISOString(), end:new Date(endMs).toISOString()};
/** Lässt sich der Termin ziehen? Im Kalender Based immer; in verbundenen Kalendern nicht mit Gästen oder Wiederholung
 * (das lehnt der Server ab, eine Änderung würde Gäste benachrichtigen). */
export function movable(e:CalendarEvent, writable:(id:string)=>boolean) {
  if (!e.ref || e.locked || !writable(e.calendarID ?? "")) return false;
  return e.calendarID===LOCAL_CALENDAR.id || (!e.recurrence && !e.seriesID && !e.people?.some(p=>!p.organizer));
}
export function eventKey(e:CalendarEvent) {return JSON.stringify([e.calendarID,e.id]);}

/** Ein eben angelegter Termin: der Kalender, in dem er steht, und die Kennung, die dieser bestätigt hat. */
export interface Created { title:string; startMs:number; calendarID:string; id?:string }
/** Kennung aus der Antwort: der Workspace nennt sie, die CalDAV-Werkzeuge schreiben sie ans Ende ihrer Zeile. */
export function createdID(calendarID:string, answer:unknown):{id?:string} {
  if (typeof answer!=="string" || !answer) return {};
  if (calendarID===LOCAL_CALENDAR.id) return {id:"workspace:"+answer};
  const id=/ id: (\S+)\s*$/.exec(answer)?.[1];
  return id ? {id} : {};
}
const plain=(address:string)=>{ try { return decodeURIComponent(address); } catch { return address; } };
/** Titel und Beginn allein genügen nicht: derselbe Termin kann auch in einem anderen Kalender stehen (Astra, E6-001). */
export function isCreated(e:CalendarEvent, made:Created) {
  if (e.calendarID!==made.calendarID) return false;
  if (!made.id) return e.title===made.title && e.startMs===made.startMs;
  return e.id===made.id || (e.id.startsWith(made.id+"@") && e.startMs===made.startMs) || (!!e.ref && plain(e.ref)===plain(made.id));
}

/** Wo ein gezogener Termin beginnt: `grabbed` sind die Minuten vom Beginn bis zum Griff, auch über Mitternacht. */
export function droppedStart(e:CalendarEvent, day:number, minute:number, grabbed:number) {
  // Am eigenen ersten Tag gegriffen, rutscht er oben nicht in den Tag davor.
  const sameDay=minutes(e.startMs)+grabbed<1440;
  return atMinutes(day,sameDay ? Math.max(0,minute-grabbed) : minute-grabbed);
}
/** Zeigen ⌘⌥← und → etwas Neues? Eine feste Woche und „One month“ springen immer auf ihren Anfang zurück. */
export const nudges=(view:View, rolling:boolean, span:Span={}) => view==="week" ? rolling || !!span.days : view==="month" && !!span.weeks;

/**
 * Busy overlaps, including ones hidden by a source filter. Never expose the other event's name. A whole day (a trip, a
 * team week) says where someone is, not when: it would mark every meeting of that day and hide the real overlaps.
 */
export function clashes(events:readonly CalendarEvent[]) {
  const conflicts = new Set<string>();
  let longest:CalendarEvent|undefined;
  for (const item of events.filter(e=>!e.free && !e.allDay && e.endMs>e.startMs).sort((a,b)=>a.startMs-b.startMs)) {
    if (longest && longest.endMs>item.startMs) {
      conflicts.add(eventKey(item));
      conflicts.add(eventKey(longest));
    }
    if (!longest || longest.endMs<item.endMs) longest=item;
  }
  return conflicts;
}

/** Belegte Termine mit Uhrzeit, die in diese Zeit fallen; Ganztägiges und „Free“ zählen wie bei `clashes` nicht. */
export const overlapping = (events:readonly CalendarEvent[], startMs:number, endMs:number) =>
  events.filter(e=>!e.free && !e.allDay && e.endMs>e.startMs && e.startMs<endMs && e.endMs>startMs).sort((a,b)=>a.startMs-b.startMs);

export function swipeDays(x:number,y:number) {
  return Math.abs(x)>=64 && Math.abs(x)>Math.abs(y)*2 ? (x>0?-1:1) : 0;
}

export function matchesEvent(event: CalendarEvent, query: string) {
  const text = [event.title, event.location, event.calendar, event.notes, event.url,
    ...(event.people ?? []).flatMap(person => [person.name, person.email])].join(" ").toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every(word => text.includes(word));
}

export function adjacentStop(stops: readonly string[], selected: string | undefined, direction: 1 | -1) {
  const index = selected === undefined ? -1 : stops.indexOf(selected);
  if (index < 0) return direction === 1 ? stops[0] : stops.at(-1);
  return stops[Math.max(0, Math.min(stops.length - 1, index + direction))];
}

/** Open on useful hours after midnight. Keep late calls and overnight shifts visible. */
export function firstVisibleMinute(now: number, todayVisible: boolean, events: readonly CalendarEvent[], visibleMinutes: number) {
  const minute = minutes(now);
  const today = startOfDay(now);
  const timed = events.filter(e => !e.allDay && e.endMs > e.startMs);
  const todays = todayVisible ? timed.filter(e => e.startMs < nextDay(today) && e.endMs > today) : [];
  if (todayVisible && ((minute >= 420 && minute < 1200) || todays.some(e => e.startMs <= now && now < e.endMs))) {
    return Math.max(0, minute - visibleMinutes * 0.43);
  }
  const candidates = todays.length ? todays : timed;
  if (!candidates.length) return 420;
  const closest = candidates.reduce((best, e) => {
    if (!todayVisible) return minutes(e.startMs) < minutes(best.startMs) ? e : best;
    return Math.abs(e.startMs - now) < Math.abs(best.startMs - now) ? e : best;
  });
  return Math.max(0, minutes(closest.startMs) - Math.min(75, visibleMinutes / 4));
}

const shortDate = new Intl.DateTimeFormat("en-US", { weekday:"short", day:"numeric", month:"short" });
/** „Fri, Dec 26 · 09:00 – 10:00“ */
export function when(event: CalendarEvent) {
  const {startMs, endMs, allDay} = event;
  if (allDay) return plainSpaces(shortDate.formatRange(startMs, endMs - 1)) + " · All day";
  const endDate = startOfDay(startMs) === startOfDay(endMs) ? "" : shortDate.format(endMs) + " ";
  return shortDate.format(startMs) + " · " + clock(startMs) + " – " + endDate + clock(endMs);
}
