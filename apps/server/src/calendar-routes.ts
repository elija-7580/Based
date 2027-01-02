// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender-Abos für die Startseite: Der Browser darf fremde .ics-Adressen nicht selbst lesen (CORS), also holt der
// eigene Server sie. Nur der Besitzer, nur https, nie ins eigene Netz (`fetchRemote`: Weiterleitungen einzeln
// geprüft, Größe und Zeit begrenzt). Der Server merkt sich keinen Inhalt und schreibt die Adresse nicht
// ins Protokoll – sie ist bei Google und iCloud das Geheimnis. Für alle Geräte abgelegte Links (shared-accounts.ts)
// holt die App über ihre Kennung ab, die Adresse bleibt am Server. Das gilt wie `/connections/v1` nur für die
// Besitzeranmeldung; der Abruf mit Adresse steht jedem offen, der den Arbeitsbereich verwaltet.
import type { LookupFunction } from "node:net";
import { fetchRemote, UploadError } from "./board-files.js";
import { error, type Caller, type Router } from "./router.js";

/** Größter Kalender (8 MiB: mehrere Jahre mit vielen Terminen). */
export const CALENDAR_MAX_BYTES = 8 << 20;

export class CalendarFetchError extends Error { constructor(readonly status: number, message: string) { super(message); } }
export interface CalendarFetchOptions { lookup?: LookupFunction; allowHttp?: boolean }

/** Den Text hinter einem Kalender-Link holen; wirft `CalendarFetchError` mit einem Satz für Menschen. */
export async function fetchCalendar(link: string, opts: CalendarFetchOptions = {}): Promise<string> {
  const address = link.trim().replace(/^webcals?:\/\//i, "https://");
  if (!/^https:\/\//i.test(address) && !(opts.allowHttp && /^http:\/\//i.test(address))) throw new CalendarFetchError(400, "calendar links must start with https:// or webcal://");
  let got: Awaited<ReturnType<typeof fetchRemote>>;
  try { got = await fetchRemote(address, CALENDAR_MAX_BYTES, 20_000, opts.lookup); }
  catch (e) { throw e instanceof UploadError ? new CalendarFetchError(502, e.message.replace("the file is larger", "the calendar is larger")) : e; }
  const text = got.bytes.toString("utf8");
  if (!/^\s*BEGIN:VCALENDAR/i.test(text.replace(/^\uFEFF/, ""))) throw new CalendarFetchError(422, "that link did not return a calendar");
  return text;
}

export interface CalendarRouteOptions extends CalendarFetchOptions {
  shared?: { calendarURL(id: string): string | undefined };
  /** Gehören die am Server gespeicherten Verbindungen zu dieser Anmeldung? Ohne Angabe: nein. */
  ownsConnections?: (caller: Caller<unknown> | undefined) => boolean;
}

export function registerCalendarRoutes(router: Router, opts: CalendarRouteOptions = {}) {
  router.add("POST", "/local/calendar/fetch", async ({ caller, body }) => {
    let url: unknown, id: unknown;
    try { ({ url, id } = JSON.parse(body.toString("utf8")) as { url?: unknown; id?: unknown }); } catch { return error("JSON body {url}", 400); }
    if (typeof id === "string") {
      if (!opts.ownsConnections?.(caller)) return error("This connection belongs to another account", 403);
      url = opts.shared?.calendarURL(id);
      if (url === undefined) return error("this calendar is no longer on the server", 404);
    }
    if (typeof url !== "string" || !url.trim()) return error("JSON body {url}", 400);
    try {
      return { status: 200, text: await fetchCalendar(url, opts) };
    } catch (e) {
      if (e instanceof CalendarFetchError) return error(e.message, e.status);
      throw e;
    }
  });
}
