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
import "./desktopAgenda.css";

export function HomeAgenda({ lastMeeting, client, state, onNavigate, day, onDay, all, now, events, notice, desktop, allWork, onAllWork }: {
  desktop?: boolean; allWork?: boolean; onAllWork?: () => void;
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
  const selected = desktop ? (allWork ? undefined : day ?? dayStart(now)) : day;
  const heading = desktop && selected === dayStart(now) ? "Today" : "Agenda";
  const days = Array.from({ length: 7 }, (_, i) => dayStart(now, i));
  return <section className="home-agenda" data-agenda-view={desktop ? (allWork ? "work" : "day") : undefined} aria-label="Agenda" data-testid="home-agenda">
    <header className="home-agenda-head">
      <h2 className="t-heading">{heading}</h2>
      <nav aria-label="Agenda shortcuts">
        {commandVisible("calendar") ? <BasedButton label="Calendar" variant="ghost" onClick={() => onNavigate({ name: "calendar" })} /> : null}
        {!desktop && day !== undefined ? <BasedButton label="All days" variant="ghost" onClick={() => onDay(undefined)} />
          : commandVisible("calls") ? <BasedButton label="Meetings" variant="ghost" onClick={() => onNavigate({ name: "meetings" })} /> : null}
      </nav>
    </header>
    <div className="agenda-date t-meta">
      <span>{dates.format(selected ?? now)}</span>
      {desktop && onAllWork && <BasedButton label={allWork ? "Today" : "All work"} variant="ghost"
        onClick={allWork ? () => onDay(undefined) : onAllWork} />}
      {notice && <span role="status">{notice}</span>}
    </div>
    <ol className="agenda-strip" aria-label="Next seven days" data-chosen={days.includes(selected ?? NaN) ? "" : undefined}>
      {days.map((at, i) => {
        const date = new Date(at);
        const label = dayText(at, "long");
        // Desktop counts just what can be opened here, excluding elapsed or snoozed appointments.
        const count = desktop ? all.items.filter(item => onAgendaDay(item, at)).length
          : daySchedule(events, at).length + all.items.filter(item => item.kind === "due" && onAgendaDay(item, at)).length;
        const active = at === selected;
        const action = !active ? "Show " : !desktop ? "Show all days, selected " : i === 0 ? "Selected " : "Show today, selected ";
        return <li key={at} data-today={i === 0 ? "" : undefined} data-active={active ? "" : undefined}>
          <span className="t-meta" aria-hidden="true" data-short={weekdays.format(date).slice(0, 2)}>{i === 0 ? "Today" : weekdays.format(date)}</span>
          <BasedButton label={String(date.getDate())} variant={active ? "primary" : "ghost"}
            ariaLabel={action + label + ", " + count + (all.groups.some(g => g.cut?.includes(at)) ? "+" : "") + " scheduled"}
            onClick={() => onDay(active || (desktop && i === 0) ? undefined : at)} />
        </li>;
      })}
    </ol>
    {lastMeeting && recent && day === undefined && (!desktop || allWork) ? <BasedLinkRow label={recent.title} meta="Last meeting" icon={<Icon name="phone" size={16} />} testID="home-last-meeting"
      onClick={() => onNavigate({ name: "call", id: recent.id })} /> : null}
  </section>;
}
