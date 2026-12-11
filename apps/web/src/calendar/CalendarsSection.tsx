// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einstellungen → Connected accounts → Calendars: Kalender über ihre geheime iCalendar-Adresse verbinden (Google:
// „Secret address in iCal format“, iCloud: öffentlicher Kalender-Link, sonst jede .ics-Adresse). Nur lesen; die
// Adresse liegt verschlüsselt auf diesem Gerät und wird nach dem Speichern nicht mehr gezeigt. Die Termine stehen
// auf der Startseite (Agenda.tsx).
import { BasedButton, BasedField } from "@based/ui/astryx";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Group, Lines, Row, Value } from "../screens/settings/parts.js";
import { registerSettingsSection } from "../screens/settings/registry.js";
import { relative } from "../shell/format.js";
import { calendarStore, type CalendarInfo } from "./store.js";

const events = (n: number | undefined) => (n === undefined ? "" : `${n} ${n === 1 ? "event" : "events"} in the next 7 days`);

function status(c: CalendarInfo): string {
  if (c.error) return c.fetchedAt === undefined ? `Not loaded: ${c.error}` : `${events(c.events)} · last try failed: ${c.error}`;
  if (c.fetchedAt === undefined) return "Not loaded yet";
  return `${events(c.events)} · updated ${relative(new Date(c.fetchedAt))}`;
}

function CalendarsSection() {
  const store = calendarStore();
  const s = useSyncExternalStore(store.subscribe, store.getState);
  const [name, setName] = useState("");
  const [url, setURL] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => { void store.refresh(); }, [store]);

  const add = async () => {
    if (!url.trim() || busy) return;
    setBusy(true); setError(undefined); setMessage(undefined);
    try {
      const c = await store.add({ name, url });
      setName(""); setURL("");
      setMessage(`Connected ${c.name}. Its events show on Home.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const run = (f: () => Promise<unknown>) => {
    setBusy(true); setMessage(undefined);
    void f().catch((e: unknown) => setMessage(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };

  return (
    <Lines gap={4}>
      <Group>
        <Row label="Your calendars" hint="Based reads your calendars and shows today's events on Home. It never changes them. Links are stored encrypted on this device and are not synced.">
          {s.calendars.length ? <BasedButton label={s.loading ? "Updating…" : "Update now"} variant="ghost" disabled={busy || s.loading} onClick={() => run(() => store.refresh(true))} /> : null}
        </Row>
        {s.loaded && s.calendars.length === 0 ? <Row label="No calendars yet" hint="Add your Google or iCloud calendar below." /> : null}
        {s.calendars.map((c) => (
          <Row key={c.id} label={c.name} hint={`${c.host} · ${status(c)}`}>
            <BasedButton label="Remove" ariaLabel={`Remove ${c.name}`} variant="ghost" disabled={busy} onClick={() => run(() => store.remove(c.id))} />
          </Row>
        ))}
        {message ? <Value testID="calendar-message">{message}</Value> : null}
      </Group>
      <Group>
        <Row label="Add a calendar" hint="Google Calendar: Settings → your calendar → Integrate calendar → “Secret address in iCal format”. iCloud: Calendar app → share the calendar as “Public Calendar” and copy its link. Any other .ics link works too." />
        <BasedField label="Calendar link" type="url" value={url} onChange={(v) => { setURL(v); setError(undefined); }} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" autoComplete="off" {...(error ? { error } : {})} onEnter={() => void add()} />
        <BasedField label="Name" value={name} onChange={setName} placeholder="Optional, for example Work" onEnter={() => void add()} />
        <Lines gap={0}>
          <BasedButton label={busy ? "Connecting…" : "Connect calendar"} variant="primary" disabled={busy || !url.trim()} onClick={() => void add()} />
        </Lines>
      </Group>
    </Lines>
  );
}

registerSettingsSection({ id: "calendars", page: "my-connections", title: "Calendars", order: 10, component: CalendarsSection, provides: ["Connected accounts"],
  keywords: ["Calendar", "Google Calendar", "iCloud", "iCal", "ics", "webcal", "Events", "Meetings", "Agenda"] });
