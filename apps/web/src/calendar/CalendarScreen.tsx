// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Calendar“ (Elija 11.12.2026: Aufbau wie Macro, ein Eintrag je Bereich in der Leiste): die Termine aller
// verbundenen Kalender für heute und die nächsten Tage, ungekürzt. Dieselbe Liste wie auf der Startseite
// (Agenda.tsx); verbunden wird unter Einstellungen → Connected accounts.
import { useEffect, useSyncExternalStore } from "react";
import { BasedButton, BasedEmpty } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import { Agenda } from "./Agenda.js";
import { calendarStore } from "./store.js";

/** Mehr Termine hat keine Woche; die Liste rollt. */
const ALL_ROWS = 500;

export function CalendarScreen({ onNavigate }: { onNavigate: (r: Route) => void }) {
  const store = calendarStore();
  const s = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => { void store.refresh(); }, [store]);
  const count = s.calendars.length;
  return (
    <div className="content" data-testid="calendar-screen">
      <div className="column">
        <header className="trash-head">
          <div className="trash-title">
            <h1 className="t-heading">Calendar</h1>
            <p className="t-meta" data-head-count="" data-testid="calendar-count">{!s.loaded ? "" : count === 0 ? "No calendars connected" : count === 1 ? "1 calendar · next 7 days" : `${count} calendars · next 7 days`}</p>
          </div>
          <BasedButton label={count === 0 ? "Connect a calendar" : "Manage calendars"} variant={count === 0 ? "primary" : "secondary"} onClick={() => onNavigate({ name: "settings", page: "my-connections" })} />
        </header>
        {s.loaded && count === 0 ? (
          <BasedEmpty icon={<Icon name="calendar" />} title="No calendars connected" description="Connect Google, iCloud or any calendar with its iCalendar link. Your events show here and on Home, and agents can read them." testID="calendar-empty" />
        ) : (
          <Agenda rows={ALL_ROWS} testID="calendar-agenda" />
        )}
      </div>
    </div>
  );
}
