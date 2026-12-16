// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Startseite: die Termine aus den verbundenen Kalendern (Google, iCloud …) für heute und die nächsten Tage, unter
// dem Überblick über Fälliges. Ohne verbundenen Kalender entfällt der Abschnitt ganz; verbunden wird unter
// Einstellungen → Connections. Gerechnet wird in @based/brain/calendar (agenda.ts), geholt in store.ts.
import { agenda, agendaSummary, type CalendarEvent } from "@based/brain/calendar";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useNow } from "../home/hooks.js";
import { calendarStore } from "./store.js";
import { inCalendar, type CalendarPick } from "./view.js";

/** So viele Zeilen zeigt die Startseite (der Rest steht als „+ n more“ darunter). */
const HOME_ROWS = 6;

/** `only`: ein Kalender (Kennung und Name) – dann stehen nur dessen Termine da (Leiste des Bereichs Calendar). */
export function Agenda({ rows = HOME_ROWS, testID = "home-agenda", only, selected, onPick, week }: { rows?: number; testID?: string; only?: CalendarPick; selected?: string | undefined; onPick?: ((e: CalendarEvent) => void) | undefined;
  /** Andere Woche (Kalender-Ansicht): ab diesem Tag, mit diesen Terminen statt der geladenen nächsten sieben Tage. */
  week?: { fromMs: number; events: CalendarEvent[]; loading?: boolean } | undefined } = {}) {
  const store = calendarStore();
  const s = useSyncExternalStore(store.subscribe, store.getState);
  const now = useNow(60_000);
  // Beim Öffnen der Startseite und danach mit der Uhr: der Speicher holt höchstens alle zehn Minuten neu.
  useEffect(() => { void store.refresh(); }, [store, now]);
  const source = week ? week.events : s.events;
  const a = useMemo(() => agenda(only === undefined ? source : source.filter((e) => inCalendar(e, only)), now, { maxRows: rows, ...(week ? { fromMs: week.fromMs } : {}) }), [source, now, rows, only, week]);
  if (!s.loaded || s.calendars.length + s.writable.length === 0) return null;
  const failed = s.calendars.filter((c) => c.error && c.fetchedAt === undefined);
  const waiting = s.loading && !s.writable.length && s.calendars.every((c) => c.fetchedAt === undefined);
  const several = s.calendars.length + s.writable.length > 1;
  return (
    <section className="home-agenda" aria-label="Calendar" data-testid={testID}>
      <div className="home-agenda-head">
        <span className="t-label">Calendar</span>
        <span className="t-meta" data-testid="agenda-summary">
          {week?.loading ? "Loading this week…" : week ? (a.empty ? "Nothing in your calendars this week" : `${a.days.reduce((n, d) => n + d.entries.length, 0)} events`) : waiting ? "Loading your calendars…" : s.calendars.length > 0 && failed.length === s.calendars.length && !s.writable.length ? "Your calendars could not be loaded. See Settings → Connections." : agendaSummary(a, now)}
        </span>
      </div>
      {a.days.map((d) => (
        <div key={d.startMs} className="home-agenda-day" data-testid="agenda-day">
          <span className="t-meta home-agenda-daylabel">{d.label}</span>
          <ul className="home-agenda-list">
            {d.entries.map((x) => (
              <li key={x.key} className="home-agenda-row" data-past={x.past ? "" : undefined} data-now={x.now ? "" : undefined}
                data-selected={selected !== undefined && selected === x.event.id ? "" : undefined} data-testid={x.event.ref ? "agenda-editable" : undefined}
                {...(onPick && x.event.ref ? { role: "button", tabIndex: -1, onClick: () => onPick(x.event), title: x.event.locked ? "Has guests or repeats: change it in your calendar app" : "Edit event (Enter)" } : {})}>
                <span className="t-data home-agenda-time">{x.time}</span>
                <span className="home-agenda-title">{x.event.taskID ? <span className="t-meta">Task · </span> : null}{x.event.title}</span>
                {several || x.event.location ? <span className="t-meta home-agenda-where">{[x.event.location, several ? x.event.calendar : undefined].filter(Boolean).join(" · ")}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {a.hidden ? <span className="t-meta" data-testid="agenda-more">+ {a.hidden} more this week</span> : null}
    </section>
  );
}
