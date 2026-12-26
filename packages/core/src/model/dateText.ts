// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Datum als Text wie `date.toLocaleDateString("en-GB", …)`, nur ohne für jeden Aufruf ein neues Format zu bauen (rund
// 0,14 ms; in Listen kam das je Zeile und je Rollschritt zusammen). Gerechnet wird mit den örtlichen Feldern des
// Datums in UTC: so bleibt das gemerkte Format richtig, auch wenn das Gerät die Zeitzone wechselt.
type DateTextOptions = Omit<Intl.DateTimeFormatOptions, "timeZone" | "timeZoneName">;

const formats = new Map<string, Intl.DateTimeFormat>();

export function dateText(date: Date | number, options: DateTextOptions): string {
  const d = typeof date === "number" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "Invalid Date";
  const key = JSON.stringify(options);
  let format = formats.get(key);
  if (!format) formats.set(key, format = new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }));
  return format.format(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()));
}
