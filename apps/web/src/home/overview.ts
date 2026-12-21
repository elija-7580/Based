// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { dayStart, type HomeList } from "@based/brain/home";
import type { CalendarEvent } from "@based/brain/calendar";
import { onAgendaDay } from "./agendaWindow.js";

export type WorkView = "agents" | "tasks" | "all" | "events";

// A filter must never bury an approval or an unanswered question.
export function workList(source: HomeList, view: WorkView, day?: number): HomeList {
  if (view === "all" && day === undefined) return source;
  const groups = source.groups.flatMap(g => {
    if (g.id === "needs") return [g];
    const items = g.items.filter(it => {
      if (view === "agents") return !!it.agent || !!it.runID;
      if (view === "tasks" && it.kind !== "due") return false;
      if (view === "events" && it.kind !== "event") return false;
      return day === undefined || onAgendaDay(it, day) || (view === "all" && it.group === "overdue");
    });
    return items.length ? [{ ...g, items }] : [];
  });
  const items = groups.flatMap(g => g.items);
  return { groups, items, waiting: items.filter(i => i.group === "needs" || i.group === "overdue").length };
}

/** Keep elapsed, overlapping, multi-day and all-day events in the calendar, independent of work-list completion. */
export function daySchedule(events: readonly CalendarEvent[], day: number) {
  const end = dayStart(day, 1);
  return events.filter(e => e.startMs < end && (e.endMs > day || e.startMs >= day))
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.startMs - b.startMs);
}

export function workCounts(work: HomeList) {
  const bucket = (label: string, tone: string, ...groups: string[]) => {
    const matches = work.items.filter(i => groups.includes(i.group));
    return { label, tone, value: matches.length, first: matches[0]?.key };
  };
  return [
    bucket("Needs you", "attention", "needs", "overdue"),
    bucket("In progress", "running", "running", "queued"),
    bucket("Finished", "finished", "finished"),
  ];
}
