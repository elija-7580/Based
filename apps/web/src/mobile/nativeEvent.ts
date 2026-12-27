// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Termin als Blatt der iPhone-App: erst lesen (wann, wo, mit wem, beitreten), „Edit“ macht daraus das Formular.
// Geprüft und gespeichert wird in calendar/EventDialog.tsx, hier steht nur, was zu sehen ist.
import type { CalendarEvent } from "@based/brain/calendar";
import { openExternal } from "../desktop.js";
import { dayNames, repeatLabel, zoneOptions, type Choice, type RepeatDraft } from "../calendar/EventTiming.js";
import { applyDuration, displayZone, eventURL, meetingLink, weekday, type TimeDraft } from "../calendar/eventTime.js";
import { when } from "../calendar/planner.js";
import type { NativeForm, NativeItem } from "./nativeForm.js";
import type { NativeChoice } from "./nativeScreens.js";

const some = <T,>(...items: (T | false | undefined | "" | null)[]) => items.filter((x): x is T => !!x);
export const matching = (items: readonly Choice[], words: string, chosen: string, limit = 60): NativeChoice[] => {
  const all = words.toLowerCase().trim().split(/\s+/);
  return items.filter((it) => all.every((w) => it.label.toLowerCase().includes(w))).slice(0, limit).map((it) => ({ ...it, ...(it.id === chosen ? { on: true } : {}) }));
};

/** Ein Termin zum Lesen. `press` öffnet, was dahinter liegt; `edit`, `delete` und `notes` gehören dem Aufrufer. */
export function eventDetails(event: CalendarEvent, can: { edit?: boolean; remove?: string; notes?: boolean; busy?: boolean; error?: string }) {
  const meeting = meetingLink(event.url, event.location, event.notes), url = eventURL(event.url?.trim() ?? "");
  const place = event.location?.trim() ?? "", away = meetingLink(place) ?? eventURL(place);
  const form: NativeForm = {
    id: "event:" + event.id, title: "Event", half: true, close: "Close",
    lead: { title: event.title, lines: some(when(event), event.recurrence && repeatLabel(event.recurrence), event.calendar + " · " + (event.free ? "Free" : "Busy")) },
    sections: ([
      { id: "links", items: some<NativeItem>(
        meeting && { kind: "button", id: "join", label: "Join " + meeting.name, symbol: "video", role: "primary" },
        url && url.href !== meeting?.url.href && { kind: "button", id: "link", label: "Open " + url.hostname, symbol: "safari" },
        can.notes && { kind: "button", id: "notes", label: "Meeting notes", symbol: "note.text" }) },
      { id: "place", items: some<NativeItem>(place && { kind: "info", id: "place", label: "Location", value: place, symbol: "mappin.and.ellipse", ...(away ? {} : { link: true as const }) }) },
      { id: "guests", title: "Guests", items: (event.people ?? []).map((p, i): NativeItem => ({ kind: "info", id: "guest" + i, label: p.name || p.email, ...(p.name && p.email ? { detail: p.email } : {}), ...(p.organizer ? { value: "Organizer" } : {}) })) },
      { id: "notes", title: "Notes", items: some<NativeItem>(event.notes?.trim() && { kind: "info", id: "text", label: "", value: event.notes.trim() }) },
      { id: "end", ...(can.edit ? {} : { note: event.locked ? "Edit guests or repeats in the original calendar app." : "This calendar can only be read." }),
        items: some<NativeItem>(can.remove && { kind: "button", id: "delete", label: can.remove, role: "danger" }) },
    ] satisfies NativeForm["sections"]).filter((s) => s.items.length || "note" in s),
    ...(can.edit ? { save: { label: "Edit" } } : {}), ...(can.busy ? { busy: true as const } : {}), ...(can.error ? { error: can.error } : {}),
  };
  const press = async (id: string) => {
    const to = id === "join" ? meeting?.url.href : id === "link" ? url?.href : id === "place" ? "https://maps.apple.com/?q=" + encodeURIComponent(place) : undefined;
    if (to) await openExternal(to);
  };
  return { form, press };
}

export interface EventValues {
  title: string; time: TimeDraft; repeat: RepeatDraft; location: string; url: string; notes: string;
}
export interface EventSheet extends EventValues {
  id: string; name: string; save: string; disabled: boolean; busy: boolean; dirty: boolean; error: string; wrongTime?: string; localTime?: string | undefined;
  /** Menüs wie Calendar, Show as, Reminder. */
  picks: { id: string; label: string; symbol: string; value: string; choices: Choice[] }[];
  scope?: { value: string; note?: string | undefined }; canRepeat: boolean; task?: { label: string; note?: string }; where: string; remove?: string | undefined;
}

const unit = { daily: "day", weekly: "week", monthly: "month", yearly: "year" } as const;
const paces = (kind: keyof typeof unit, now: string): NativeChoice[] => [...new Set([...Array.from({ length: 12 }, (_, i) => i + 1), +now || 1])].sort((a, b) => a - b)
  .map((n) => ({ id: String(n), label: n === 1 ? "Every " + unit[kind] : `Every ${n} ${unit[kind]}s` }));

export function eventForm(e: EventSheet): NativeForm {
  const { time, repeat } = e, first = weekday(time.day);
  return {
    id: e.id, title: e.name, close: "Cancel", save: { label: e.save, ...(e.disabled ? { disabled: true as const } : {}) },
    ...(e.busy ? { busy: true as const } : {}), ...(e.dirty ? { dirty: true as const } : {}), ...(e.error ? { error: e.error } : {}),
    sections: [
      ...(e.scope ? [{ id: "scope", ...(e.scope.note ? { note: e.scope.note } : {}), items: [{ kind: "segments" as const, id: "scope", label: "Change", value: e.scope.value,
        choices: [{ id: "occurrence", label: "This event" }, { id: "series", label: "Entire series" }] }] }] : []),
      { id: "what", items: some<NativeItem>({ kind: "text", id: "title", label: "Title", value: e.title, placeholder: "Title", focus: true },
        { kind: "text", id: "location", label: "Location", value: e.location, placeholder: "Location" }) },
      { id: "when", ...(e.wrongTime ? { note: e.wrongTime } : e.localTime ? { note: e.localTime } : {}), items: some<NativeItem>(
        { kind: "toggle", id: "allDay", label: "All day", on: time.allDay },
        { kind: "date", id: "start", label: "Starts", value: time.day, ...(time.allDay ? {} : { time: time.from }) },
        { kind: "date", id: "end", label: "Ends", value: time.endDay, ...(time.allDay ? {} : { time: time.to }) },
        !time.allDay && { kind: "find", id: "zone", label: "Time zone", value: displayZone(time.zone) }) },
      ...(e.canRepeat ? [{ id: "repeat", items: some<NativeItem>(
        { kind: "pick", id: "repeat", label: "Repeat", symbol: "repeat", value: repeat.frequency, choices: [{ id: "none", label: "Never" }, { id: "daily", label: "Daily" }, { id: "weekly", label: "Weekly" }, { id: "monthly", label: "Monthly" }, { id: "yearly", label: "Yearly" }] },
        repeat.frequency !== "none" && { kind: "pick", id: "interval", label: "How often", value: repeat.interval, choices: paces(repeat.frequency, repeat.interval) },
        repeat.frequency === "weekly" && { kind: "chips", id: "weekdays", label: "On", choices: [1, 2, 3, 4, 5, 6, 0].map((d) => ({ id: String(d), label: dayNames[d]!, on: d === first || repeat.additionalDays.includes(d), /* Der Tag des Beginns gehört immer dazu. */ ...(d === first ? { disabled: true as const } : {}) })) },
        repeat.frequency !== "none" && { kind: "date", id: "until", label: "Last date", value: repeat.until, none: "No end date", min: time.day }) }] : []),
      { id: "more", ...(e.task?.note ? { note: e.task.note } : {}), items: some<NativeItem>(...e.picks.map((p) => ({ kind: "pick" as const, ...p })),
        e.task && { kind: "find", id: "task", label: "Task", symbol: "checkmark.circle", value: e.task.label }) },
      { id: "text", ...(e.where ? { note: e.where } : {}), items: [{ kind: "text", id: "url", label: "Link", value: e.url, placeholder: "Link", keys: "url" }, { kind: "text", id: "notes", label: "Notes", value: e.notes, placeholder: "Notes", long: true }] },
      ...(e.remove ? [{ id: "remove", items: [{ kind: "button" as const, id: "delete", label: e.remove, role: "danger" as const }] }] : []),
    ],
  };
}

/** Eine Eingabe des Blatts an den Zeiten. Beginn verschoben: Das Ende zieht mit (`length` ist die Dauer davor). */
export function eventTimes(time: TimeDraft, id: "start" | "end" | "zone", value: string, length: number): TimeDraft {
  const [day = "", at = ""] = value.split(" ");
  if (id === "end") return { ...time, endDay: day, ...(at ? { to: at } : {}) };
  return applyDuration(id === "zone" ? { ...time, zone: value } : { ...time, day, ...(at ? { from: at } : {}) }, length);
}
export const zones = (time: TimeDraft, words: string) => matching(zoneOptions(time.zone), words, time.zone);
