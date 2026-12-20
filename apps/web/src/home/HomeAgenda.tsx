// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useState } from "react";
import { BasedButton, BasedLinkRow } from "@based/ui/astryx";
import { dayStart, type HomeList } from "@based/brain/home";
import type { CalendarEvent } from "@based/brain/calendar";
import { daySchedule } from "./overview.js";
import { onAgendaDay } from "./agendaWindow.js";
import { Icon } from "../icons.js";
import { commandVisible } from "../shell/beta.js";
import type { Route } from "../shell/router.js";
import type { CallListItem } from "../worker/calls.js";
import type { ShellState, StoreClient } from "../worker/client.js";

export function HomeAgenda({ lastMeeting, client, state, onNavigate, day, onDay, all, now, events }: {
  lastMeeting: boolean; client: StoreClient; state: ShellState; onNavigate: (route: Route) => void;
  events: readonly CalendarEvent[]; day: number | undefined; onDay: (day: number | undefined) => void; all: HomeList; now: number;
}) {
  const [recent, setRecent] = useState<CallListItem>();
  useEffect(() => {
    if (!lastMeeting || !state.ready || !commandVisible("calls")) return;
    let live = true;
    client.calls<CallListItem[]>({ op: "list" }).then((items) => {
      if (live) setRecent(items.find((it) => it.kind === "meeting"));
    }, () => { if (live) setRecent(undefined); });
    return () => { live = false; };
  }, [lastMeeting, client, state.ready, state.outline, state.titles]);
  return <section className="home-agenda" aria-label="Agenda" data-testid="home-agenda">
    <header className="home-agenda-head">
      <h2 className="t-section">Agenda</h2>
      {day !== undefined ? <BasedButton label="All days" variant="ghost" onClick={() => onDay(undefined)} /> : null}
      <nav aria-label="Agenda shortcuts">
        {commandVisible("tasks") ? <BasedButton label="Tasks" variant="ghost" onClick={() => onNavigate({ name: "tasks" })} /> : null}
        {commandVisible("calendar") ? <BasedButton label="Calendar" variant="ghost" onClick={() => onNavigate({ name: "calendar" })} /> : null}
        {commandVisible("calls") ? <BasedButton label="Meetings" variant="ghost" onClick={() => onNavigate({ name: "meetings" })} /> : null}
      </nav>
    </header>
    <ol className="agenda-strip" aria-label="Next seven days">
      {Array.from({ length: 7 }, (_, i) => {
        const at = dayStart(now, i);
        const date = new Date(at);
        const label = date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
        const appointments = daySchedule(events, at).length;
        const tasks = all.items.filter(item => item.kind === "due" && onAgendaDay(item, at)).length;
        const count = tasks + appointments;
        const active = at === day;
        return <li key={at} data-today={i === 0 ? "" : undefined} data-active={active ? "" : undefined}>
          <span className="t-meta" aria-hidden="true">{i === 0 ? "Today" : date.toLocaleDateString("en-GB", { weekday: "short" })}</span>
          <BasedButton label={String(date.getDate())} variant={active ? "primary" : "ghost"}
            ariaLabel={(active ? "Show all days, selected " : "Show ") + label + ", " + count + " scheduled"}
            onClick={() => onDay(active ? undefined : at)} />
          <span className="agenda-dots" title={appointments + " events · " + tasks + " tasks"} aria-hidden="true">
            <i style={{ width: Math.min(100, count * 16) + "%" }} />
          </span>
        </li>;
      })}
    </ol>
    {lastMeeting && recent && day === undefined ? <BasedLinkRow label={recent.title} meta="Last meeting" icon={<Icon name="phone" size={16} />} testID="home-last-meeting"
      onClick={() => onNavigate({ name: "call", id: recent.id })} /> : null}
  </section>;
}
