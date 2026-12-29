// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Quick Entry wie in BusyCal: eine Zeile unter der Leiste, kein Fenster. Man tippt den Termin als Satz, darunter steht,
// was Based daraus liest; Enter legt ihn an. Steht nur ein Datum da, springt Enter dorthin. Gelesen wird in quickEntry.ts.
import { useEffect, useMemo, useRef, useState } from "react";
import { changeEventUndoable, runUndoableResult } from "../shell/pageUndo.js";
import { LOCAL_CALENDAR, deviceZone } from "@based/brain/calendar";
import { BasedButton, BasedField } from "@based/ui/astryx";
import type { StoreClient } from "../worker/client.js";
import { caldavStore } from "./caldav.js";
import { clock, createdID, isoDay, remoteTimes, startOfDay, type Created } from "./planner.js";
import { matchCalendar, parseQuickEntry, type QuickEntry as Parsed } from "./quickEntry.js";
import { savedInstead, type MissingCalendars } from "./known.js";
import { repeatLabel } from "./EventTiming.js";
import { useNativeForm } from "../mobile/nativeForm.js";
import { nativeScreens } from "../mobile/nativeScreens.js";

const dayText = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
type Calendar = { id: string; name: string; readOnly: boolean };

/** Der Kalender, in dem der Satz landet, oder der Grund, warum er nicht angelegt werden kann. */
export function quickTarget(entry: Parsed, calendars: readonly Calendar[], preferred?: string, missing?: MissingCalendars): Calendar | string {
  const writable = calendars.filter((c) => !c.readOnly);
  if (!writable.length) return "Connect a calendar you can write to.";
  const local = writable.find((c) => c.id === LOCAL_CALENDAR.id);
  if (entry.calendar) {
    const named = matchCalendar(entry.calendar, writable);
    const away = named ? undefined : matchCalendar(entry.calendar, (missing?.names ?? []).map((name) => ({ id: name, name })));
    if (away) return `${away.name} ${missing!.why}. Try again later, or leave out “/${entry.calendar}”.`;
    if (!named) return "No calendar matches “/" + entry.calendar + "”.";
    if (entry.recurrence && named.id !== LOCAL_CALENDAR.id) return "Repeats can be set in the Based calendar only.";
    return named;
  }
  if (entry.recurrence) return local ?? "Repeats can be set in the Based calendar only.";
  return writable.find((c) => c.id === preferred) ?? writable[0]!;
}

export interface QuickDraft { text: string; error: string; busy: boolean }
/** Gehört dem Kalender, nicht der Zeile: wer kurz sucht, findet den Satz danach wieder, und ein Auftrag läuft weiter. */
export function useQuickDraft() {
  const [draft, set] = useState<QuickDraft>({ text: "", error: "", busy: false });
  const sending = useRef(false);
  return useMemo(() => ({ draft, sending, change: (next: Partial<QuickDraft>) => set((d) => ({ ...d, ...next })) }), [draft]);
}

export function QuickEntry({ client, calendars, held, preferred, missing, now, day, onJump, onCreated, onTask, onClose, onFailed }: {
  held: ReturnType<typeof useQuickDraft>; /** Gescheitert, als die Zeile schon zu war. */ onFailed: (text: string) => void;
  client: StoreClient; calendars: readonly Calendar[]; preferred?: string | undefined; missing?: MissingCalendars | undefined; now: number;
  /** Der gewählte Tag der Ansicht, wenn es nicht heute ist. */ day?: number | undefined;
  onJump: (day: number) => void; onCreated: (created: Created) => void; onTask: (dueMs: number | undefined) => void; onClose: () => void;
}) {
  const { draft: { text, error, busy }, sending, change } = held;
  const setText = (value: string) => change({ text: value }), setError = (value: string) => change({ error: value }), setBusy = (value: boolean) => change({ busy: value });
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const fail = (e: unknown) => {
    const reason = e instanceof Error ? e.message : String(e);
    setError(reason);
    if (!here.current) onFailed(`“${text.trim()}” was not added. ${reason}`);
  };
  const native = nativeScreens();
  const entry = useMemo(() => parseQuickEntry(text, now, day), [text, now, day]);
  const target = entry.kind === "event" ? quickTarget(entry, calendars, preferred, missing) : undefined;
  const instead = entry.kind === "event" && !entry.calendar && !entry.recurrence && typeof target === "object" ? savedInstead(missing, target, target.id === LOCAL_CALENDAR.id) : "";
  const blocked = typeof target === "string" ? target : "";

  // Am iPhone ist das ein Blatt: Es geht zu, damit man sieht, was entstanden ist.
  const done = () => { setText(""); if (native && here.current) onClose(); };
  // Wer die Zeile selbst schließt, verwirft den Satz; ein laufender Auftrag behält ihn, bis er bestätigt ist.
  const dismiss = () => { if (!sending.current) change({ text: "", error: "" }); onClose(); };

  async function submit() {
    if (sending.current) return;
    if (entry.kind === "jump") { onJump(entry.startMs); done(); return; }
    if (entry.kind === "task") {
      sending.current = true;
      setBusy(true);
      setError("");
      try {
        // Dieselbe Stelle wie „New task“: der Tracker des Bereichs Tasks. Den Hinweis mit Undo zeigt die App.
        const { value } = await runUndoableResult<string | undefined>(client, { op: "newTask", title: entry.title,
          ...(entry.dated ? { due: isoDay(entry.startMs), ...(entry.allDay ? {} : { dueTime: clock(entry.startMs) }) } : {}) }, () => "Task added");
        if (!value) throw new Error("Couldn’t add the task. Close other Based windows and reload.");
        done();
        onTask(entry.dated ? entry.startMs : undefined);
      } catch (e) { fail(e); }
      finally { sending.current = false; setBusy(false); }
      return;
    }
    if (entry.kind !== "event" || !target || typeof target === "string") return;
    sending.current = true;
    setBusy(true);
    setError("");
    const { title, startMs, endMs, allDay, location = "", url = "", recurrence } = entry;
    try {
      let answer: unknown;
      if (target.id === LOCAL_CALENDAR.id) {
        answer = await changeEventUndoable(client, { kind: "create", fields: {
          title, startMs, endMs, allDay, location, url, notes: "", free: false, taskID: "", zone: deviceZone(), ...(recurrence ? { recurrence } : {}) } }, "Event created", true);
      } else {
        // CalDAV: ganztägig als Datum mit letztem Tag einschließlich, wie im Dialog.
        answer = await caldavStore().run("calendar_create_event", { title, location, url, notes: "", free: false, calendar: target.id,
          ...remoteTimes(allDay, startMs, endMs) });
      }
      done();
      onCreated({ title, startMs, calendarID: target.id, ...createdID(target.id, answer) });
    } catch (e) { fail(e); }
    finally { sending.current = false; setBusy(false); }
  }

  const when = entry.allDay ? dayText.format(entry.startMs) + " · All day" : dayText.format(entry.startMs) + " · " + clock(entry.startMs) + " – " + (startOfDay(entry.endMs) === startOfDay(entry.startMs) ? "" : dayText.format(entry.endMs) + " · ") + clock(entry.endMs);
  const hint = "Type an event as a sentence, or only a date such as “next week” to go there. Start with “todo” to add a task.";
  const action = entry.kind === "jump" ? "Go" : "Add";
  useNativeForm(!native ? undefined : {
    id: "quick-entry", title: "Quick entry", half: true, save: { label: action, ...(entry.kind === "empty" || blocked ? { disabled: true as const } : {}) }, ...(busy ? { busy: true as const } : {}), ...(error || blocked ? { error: error || blocked } : {}),
    sections: [
      { id: "text", ...(entry.kind === "empty" ? { note: hint } : {}), items: [{ kind: "text", id: "text", label: "Quick entry", value: text, placeholder: "Lunch with Joe Tuesday 12:00", focus: true }] },
      // Was Based aus dem Satz liest.
      ...(entry.kind === "empty" ? [] : [{ id: "read", ...(instead ? { note: instead } : {}), items: [
        ...(entry.kind === "jump" ? [{ kind: "info" as const, id: "day", label: "Go to", value: dayText.format(entry.startMs) }] : [{ kind: "info" as const, id: "title", label: entry.kind === "task" ? "Task" : "Event", value: entry.title }]),
        ...(entry.kind === "event" ? [{ kind: "info" as const, id: "when", label: "When", value: when }] : entry.kind === "task" ? [{ kind: "info" as const, id: "when", label: "Due", value: !entry.dated ? "No due date" : dayText.format(entry.startMs) + (entry.allDay ? "" : " · " + clock(entry.startMs)) }] : []),
        ...(entry.kind === "event" && entry.recurrence ? [{ kind: "info" as const, id: "repeat", label: "Repeats", value: repeatLabel(entry.recurrence).replace(/^Repeats /, "") }] : []),
        ...(entry.kind === "event" && entry.location ? [{ kind: "info" as const, id: "place", label: "Location", value: entry.location }] : []),
        ...(typeof target === "object" ? [{ kind: "info" as const, id: "calendar", label: "Calendar", value: target.name }] : []),
      ] }])],
  }, { close: dismiss, set: (_, value) => { setText(String(value)); setError(""); }, save: () => submit() });
  if (native) return null;
  return <div className="cal-quick" data-testid="calendar-quick">
    <div className="cal-quick-row">
      <BasedField label="Quick entry" labelHidden value={text} autoFocus disabled={busy}
        placeholder="Lunch with Joe Tuesday 12:00 [45m] at Cafe Blue /work"
        onChange={(v) => { setText(v); setError(""); }} onEnter={() => void submit()}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); dismiss(); } }} />
      <BasedButton label={action} keys="Enter" variant="secondary" busy={busy}
        disabled={entry.kind === "empty" || !!blocked} onClick={() => void submit()} />
    </div>
    <div className="cal-quick-preview t-desc" aria-live="polite" data-testid="calendar-quick-preview">
      {error || blocked ? <span role="alert">{error || blocked}</span>
        : entry.kind === "jump" ? <>Go to <strong>{dayText.format(entry.startMs)}</strong></>
        : entry.kind === "task" ? <>
          <strong>{entry.title}</strong><span>Task</span>
          <span>{!entry.dated ? "No due date" : "Due " + dayText.format(entry.startMs) + (entry.allDay ? "" : " · " + clock(entry.startMs))}</span>
        </> : entry.kind === "event" ? <>
          <strong>{entry.title}</strong><span>{when}</span>
          {entry.recurrence ? <span>{repeatLabel(entry.recurrence)}</span> : null}
          {entry.location ? <span>{entry.location}</span> : null}
          {entry.url ? <span>{entry.url.replace(/^https?:\/\//, "")}</span> : null}
          {typeof target === "object" ? <span>{instead || target.name}</span> : null}
        </> : hint}
    </div>
  </div>;
}
