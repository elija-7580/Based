// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { dayStart, type HomeItem, type HomeList } from "@based/brain/home";
import type { CalendarEvent } from "@based/brain/calendar";
import { narrowed, onAgendaDay } from "./agendaWindow.js";

export type WorkView = "agents" | "tasks" | "all" | "events";

// A filter must never bury an approval or an unanswered question.
export function workList(source: HomeList, view: WorkView, day?: number): HomeList {
  if (view === "all" && day === undefined) return source;
  const groups = source.groups.flatMap(g => {
    if (g.id === "needs") return [g];
    // Mail and ideas have no scheduled day. Keep them in the unfiltered inbox.
    if (g.id === "review") return day === undefined ? [g] : [];
    const items = g.items.filter(it => {
      if (view === "agents") return !!it.agent || !!it.runID;
      if (view === "tasks" && it.kind !== "due" && it.kind !== "more") return false;
      if (view === "events" && it.kind !== "event") return false;
      return day === undefined || onAgendaDay(it, day) || (view === "all" && it.group === "overdue");
    });
    // Nur von Aufgaben kann etwas fehlen.
    const left = view === "agents" || view === "events" ? { ...g, cut: undefined } : g;
    return items.length ? [narrowed(left, items, day)] : [];
  });
  const items = groups.flatMap(g => g.items);
  return { groups, items, waiting: items.filter(i => i.group === "needs" || i.group === "overdue").length };
}

/** Desktop agenda. Keep row identity and the navigation order aligned with the visible sections. */
export function agendaList(source: HomeList, day: number, now = Date.now()): HomeList {
  const at = dayStart(day);
  const today = at === dayStart(now);
  const id = today ? "today" : at === dayStart(now, 1) ? "tomorrow" : "week";
  const scheduled = source.items.filter(item => onAgendaDay(item, at));
  const events = scheduled.filter(item => item.kind === "event")
    .sort((a, b) => Number(!!b.allDay) - Number(!!a.allDay) || a.atMs - b.atMs);
  const tasks = scheduled.filter(item => item.kind === "due");
  const groups: HomeList["groups"] = [];
  if (events.length) groups.push({ id, label: "Schedule", items: events });
  if (tasks.length) {
    const cut = source.groups.find(g => g.id === id)?.cut;
    groups.push({ id, label: today ? "Due today" : "Due this day", items: tasks, ...(cut?.includes(at) ? { cut: [at] } : {}) });
  }
  const late = today && source.groups.find(g => g.id === "overdue");
  const overdue = late ? late.items.filter(item => item.kind === "due" && item.due && item.due.dueMs < at) : [];
  if (late && overdue.length) groups.push({ ...late, items: overdue });
  return { groups, items: groups.flatMap(g => g.items), waiting: overdue.length };
}

export const MORE_LATE = "more:overdue";
/** So viel Überfälliges steht da; der Rest klappt auf, sonst schiebt er den Tag aus dem Bild (#707). */
const LATE_SHOWN = 5;
export function foldOverdue(list: HomeList, open: boolean): HomeList {
  const late = list.groups.find(g => g.id === "overdue"), rest = (late?.items.length ?? 0) - LATE_SHOWN;
  // Eine Zeile zu verstecken, um eine andere hinzustellen, spart nichts.
  if (!late || rest < 2) return list;
  const more: HomeItem = { key: MORE_LATE, kind: "more", group: "overdue", atMs: 0, canDone: false,
    title: open ? "Show less" : `${rest}${late.cut?.length ? "+" : ""} more`, ...(open ? { expanded: true } : {}) };
  const groups = list.groups.map(g => g === late ? { ...g, items: [...(open ? g.items : g.items.slice(0, LATE_SHOWN)), more] } : g);
  return { ...list, groups, items: groups.flatMap(g => g.items) };
}

/** Keep elapsed, overlapping, multi-day and all-day events in the calendar, independent of work-list completion. */
export function daySchedule(events: readonly CalendarEvent[], day: number) {
  const end = dayStart(day, 1);
  return events.filter(e => e.startMs < end && (e.endMs > day || e.startMs >= day))
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.startMs - b.startMs);
}

export function workCounts(work: HomeList) {
  const bucket = (label: string, tone: string, ...groups: string[]) => {
    // Ein gescheiterter Lauf steht in der Liste unter „Finished“, ist aber nicht fertig geworden.
    const matches = work.items.filter(i => groups.includes(i.group) && i.card?.state !== "failed");
    return { label, tone, value: matches.length, more: work.groups.some(g => g.cut && groups.includes(g.id)), first: matches[0]?.key };
  };
  const overdue = bucket("Overdue", "attention", "overdue");
  return [
    bucket("Needs you", "attention", "needs"),
    // Überfälliges wartet auf keine Antwort. Eine eigene Zahl, und nur, wenn es etwas gibt.
    ...(overdue.value ? [overdue] : []),
    bucket("In progress", "running", "running", "queued"),
    bucket("Finished", "finished", "finished"),
  ];
}

/** A day without visible events isn't necessarily free. Never expose account errors or addresses here. */
export function calendarNotice(links: { loaded: boolean; loading: boolean; unreadable?: boolean; calendars: readonly { paused?: boolean; error?: string }[] },
  accounts: { loaded: boolean; syncing?: boolean; failed?: boolean; problems: readonly { pending?: boolean | undefined }[]; accounts: readonly unknown[] }) {
  const active = links.calendars.filter(c => !c.paused);
  if (links.unreadable || active.some(c => c.error) || accounts.failed || accounts.problems.some(p => !p.pending))
    return "Calendar sync incomplete";
  if (!links.loaded || links.loading || !accounts.loaded || accounts.syncing || accounts.problems.length)
    return "Loading calendars…";
  if (!active.length && !accounts.accounts.length) return links.calendars.length ? "Calendars paused" : "No calendar connected";
  return undefined;
}
