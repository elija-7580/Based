// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it, vi } from "vitest";
import { LOCAL_CALENDAR, type CalendarEvent } from "@based/brain/calendar";
import { createdID, droppedStart, isCreated, nudges, clock, gridDays, onDays, tooTight, between, deltaOf, deltaText, NO_DELTA, nudgeDelta, shiftBy, nudgeEvent, nudgeView, titleFor, firstVisibleMinute, adjacentStop, matchesEvent, eventKey, atMinutes, changeTime, dayEntries, nextDay, place, range, shift, shiftedEnd, weekDates } from "./planner.js";

const d = new Date(2028,1,29).getTime();
it("zeigt die Woche nur, wo jeder Tag lesbar bleibt", () => {
  expect(tooTight(640,7)).toBe(true);
  expect(tooTight(980,7)).toBe(false);
  expect(tooTight(640,5)).toBe(false);
});
const event = (a:number,b:number):CalendarEvent=>({id:String(a),title:"Talk",calendarID:LOCAL_CALENDAR.id,
  startMs:atMinutes(d,a),endMs:atMinutes(d,b),allDay:false,ref:"a"});
it("keeps civil dates at leap and month boundaries",()=>{
  expect(shift(d,"year",1)).toBe(new Date(2029,1,28).getTime());
  expect(shift(new Date(2028,0,31).getTime(),"month",1)).toBe(d);
  expect(range(d,"week",1,true).from).toBe(d);
  expect(new Date(range(d,"month",0).from).getDay()).toBe(0);
  expect(range(d,"week",1).to).toBe(nextDay(d,6));
  const march=weekDates(new Date(2026,2,27).getTime());
  expect(march.map(x=>new Date(x).getHours())).toEqual([0,0,0,0,0,0,0]);
});
it("allocates overlapping intervals once per day and clips overnight events",()=>{
  const data=[event(-30,60),event(30,90),event(60,120),event(120,180),event(1440,1500)];
  expect(dayEntries(data,d)).toHaveLength(4);
  expect(place(data,d).map(p=>[p.from,p.column,p.columns])).toEqual([[0,0,2],[30,1,2],[60,0,2],[120,0,1]]);
});
it("moves only a local occurrence, refuses locks, keeps whole dates",()=>{
  const e=event(300,360);
  expect(changeTime({...e,seriesID:"abc"},d,d+3600000)).toMatchObject({scope:"occurrence",fields:{title:"Talk"}});
  for(const item of [{...e,locked:true},{...e,calendarID:"external"}]) expect(()=>changeTime(item,d,d+100)).toThrow();
  const start=new Date(2026,2,29).getTime();
  expect(shiftedEnd({...event(0,2880),allDay:true},start)).toBe(nextDay(start,2));
});

it("shows collisions with hidden sources without counting free events or adjacent slots", async()=>{
  const {clashes,eventKey,swipeDays}=await import("./planner.js");
  const a=event(300,450),b=event(360,420),c=event(450,540);
  expect(clashes([c,b,a,{...event(390,500),free:true}])).toEqual(new Set([eventKey(a),eventKey(b)]));
  expect(clashes([{...event(0,1440),allDay:true},b,c])).toEqual(new Set());
  expect([swipeDays(90,10),swipeDays(-90,10),swipeDays(64,80),swipeDays(20,2)]).toEqual([-1,1,0,0]);
});

it("moves through every overlapping or all-day entry, stopping at either end",()=>{
  const rows = [event(10,30),event(12,20),event(14,40),event(50,60)];
  const stops=rows.map(eventKey);
  expect(adjacentStop(stops,undefined,-1)).toBe(stops[3]);
  expect(adjacentStop(stops,undefined,1)).toBe(stops[0]);
  expect(adjacentStop(stops,stops[2]!,1)).toBe(stops[3]);
  expect(adjacentStop(stops,stops[0]!,-1)).toBe(stops[0]);
  expect(adjacentStop([],undefined,-1)).toBeUndefined();
});
it("searches across meeting details and guests",()=>{
  const review = {...event(10,30),people:[{name:"Nora",email:"nora@example.org",organizer:false}],url:"https://meet.google.com/test"};
  expect(matchesEvent(review,"nora Meet.GOOGLE")).toBe(true);
  expect(matchesEvent(review,"talk example.org")).toBe(true);
  expect(matchesEvent(review,"nora finance")).toBe(false);
});

it("opens on the day's appointments at night and retains an ongoing night call", () => {
  const midnight = atMinutes(d, 5);
  const meetings = [event(540, 600), event(780, 850)];
  expect(firstVisibleMinute(midnight, true, meetings, 480)).toBe(465);
  expect(firstVisibleMinute(midnight, true, [...meetings, event(-15, 15)], 480)).toBe(0);
  expect(firstVisibleMinute(midnight, true, [{ ...event(0, 1440), allDay: true }], 480)).toBe(420);
  expect(firstVisibleMinute(atMinutes(d, 1380), true, meetings, 180)).toBe(735);
});

it("previews repeated quarter-hour moves and local date moves without changing the source", () => {
  const original = event(1430, 1490);
  const after = nudgeEvent(original, original.startMs, "ArrowDown")!;
  expect(after).toEqual({ startMs: atMinutes(d, 1445), endMs: atMinutes(d, 1505) });
  expect(nudgeEvent(original, after.startMs, "ArrowUp")).toMatchObject({ startMs: original.startMs });
  expect(nudgeEvent(original, original.startMs, "ArrowLeft")?.startMs).toBe(atMinutes(d, -10));
  expect(original.startMs).toBe(atMinutes(d, 1430));
  const day = new Date(2026, 2, 28).getTime();
  const holiday = { ...original, allDay: true, startMs: day, endMs: nextDay(day, 2) };
  expect(nudgeEvent(holiday, day, "ArrowDown")).toBeUndefined();
  expect(nudgeEvent(holiday, day, "ArrowRight")).toEqual({ startMs: nextDay(day), endMs: nextDay(day, 3) });
});
it("shows a chosen number of days or weeks and pages by that length",()=>{
  const tue=new Date(2026,11,22).getTime();
  expect(range(tue,"week",1,false,{days:3})).toEqual({from:tue,to:nextDay(tue,3)});
  expect(shift(tue,"week",1,{days:3})).toBe(nextDay(tue,3));
  const weeks=range(tue,"month",1,false,{weeks:2});
  expect(weeks).toEqual({from:nextDay(tue,-1),to:nextDay(tue,13)});
  expect(shift(tue,"month",-1,{weeks:2})).toBe(nextDay(tue,-14));
  expect(nudgeView(tue,"week",1,{days:3})).toBe(nextDay(tue,1));
  expect(nudgeView(tue,"month",-1)).toBe(nextDay(tue,-7));
  expect(titleFor("month",tue,weeks.from,weeks.to,2)).toBe("Dec 21, 2026 – Jan 3, 2027");
  expect(titleFor("month",tue,0,0)).toBe("December 2026");
});
it("moves a selection by whole days and wall-clock minutes, also across the clock change",()=>{
  // 28.3.2026 ist der Samstag vor der Umstellung auf Sommerzeit.
  const sat=new Date(2026,2,28).getTime();
  const talk={...event(0,60),startMs:atMinutes(sat,540),endMs:atMinutes(sat,600)};
  const trip={...talk,allDay:true,startMs:sat,endMs:nextDay(sat,2)};
  const by=deltaOf(talk,atMinutes(nextDay(sat),570));
  expect(by).toEqual({days:1,minutes:30});
  expect(shiftBy(talk,by)).toEqual({startMs:atMinutes(nextDay(sat),570),endMs:atMinutes(nextDay(sat),630)});
  expect(shiftBy(trip,by)).toEqual({startMs:nextDay(sat),endMs:nextDay(sat,3)});
  expect(deltaOf(trip,nextDay(sat,-3))).toEqual({days:-3,minutes:0});
});
it("steps and names the move of a selection",()=>{
  const day=nudgeDelta(NO_DELTA,"ArrowRight")!;
  expect(nudgeDelta(day,"ArrowUp")).toEqual({days:1,minutes:-15});
  expect(nudgeDelta(day,"x")).toBeUndefined();
  expect(deltaText({days:1,minutes:-30})).toBe("1 day later, 30 min earlier");
  expect(deltaText({days:-2,minutes:90})).toBe("2 days earlier, 1 h 30 min later");
});
it("selects a range in either direction",()=>{
  const list=[0,60,120,180].map(m=>event(m,m+30)), keys=list.map(eventKey);
  expect(between(list,keys[2],keys[0]!)).toEqual(keys.slice(0,3));
  expect(between(list,undefined,keys[1]!)).toEqual([keys[1]]);
  expect(between(list,"gone",keys[1]!)).toEqual([keys[1]]);
});
it("puts short events side by side when the hours are small",()=>{
  const list=[event(540,550),event(570,600)];
  expect(place(list,d).map(p=>p.columns)).toEqual([1,1]);
  expect(place(list,d,48).map(p=>p.columns)).toEqual([2,2]);
});

it("ausgeblendete Wochenenden: ihre Termine stehen nicht zur Auswahl, was in den Freitag reicht, schon", () => {
  const monday = new Date(2026, 11, 21).getTime(), at = (d: number, h: number) => new Date(2026, 11, d, h).getTime();
  const item = (title: string, startMs: number, endMs: number) => ({ id: title, title, startMs, endMs, allDay: false, calendar: "c" });
  const all = [item("Mon", at(21, 9), at(21, 10)), item("Trip", at(25, 9), at(27, 10)), item("Sat", at(26, 9), at(26, 10)), item("Sun", at(27, 9), at(27, 10))];
  const titles = (weekends: boolean, view: "week" | "month" = "week") => onDays(all, gridDays(monday, 7, view, weekends)).map((e) => e.title);
  expect(titles(false)).toEqual(["Mon", "Trip"]);
  expect(titles(true)).toEqual(["Mon", "Trip", "Sat", "Sun"]);
  expect(titles(false, "month")).toEqual(["Mon", "Trip", "Sat", "Sun"]);
  // Zwei Tage, beide am Wochenende: dann stehen sie da.
  expect(gridDays(new Date(2026, 11, 26).getTime(), 2, "week", false)).toHaveLength(2);
});

it("writes the time like the locale does, without a formatter per call",()=>{
  const locale=vi.spyOn(Date.prototype,"toLocaleTimeString");
  const times=[[0,0],[9,5],[12,0],[23,59]].map(([h,m])=>new Date(2026,11,25,h,m).getTime());
  expect(times.map(clock)).toEqual(["00:00","09:05","12:00","23:59"]);
  expect(locale).not.toHaveBeenCalled();
  locale.mockRestore();
  expect(times.map(clock)).toEqual(times.map(t=>new Date(t).toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit"})));
});

it("erkennt genau den angelegten Termin, nicht denselben Titel in einem anderen Kalender (E6-001)", () => {
  const made = { title: "Talk", startMs: atMinutes(d, 60), calendarID: "work", ...createdID("work", "Created “Talk” id: https://dav.test/work/a%20b.ics") };
  expect(made.id).toBe("https://dav.test/work/a%20b.ics");
  const there: CalendarEvent = { ...event(60, 120), calendarID: "work", id: "x", ref: "https://dav.test/work/a b.ics" };
  expect(isCreated(there, made)).toBe(true);
  expect(isCreated({ ...there, calendarID: LOCAL_CALENDAR.id }, made)).toBe(false);
  expect(isCreated({ ...there, ref: "https://dav.test/work/other.ics" }, made)).toBe(false);
  expect(createdID(LOCAL_CALENDAR.id, "abc")).toEqual({ id: "workspace:abc" });
  expect(createdID("work", undefined)).toEqual({});
});

it("ein über Mitternacht gezogener Termin bleibt am Griff (E6-004)", () => {
  const night = event(1380, 1500); // 23:00 bis 1:00
  // am Folgetag um 0:30 gegriffen (90 Minuten nach dem Beginn) und auf 2:30 abgelegt: beginnt um 1:00
  expect(droppedStart(night, nextDay(d), 150, 90)).toBe(atMinutes(nextDay(d), 60));
  expect(droppedStart(night, nextDay(d), 30, 90)).toBe(night.startMs);
  // am ersten Tag gegriffen und ganz nach oben gezogen: bleibt an diesem Tag
  expect(droppedStart(event(300, 360), d, 10, 30)).toBe(d);
});

it("⌘⌥← und → gelten nur, wo sich das Bild auch bewegt (E6-032)", () => {
  expect([nudges("week", true), nudges("week", false), nudges("week", false, { days: 3 }), nudges("month", false), nudges("month", false, { weeks: 2 }), nudges("day", true)]).toEqual([true, false, true, false, true, false]);
});
