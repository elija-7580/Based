// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Calendar“ (Elija 11.12.2026: Aufbau wie Macro, ein Eintrag je Bereich in der Leiste): die Termine aller
// verbundenen Kalender für heute und die nächsten Tage, ungekürzt. Dieselbe Liste wie auf der Startseite
// (Agenda.tsx); verbunden wird unter Einstellungen → Connected accounts.
import { useEffect, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedEmpty, BasedNavRow } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { AreaSection, AreaSidebar } from "../shell/areaSidebar.js";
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
  // Leiste des Bereichs: alle Kalender oder einer davon. Ein entfernter Kalender fällt zurück auf „alle“.
  const [picked, setPicked] = useState<string | undefined>();
  const only = s.calendars.find((c) => c.id === picked);
  const settings = () => onNavigate({ name: "settings", page: "my-connections" });
  return (
    <div className="content" data-testid="calendar-screen">
      <AreaSidebar label="Calendar">
        <AreaSection label="Calendars">
          <BasedNavRow label="All calendars" icon={<Icon name="calendar" size={16} />} current={!only} onClick={() => setPicked(undefined)} testID="calendar-all" />
          {s.calendars.map((c) => (
            <BasedNavRow key={c.id} label={c.name} icon={<Icon name="calendar" size={16} />} count={c.events} current={only?.id === c.id} onClick={() => setPicked(c.id)} />
          ))}
        </AreaSection>
        <AreaSection label="Accounts">
          <BasedNavRow label={count === 0 ? "Connect a calendar" : "Manage calendars"} icon={<Icon name={count === 0 ? "plus" : "settings"} size={16} />} onClick={settings} />
        </AreaSection>
      </AreaSidebar>
      <div className="column">
        <header className="trash-head">
          <div className="trash-title">
            <h1 className="t-heading">Calendar</h1>
            <p className="t-meta" data-head-count="" data-testid="calendar-count">{!s.loaded ? "" : count === 0 ? "No calendars connected" : count === 1 ? "1 calendar · next 7 days" : `${count} calendars · next 7 days`}</p>
          </div>
          <BasedButton label={count === 0 ? "Connect a calendar" : "Manage calendars"} variant={count === 0 ? "primary" : "secondary"} onClick={settings} />
        </header>
        {s.loaded && count === 0 ? (
          <BasedEmpty icon={<Icon name="calendar" />} title="No calendars connected" description="Connect Google, iCloud or any calendar with its iCalendar link. Your events show here and on Home, and agents can read them." testID="calendar-empty" />
        ) : (
          <Agenda rows={ALL_ROWS} testID="calendar-agenda" {...(only ? { only: only.name } : {})} />
        )}
      </div>
    </div>
  );
}
