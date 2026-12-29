// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useMemo, useState } from "react";
import { BasedButton, BasedLinkRow } from "@based/ui/astryx";
import { dayStart, dayText, type HomeList } from "@based/brain/home";
import type { CalendarEvent } from "@based/brain/calendar";
import { daySchedule } from "./overview.js";
import { onAgendaDay } from "./agendaWindow.js";
import { Icon } from "../icons.js";
import { commandVisible } from "../shell/beta.js";
import type { Route } from "../shell/router.js";
import type { CallListItem } from "../worker/calls.js";
import type { ShellState, StoreClient } from "../worker/client.js";

export function HomeAgenda({ lastMeeting, client, state, onNavigate, day, onDay, all, now, events, notice }: {
  lastMeeting: boolean; client: StoreClient; state: ShellState; onNavigate: (route: Route) => void;
  notice?: string | undefined;
  events: readonly CalendarEvent[]; day: number | undefined; onDay: (day: number | undefined) => void; all: HomeList; now: number;
}) {
  const lang = document.documentElement.lang || navigator.language || "en";
  const dates = useMemo(() => new Intl.DateTimeFormat(lang, { weekday: "short", day: "numeric", month: "short" }), [lang]);
  const weekdays = useMemo(() => new Intl.DateTimeFormat(lang, { weekday: "short" }), [lang]);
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
      <h2 className="t-heading">Agenda</h2>
      <nav aria-label="Agenda shortcuts">
        {commandVisible("calendar") ? <BasedButton label="Calendar" variant="ghost" onClick={() => onNavigate({ name: "calendar" })} /> : null}
        {day !== undefined ? <BasedButton label="All days" variant="ghost" onClick={() => onDay(undefined)} />
          : commandVisible("calls") ? <BasedButton label="Meetings" variant="ghost" onClick={() => onNavigate({ name: "meetings" })} /> : null}
      </nav>
    </header>
    <div className="agenda-date t-meta">
      <span>{dates.format(day ?? now)}</span>
      {notice && <span role="status">{notice}</span>}
    </div>
    <ol className="agenda-strip" aria-label="Next seven days" data-chosen={Array.from({ length: 7 }, (_, i) => dayStart(now, i)).includes(day ?? NaN) ? "" : undefined}>
      {Array.from({ length: 7 }, (_, i) => {
        const at = dayStart(now, i);
        const date = new Date(at);
        const label = dayText(at, "long");
        const appointments = daySchedule(events, at).length;
        const tasks = all.items.filter(item => item.kind === "due" && onAgendaDay(item, at)).length;
        const count = tasks + appointments;
        const active = at === day;
        return <li key={at} data-today={i === 0 ? "" : undefined} data-active={active ? "" : undefined}>
          <span className="t-meta" aria-hidden="true" data-short={weekdays.format(date).slice(0, 2)}>{i === 0 ? "Today" : weekdays.format(date)}</span>
          <BasedButton label={String(date.getDate())} variant={active ? "primary" : "ghost"}
            ariaLabel={(active ? "Show all days, selected " : "Show ") + label + ", " + count + (all.groups.some(g => g.cut?.includes(at)) ? "+" : "") + " scheduled"}
            onClick={() => onDay(active ? undefined : at)} />
        </li>;
      })}
    </ol>
    {lastMeeting && recent && day === undefined ? <BasedLinkRow label={recent.title} meta="Last meeting" icon={<Icon name="phone" size={16} />} testID="home-last-meeting"
      onClick={() => onNavigate({ name: "call", id: recent.id })} /> : null}
  </section>;
}
