// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Termin anlegen oder ändern (Kalender mit Schreibrecht: iCloud, CalDAV). Felder als Text, damit alles mit der
// Tastatur geht: Datum „2026-12-12“, Zeiten „14:00“; ohne Beginn ganztägig. ⌘↩ speichert.
import type { CalendarEvent } from "@based/brain/calendar";
import { BasedButton, BasedDialog, BasedField, BasedPicker } from "@based/ui/astryx";
import { useState } from "react";
import { caldavStore } from "./caldav.js";

const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const timeOf = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** Lokales Datum und Uhrzeit → ISO mit Versatz (für die Werkzeuge des Servers). */
export function localISO(day: string, time: string): string | undefined {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.trim());
  const t = /^(\d{1,2})[:.](\d{2})$/.exec(time.trim());
  if (!d || !t || +t[1]! > 23 || +t[2]! > 59) return undefined;
  const at = new Date(+d[1]!, +d[2]! - 1, +d[3]!, +t[1]!, +t[2]!);
  if (Number.isNaN(at.getTime())) return undefined;
  return at.toISOString();
}

export function EventDialog({ event, calendars, onClose }: { event?: CalendarEvent | undefined; calendars: Array<{ id: string; name: string; readOnly: boolean }>; onClose(message?: string): void }) {
  const writable = calendars.filter((c) => !c.readOnly);
  const start = event?.startMs ?? Math.ceil(Date.now() / 3_600_000) * 3_600_000;
  const [title, setTitle] = useState(event?.title ?? "");
  const [day, setDay] = useState(dayOf(start));
  const [from, setFrom] = useState(event?.allDay ? "" : timeOf(start));
  const [to, setTo] = useState(event?.allDay ? "" : timeOf(event?.endMs ?? start + 3_600_000));
  const [location, setLocation] = useState(event?.location ?? "");
  const [calendar, setCalendar] = useState(writable[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = () => {
    if (busy) return;
    if (!title.trim()) { setError("Give the event a title."); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day.trim())) { setError("Date as YYYY-MM-DD."); return; }
    const input: Record<string, string> = { title: title.trim(), location: location.trim() };
    if (from.trim()) {
      const s = localISO(day, from), e = to.trim() ? localISO(day, to) : undefined;
      if (!s || (to.trim() && !e)) { setError("Times as 14:00."); return; }
      if (e && e <= s) { setError("The end is before the start."); return; }
      input.start = s;
      if (e) input.end = e;
    } else input.start = day.trim();
    setBusy(true); setError(undefined);
    const run = event?.ref ? caldavStore().run("calendar_update_event", { id: event.ref, ...input }) : caldavStore().run("calendar_create_event", { ...input, ...(calendar ? { calendar } : {}) });
    run.then(() => onClose(event ? "Event updated." : "Event created."), (e: unknown) => { setBusy(false); setError(e instanceof Error ? e.message : String(e)); });
  };
  const remove = () => {
    if (!event?.ref) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    setBusy(true);
    caldavStore().run("calendar_delete_event", { id: event.ref }).then(() => onClose("Event deleted."), (e: unknown) => { setBusy(false); setError(e instanceof Error ? e.message : String(e)); });
  };

  return (
    <BasedDialog open form busy={busy} onClose={() => onClose()} onSubmit={save} title={event ? "Edit event" : "New event"} width={440} testID="event-dialog"
      actions={<>
        {event?.ref ? <BasedButton label={confirmDelete ? "Delete for good" : "Delete"} variant={confirmDelete ? "danger" : "ghost"} onClick={remove} disabled={busy} /> : null}
        <BasedButton label="Cancel" variant="ghost" onClick={() => onClose()} disabled={busy} />
        <BasedButton label={event ? "Save" : "Create"} variant="primary" busy={busy} onClick={save} />
      </>}>
      <BasedField label="Title" value={title} onChange={(v) => { setTitle(v); setError(undefined); }} autoFocus required />
      <BasedField label="Date" value={day} onChange={setDay} placeholder="YYYY-MM-DD" />
      <BasedField label="Start" value={from} onChange={setFrom} placeholder="14:00, empty for all day" />
      <BasedField label="End" value={to} onChange={setTo} placeholder="15:00" />
      <BasedField label="Location" value={location} onChange={setLocation} {...(error ? { error } : {})} />
      {!event && writable.length > 1 ? <BasedPicker label="Calendar" value={calendar} onChange={setCalendar} options={writable.map((c) => ({ id: c.id, label: c.name }))} /> : null}
    </BasedDialog>
  );
}
