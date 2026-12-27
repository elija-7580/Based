// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erinnerung vor Terminen, überall in der App: ein Hinweis unten, solange Based zu sehen ist, sonst ein Hinweis des
// Systems (wenn erlaubt). Ausgeschaltet (Standard) lädt und rechnet hier nichts. Was fällig ist, bestimmt reminders.ts.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { deviceZone, LOCAL_CALENDAR, type CalendarEvent } from "@based/brain/calendar";
import { derivedID } from "@based/core";
import { BasedButton, BasedToast } from "@based/ui/astryx";
import type { StoreClient } from "../worker/client.js";
import { calendarRemind, hiddenCalendarIDs } from "../shell/storage.js";
import { calendarStore } from "./store.js";
import { caldavStore } from "./caldavStore.js";
import { eventKey } from "./planner.js";
import { dueReminders, LONGEST_REMIND_MINUTES, reminderText } from "./reminders.js";

const TICK = 20_000;
const RELOAD = 5 * 60_000;
const STAY = 30_000;

/** `localOnly`: die Erinnerung des Geräts ist aus, dann zählen nur Based-Termine mit eigener Zeit; verbundene Kalender werden dafür nicht geladen. */
async function upcoming(client: StoreClient, fromMs: number, toMs: number, localOnly: boolean): Promise<CalendarEvent[]> {
  const store = calendarStore(), dav = caldavStore();
  const parts = await Promise.allSettled([
    client.agents<CalendarEvent[]>({ op: "calendarRange", fromMs, toMs, zone: deviceZone() }),
    ...(localOnly ? [] : [
      store.eventsBetween(fromMs, toMs).then((rows) => rows.filter((e) => e.calendarID !== LOCAL_CALENDAR.id)),
      dav.load().then(() => (dav.getState().accounts.length ? dav.eventsBetween(fromMs, toMs) : [])),
    ]),
  ]);
  const hidden = hiddenCalendarIDs.get();
  const map = new Map<string, CalendarEvent>();
  for (const part of parts) if (part.status === "fulfilled" && Array.isArray(part.value)) {
    for (const e of part.value) if (!e.calendarID || !hidden.includes(derivedID("visible-calendar", e.calendarID))) map.set(eventKey(e), e);
  }
  return [...map.values()];
}

export function EventReminders({ client, enabled, onOpen }: { client: StoreClient; enabled: boolean; onOpen: (event: CalendarEvent) => void }) {
  const lead = useSyncExternalStore(calendarRemind.subscribe, calendarRemind.get);
  // Beginnen zwei Termine zugleich, kommen ihre Hinweise nacheinander; vorher überschrieb der zweite den ersten.
  const [queue, setQueue] = useState<{ event: CalendarEvent; title: string; body: string }[]>([]);
  const shown = queue[0];
  const next = () => setQueue((q) => q.slice(1));
  // Ein neuer oder verschobener Based-Termin zählt sofort, nicht erst beim nächsten Nachladen.
  const revision = useSyncExternalStore(client.subscribe, () => client.getState().agents?.workspaceCalendarRevision);
  const stale = useRef(false);
  useEffect(() => { stale.current = true; }, [revision]);
  const open = useRef(onOpen);
  open.current = onOpen;
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let events: CalendarEvent[] = [];
    let loadedAt = 0;
    let since = Date.now() - TICK;
    const fired = new Set<string>();
    const tick = async () => {
      const now = Date.now();
      if (stale.current || now - loadedAt >= RELOAD) {
        stale.current = false;
        loadedAt = now;
        events = await upcoming(client, now - 60_000, now + Math.max(lead, LONGEST_REMIND_MINUTES) * 60_000 + RELOAD + 2 * TICK, lead < 0).catch(() => events);
        if (!live) return;
      }
      const due = dueReminders(events, lead, since, now, fired);
      since = now;
      for (const event of due) {
        fired.add(eventKey(event));
        const text = reminderText(event, now);
        const show = () => setQueue((q) => [...q, { event, ...text }]);
        if (!globalThis.document?.hidden) { show(); continue; }
        if (typeof Notification === "undefined" || Notification.permission !== "granted") { show(); continue; }
        try {
          const alert = new Notification(text.title, { body: text.body, tag: "based-event-" + eventKey(event) });
          alert.onclick = () => { globalThis.focus?.(); open.current(event); alert.close(); };
        } catch {
          // manche Umgebungen erlauben Hinweise nur aus einem Service Worker: dann steht der Hinweis in der App
          show();
        }
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), TICK);
    return () => { live = false; clearInterval(timer); };
  }, [client, enabled, lead]);
  // Länger als ein gewöhnlicher Hinweis (4 s): eine Erinnerung soll man nicht verpassen, nur weil man gerade tippt.
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(next, STAY);
    return () => clearTimeout(timer);
  }, [shown]);
  return <BasedToast open={!!shown} testID="event-reminder"
    action={shown ? <BasedButton label="Open" variant="ghost" onClick={() => { open.current(shown.event); next(); }} /> : undefined}>
    {shown ? shown.title + " · " + shown.body : ""}
  </BasedToast>;
}
