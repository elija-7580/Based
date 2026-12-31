// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// `calendar_events` für Läufe am Server: Termine aus den Kalender-Links, die am Server liegen (shared-accounts.ts).
// In der App liest dasselbe Werkzeug die Links des Geräts (apps/web/src/calendar/store.ts).
import { AgentStore, type ToolHost } from "@based/brain";
import { calendarToolHost, openCalendar, zoneKnown, type ICSCalendar } from "@based/brain/calendar";
import type { WorkspaceStore } from "@based/core";
import { fetchCalendar, type CalendarFetchOptions } from "./calendar-routes.js";
import type { SharedAccounts } from "./shared-accounts.js";

const FRESH_MS = 5 * 60_000;

export function sharedCalendarTools(store: WorkspaceStore, shared: SharedAccounts, opts: CalendarFetchOptions & { now?: () => number } = {}): ToolHost {
  const now = opts.now ?? Date.now;
  const cache = new Map<string, { url: string; at: number; text: string; ics: ICSCalendar }>();
  const active = () => shared.calendars().filter((c) => !c.paused);
  // Der Server läuft in UTC: es gilt die Zone des Geräts, das den Kalender abgelegt hat, sonst die der neuesten Routine.
  const zone = () => [...active().map((c) => c.zone), ...new AgentStore(store).schedules().map((s) => s.data.timeZone)].find((z) => z && zoneKnown(z));
  const load = async (id: string) => {
    const url = shared.calendarURL(id);
    if (!url) throw new Error("a calendar is no longer on the server");
    const hit = cache.get(id);
    if (hit && hit.url === url && now() - hit.at < FRESH_MS) return hit.ics;
    const text = await fetchCalendar(url, opts);
    // Einmal zerlegen, auch wenn der Kalender nach fünf Minuten unverändert wiederkommt.
    const ics = hit?.text === text ? hit.ics : openCalendar(text);
    cache.set(id, { url, at: now(), text, ics });
    return ics;
  };
  const host = calendarToolHost({
    calendars: async () => active().map((c) => c.name),
    events: async (fromMs, toMs) => {
      const viewer = zone();
      const sources = active();
      const got = await Promise.allSettled(sources.map(async (c) =>
        (await load(c.id)).events({ fromMs, toMs, ...(viewer ? { zone: viewer } : {}) }).map((e) => ({ ...e, calendar: c.name }))));
      // Ein fehlender Kalender darf nicht wie ein freier Tag aussehen.
      return {
        events: got.flatMap((r) => r.status === "fulfilled" ? r.value : []),
        unavailable: got.flatMap((r, i) => r.status === "rejected" ? [sources[i]!.name] : []),
      };
    },
  }, now, zone);
  return { get specs() { return active().length ? host.specs : []; }, isWrite: () => false, call: (name, input, signal) => host.call(name, input, signal) };
}
