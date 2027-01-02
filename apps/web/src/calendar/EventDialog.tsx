// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Termin anlegen oder ändern (Kalender mit Schreibrecht: iCloud, CalDAV). Felder als Text, damit alles mit der
// Tastatur geht: Datum „2026-12-12“, Zeiten „14:00“; ohne Beginn ganztägig. ⌘↩ speichert.
// Jetzt auch für Based-Termine. Für ganztägige Termine gibt es ein eigenes Feld.
import type { StoreClient } from "../worker/client.js";
import { LOCAL_CALENDAR, deviceZone, unanswered, type CalendarEvent, type CalendarEventFields } from "@based/brain/calendar";
import { BasedButton, BasedConfirm, BasedInlineForm, BasedField, BasedPicker, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { openExternal } from "../desktop.js";
import { changeEventUndoable } from "../shell/pageUndo.js";
import { calendarRemind } from "../shell/storage.js";
import { leadLabel, REMIND_CHOICES } from "./reminders.js";
import { caldavStore } from "./caldav.js";
import { caldavTimes, displayZone, durationUnits, eventURL, meetingLink, readRange, readTime, toggleAllDay, type Range, type TimeDraft } from "./eventTime.js";
import { EventChoice, EventTiming, initRepeat, LocalTime, localTimeText, readRepeat, repeatLabel, RepeatPicker, type Choice, type RepeatDraft } from "./EventTiming.js";
import { createdID, when, type Created } from "./planner.js";
import { routeToHash } from "../shell/router.js";
import { useNativeForm, type NativeForm } from "../mobile/nativeForm.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { eventDetails, eventForm, eventTimes, matching, zones } from "../mobile/nativeEvent.js";
import { useDraftOwner } from "../shell/draftGuard.js";
import { savedInstead, type MissingCalendars } from "./known.js";
import "./eventEditor.css";

export { localISO } from "./eventTime.js";

interface Props {
  client: StoreClient;
  calendars: Array<{ id: string; name: string; readOnly: boolean }>;
  /** `created`: der eben angelegte Termin, damit der Kalender ihn zeigt. */
  onClose: (message?: string, created?: Created) => void;
  preferred?: string;
  /** Verbundene Kalender, die gerade fehlen (known.ts). */
  missing?: MissingCalendars | undefined;
  event?: CalendarEvent;
  scheduleTask?: boolean;
  readOnly?: boolean;
  defaultStart?: number;
  defaultEnd?: number;
  defaultAllDay?: boolean;
  defaultTask?: Choice;
  defaultTitle?: string;
  onMeetingNotes?: (() => Promise<void>) | undefined;
  /** Zeile unter den Zeiten, wenn dort schon etwas liegt; `use` übernimmt eine andere Zeit. */
  /** `whole`: die Änderung gilt der ganzen Serie, nicht nur diesem Vorkommen. */
  clash?: (range: Range, use: (startMs: number, endMs: number) => void, whole: boolean) => ReactNode;
  /** Meldet dem Kalender, dass etwas Ungespeichertes dasteht. */
  dirty?: { current: boolean };
}
type Scope = "occurrence" | "series";

export function EventActions({ value, location, notes, onMeetingNotes, disabled }: {
  value: string; location?: string | undefined; notes?: string | undefined;
  onMeetingNotes?: Props["onMeetingNotes"]; disabled?: boolean;
}) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const openNotes = async () => {
    if (!onMeetingNotes || opening || disabled) return;
    setOpening(true);
    setError("");
    try { await onMeetingNotes(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not open meeting notes."); }
    finally { setOpening(false); }
  };
  const [failed, setFailed] = useState(false);
  const url = eventURL(value.trim());
  const meeting = meetingLink(value, location, notes);
  if (!url && !meeting && !onMeetingNotes) return null;
  const open = (link: URL) => {
    setFailed(false);
    void openExternal(link.href).catch(() => setFailed(true));
  };
  return <div className="event-strip">
    {meeting && <BasedButton label={"Join " + meeting.name} onClick={() => open(meeting.url)} />}
    {url && url.href !== meeting?.url.href && <BasedButton variant="ghost" label={"Open " + url.hostname} onClick={() => open(url)} />}
    {onMeetingNotes && <BasedButton variant="ghost" label="Meeting notes" busy={opening} disabled={disabled} onClick={openNotes} />}
    {error && <span className="t-desc" role="alert">{error}</span>}
    {failed ? <span className="t-desc" role="alert">Could not open this link.</span> : null}
  </div>;
}

function EventDetails({ event, close, onMeetingNotes }: { event: CalendarEvent; close: () => void; onMeetingNotes?: Props["onMeetingNotes"] }) {
  const time = readTime(event);
  const different = time.day !== time.endDay;
  const repeat = event.recurrence;
  return <BasedInlineForm title="Event details" subtitle={event.calendar} onClose={close} testID="event-dialog"
    actions={<BasedButton label="Done" variant="primary" onClick={close} />}>
    <div className="event-info">
      <h3 className="t-heading">{event.title}</h3>
      <div>{time.allDay ? time.day + (different ? " – " + time.endDay : "") + " · All day" :
        time.day + " · " + time.from + " – " + (different ? time.endDay + " · " : "") + time.to + " · " + displayZone(time.zone)}</div>
      <LocalTime time={time} />
      {repeat ? <div>{repeatLabel(repeat)}</div> : null}
      {event.location ? <div><span className="t-meta">Location</span><p>{event.location}</p></div> : null}
      {event.people?.length ? <div><span className="t-meta">Guests</span>
        {event.people.map((p, i) => <p key={i}>{p.name ? p.name + " · " : ""}{p.email}{p.organizer ? " · Organizer" : ""}</p>)}</div> : null}
      {event.notes ? <div><span className="t-meta">Notes</span><p>{event.notes}</p></div> : null}
      {event.url ? <div><span className="t-meta">Link</span><p>{event.url}</p></div> : null}
      <EventActions onMeetingNotes={onMeetingNotes} value={event.url ?? ""} location={event.location} notes={event.notes} />
      <p className="t-desc">{event.free ? "Free · " : ""}{event.locked ? "Change guests or repeats in the original calendar app." : "Read-only calendar"}</p>
    </div>
  </BasedInlineForm>;
}

/** Dasselbe in der iPhone-App, als Blatt von iOS. */
function NativeDetails({ event, close, onMeetingNotes }: { event: CalendarEvent; close: () => void; onMeetingNotes?: Props["onMeetingNotes"] }) {
  const [error, setError] = useState("");
  const { form, press } = eventDetails(event, { notes: !!onMeetingNotes, error });
  useNativeForm(form, { close, press: (id) => (id === "notes" ? onMeetingNotes!() : press(id)).catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not open this link.")) });
  return null;
}

function initialFields(props: Props, scope: Scope): CalendarEventFields {
  const event = props.event;
  if (event) return scope === "series" ? event.seriesFields ?? event : event;
  const startMs = props.defaultStart ?? Math.ceil(Date.now() / 3_600_000) * 3_600_000;
  const allDay = !!props.defaultAllDay;
  const endMs = props.defaultEnd ?? (allDay ? new Date(startMs).setHours(24, 0, 0, 0) : startMs + 3_600_000);
  return { title: props.defaultTitle ?? props.defaultTask?.label ?? "", startMs, endMs, allDay,
    ...(props.defaultTask ? { taskID: props.defaultTask.id } : {}) };
}

export function EventDialog(props: Props) {
  const { event, calendars, readOnly, onClose } = props;
  const [scope, setScope] = useState<Scope>("occurrence");
  const native = nativeScreens();
  // Am iPhone liest man einen Termin zuerst; „Edit“ macht daraus das Formular.
  const [reading, setReading] = useState(native && !!event);
  // Fällt der Anbieter mitten im Ändern aus, fehlt sein Kalender hier: Das Formular bleibt mit dem Getippten stehen (M203).
  const [typed, setTyped] = useState(false);
  if (event && !typed && (readOnly || event.locked || !event.ref || !calendars.some((c) => c.id === event.calendarID && !c.readOnly))) {
    if (native) return <NativeDetails event={event} onMeetingNotes={props.onMeetingNotes} close={() => onClose()} />;
    return <EventDetails event={event} onMeetingNotes={props.onMeetingNotes} close={() => onClose()} />;
  }
  return <EventForm key={JSON.stringify([event?.ref, scope])} {...props} scope={scope} switchScope={setScope} onTyped={setTyped} reading={reading} edit={() => setReading(false)} />;
}

/** So oft fragt ein angefangener Termin nach seinem Kalender, solange der fehlt. */
const ASK_AGAIN_MS = 15_000;

function EventForm(props: Props & { scope: Scope; switchScope: (next: Scope) => void; onTyped: (typed: boolean) => void; reading: boolean; edit: () => void }) {
  const { event, client, onClose, preferred, calendars, scope, switchScope } = props;
  const writable = calendars.filter((c) => !c.readOnly);
  const schedule = !!props.scheduleTask || !!props.defaultTask;
  const [fields] = useState(() => initialFields(props, scope));
  const usual = event?.calendarID ?? (schedule ? LOCAL_CALENDAR.id : writable.find((c) => c.id === preferred)?.id ?? writable[0]?.id ?? "");
  const [calendar, setCalendar] = useState(usual);
  const [title, setTitle] = useState(fields.title);
  const [time, setTime] = useState(() => readTime(fields));
  const [editingDuration, setEditingDuration] = useState(false);
  const [repeat, setRepeat] = useState(() => initRepeat(event?.recurrence, time.day));
  const [location, setLocation] = useState(fields.location ?? "");
  const [notes, setNotes] = useState(fields.notes ?? "");
  const [url, setURL] = useState(fields.url ?? "");
  const [free, setFree] = useState(!!fields.free);
  // Eigene Erinnerung des Termins; „default“ lässt das Feld weg, dann gilt die Einstellung des Geräts.
  const [remind, setRemind] = useState(typeof fields.remind === "number" ? String(fields.remind) : "default");
  const deviceRemind = useSyncExternalStore(calendarRemind.subscribe, calendarRemind.get);
  const [task, setTask] = useState(fields.taskID ?? "");
  const [tasks, setTasks] = useState<Choice[]>();
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  /** Der letzte Versuch blieb ohne Antwort, der Termin kann schon gespeichert sein. Weiterschreiben klärt das nicht, erst der nächste Versuch. */
  const [unsure, setUnsure] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [confirm, setConfirm] = useState<"delete" | "switch" | "discard" | "stop">();
  const [changed, markChanged] = useState(false);
  const dirty = props.dirty;
  useEffect(() => { if (!dirty) return; dirty.current = changed; return () => { dirty.current = false; }; }, [dirty, changed]);

  // Kommt der übliche Kalender doch noch, solange niemand etwas eingetragen hat, gilt er.
  useEffect(() => { if (!changed) setCalendar(usual); }, [changed, usual]);
  const { onTyped } = props;
  useEffect(() => { onTyped(changed); }, [onTyped, changed]);

  const local = calendar === LOCAL_CALENDAR.id;
  const series = local && !!event?.seriesID;
  const instance = series && scope === "occurrence";
  const canRepeat = local && !instance;
  const target = writable.find((c) => c.id === calendar);
  const lost = target ? "" : changed && calendar ? "This calendar can’t be reached right now. Your changes stay here until you can save them." : "Choose an available calendar.";
  const problem = [unsure, lost || error || (local ? loadError : "")].filter(Boolean).join(" ");
  const disabled = busy || !target || editingDuration || (local && schedule && !task);
  // Fehlt der Kalender dem angefangenen Termin, fragt das Formular selbst weiter nach ihm: Sonst bliebe „Create“ aus, auch wenn er zurück ist.
  const waits = !target && changed && !!calendar;
  useEffect(() => {
    if (!waits) return;
    let timer: ReturnType<typeof setTimeout>, over = false;
    const next = () => { timer = setTimeout(() => void caldavStore().refreshEvents().catch(() => undefined).finally(() => { if (!over) next(); }), ASK_AGAIN_MS); };
    next();
    return () => { over = true; clearTimeout(timer); };
  }, [waits]);
  const removeLabel = series ? instance ? "Delete occurrence" : "Delete series" : "Delete event";
  const nextScope = scope === "occurrence" ? "series" : "occurrence";

  useEffect(() => {
    if (!local) return;
    let active = true;
    setLoadError("");
    client.agents<Choice[]>({ op: "calendarTasks" }).then((rows) => {
      if (!active) return;
      if (Array.isArray(rows)) setTasks(rows);
      else setLoadError("Couldn’t load tasks. Reopen Calendar.");
    }).catch((e) => { if (active) setLoadError(e instanceof Error ? e.message : "Tasks could not be loaded."); });
    return () => { active = false; };
  }, [local, client]);

  // Steht die Aufgabe schon im Kalender, sagt das Formular wann, bevor ein zweiter Termin entsteht (Astra, 26.12.2026, Befund 14).
  const [planned, setPlanned] = useState<{ task: string; text: string }>();
  useEffect(() => {
    if (!local || event || !task) return;
    let active = true;
    client.agents<CalendarEvent[]>({ op: "taskEvents", rowID: task }).then((rows) => {
      if (active && Array.isArray(rows)) setPlanned({ task, text: rows.map(when).join("; ") });
    }, () => undefined);
    return () => { active = false; };
  }, [local, event, task, client]);
  const already = !event && planned?.task === task ? planned.text : "";

  function modify<T>(set: (v: T) => void, value: T) {
    markChanged(true);
    setError("");
    set(value);
  }

  // Die Fassung, die dieser Dialog zeigt: der Server schreibt nur, wenn der Termin seither nicht woanders geändert wurde.
  const seen: Record<string, string> = event?.etag ? { ifVersion: event.etag } : {};

  async function run(action: () => Promise<unknown>, message?: string, created?: Created): Promise<boolean> {
    if (sending.current) return false;
    sending.current = true;
    setBusy(true);
    setError("");
    setUnsure("");
    try { const answer = await action(); if (created) onClose(message, { ...created, ...createdID(created.calendarID, answer) }); else onClose(message); return true; }
    catch (e) { (unanswered(e) ? setUnsure : setError)(e instanceof Error ? e.message : String(e)); return false; }
    finally { sending.current = false; setBusy(false); }
  }

  /** `false`: nichts gespeichert, der Grund steht im Formular. */
  async function save(stopConfirmed = false): Promise<boolean> {
    if (disabled || (confirm && !stopConfirmed)) return false;
    if (!title.trim()) { setError("Give the event a title."); return false; }
    const range = readRange(time);
    if (typeof range === "string") { setError(range); return false; }
    if (url.trim() && !eventURL(url.trim())) { setError("Enter an HTTP or HTTPS link without login details."); return false; }
    const recurrence = canRepeat ? readRepeat(repeat, time.day) : undefined;
    if (typeof recurrence === "string") { setError(recurrence); return false; }
    if (series && scope === "series" && recurrence === null && !stopConfirmed) { setConfirm("stop"); return false; }
    const common = { title: title.trim(), location: location.trim(), notes, url: url.trim(), free };
    const ownRemind = remind === "default" ? typeof fields.remind === "number" ? { remind: null } : {} : { remind: +remind };
    const data = { ...common, ...range, ...ownRemind, allDay: time.allDay, taskID: task,
      zone: time.allDay ? deviceZone() : time.zone, ...(recurrence !== undefined ? { recurrence } : {}) };
    const input = { ...common, ...caldavTimes(time, range) };
    // Änderungen an Based-Terminen gehen zurück wie Löschen und Ziehen; der Hinweis mit „Undo“ ist der gemeinsame (PageUndo).
    if (local && event?.ref) {
      const ref = event.ref;
      return run(() => changeEventUndoable(client, { kind: "update", ref, fields: data, ...(series ? { scope } : {}) },
        series ? instance ? "Occurrence updated" : "Series updated" : "Event updated"));
    }
    return run(() => local
      ? changeEventUndoable(client, { kind: "create", fields: data }, "Event created", true)
      : event?.ref
        ? caldavStore().run("calendar_update_event", { id: event.ref, ...input, ...seen })
        : caldavStore().run("calendar_create_event", { ...input, calendar }),
      event ? "Event updated." : "Event created.",
      event ? undefined : { title: common.title, startMs: range.startMs, calendarID: calendar });
  }

  function remove() {
    const ref = event?.ref;
    if (!ref || !target) return;
    const done = series ? instance ? "Occurrence deleted" : "Series deleted" : "Event deleted";
    // Based-Termine kommen mit Undo oder ⌘Z zurück; der Hinweis dazu ist der gemeinsame (PageUndo), kein eigener.
    // Verbundene Kalender haben keinen Rückweg: neu angelegt wäre es ein anderer Termin, der Gäste noch einmal einlädt.
    return local
      ? run(() => changeEventUndoable(client, { kind: "delete", ref, ...(series ? { scope } : {}) }, done))
      : run(() => caldavStore().run("calendar_delete_event", { id: ref, ...seen }), done + ".");
  }

  const close = () => {
    if (sending.current || confirm) return;
    if (changed) setConfirm("discard");
    else onClose();
  };
  // Zurück, Vorwärts und jeder andere Weg hinaus fragen wie Escape (Astra, 26.12.2026, Befund 3).
  useDraftOwner({ label: title.trim() || (event ? "This event" : "New event"), dirty: () => changed && !sending.current, save: () => save(), discard: () => onClose() });
  const taskChoices = [{ id: "", label: schedule ? "Choose a task" : "No linked task" },
    ...(task && !tasks?.some((it) => it.id === task) ? [{ id: task, label: props.defaultTask?.label ?? "Linked task" }] : []),
    ...(tasks ?? [])];
  const taskLabel = schedule && !tasks?.length && !task ? tasks ? "Create a task first." : "Loading tasks…" :
    task && already ? `Already on your calendar: ${already}.` : "";
  const missing = event || schedule ? undefined : props.missing;
  const instead = savedInstead(missing, target, local);
  const canChangeCalendar = !event && !schedule && writable.length + (missing?.names.length ?? 0) > 1;
  const calendarOptions = [...writable.map((c) => ({ id: c.id, label: c.name })),
    ...(missing?.names ?? []).map((name, i) => ({ id: "missing:" + i, label: name, description: missing!.why === "is not reachable" ? "Not reachable" : "Not answered yet", disabled: true }))];
  const modal = confirm === "delete"
    ? { title: removeLabel + "?", action: removeLabel, body: (series && !instance ? "All occurrences will be deleted, including edited ones." :
      instance ? "Other occurrences stay on the calendar." : "This removes the event from " + target?.name + ".") + (local ? " You can undo this." : " This can’t be undone."), accept: remove }
    : confirm === "stop" ? { title: "Stop repeating?", action: "Stop repeating",
      body: "Only the first occurrence will remain.", accept: () => save(true) }
    : { title: "Discard changes?", action: "Discard", body: "Your unsaved edits will be lost.",
      accept: () => confirm === "switch" ? switchScope(nextScope) : onClose() };

  const native = nativeScreens();
  const remindChoices = [{ id: "default", label: "Default (" + (deviceRemind < 0 ? "off" : leadLabel(deviceRemind).toLowerCase()) + ")" },
    ...REMIND_CHOICES.map((n) => ({ id: String(n), label: leadLabel(n) })),
    ...(remind !== "default" && !REMIND_CHOICES.includes(+remind as typeof REMIND_CHOICES[number]) ? [{ id: remind, label: leadLabel(+remind) }] : [])];
  const pickCalendar = (id: string) => {
    if (local && id !== calendar && (task || repeat.frequency !== "none")) {
      setError("Unlink the task and turn off repeats before switching calendars.");
    } else modify(setCalendar, id);
  };
  const pickRemind = (v: string) => {
    modify(setRemind, v);
    if (v !== "default" && +v >= 0 && typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission().catch(() => undefined);
  };
  const pickTask = (id: string) => {
    const next = tasks?.find((it) => it.id === id);
    if (next && (!title.trim() || title === tasks?.find((it) => it.id === task)?.label)) setTitle(next.label);
    modify(setTask, id);
  };
  const pickScope = (value: string) => { if (value !== scope) { if (changed) setConfirm("switch"); else switchScope(nextScope); } };
  const scopeNote = instance ? event?.recurrence && repeatLabel(event.recurrence) : "Dates are those of the first event. Edited occurrences stay as they are.";
  const showAs = [{ id: "busy", label: "Busy" }, { id: "free", label: "Free" }];
  const canPickTask = local && !loadError && (schedule || !!task || !!tasks?.length);

  // In der iPhone-App zeichnet iOS das Blatt (mobile/nativeEvent.ts). Werte, Prüfung und Speichern sind dieselben.
  const lasts = useRef(durationUnits(time) || 60);
  const setTimes = (next: TimeDraft) => { const n = durationUnits(next); if (n) lasts.current = n; modify(setTime, next); };
  const setRule = (next: Partial<RepeatDraft>) => modify(setRepeat, { ...repeat, ...next });
  const wrong = native ? readRange(time) : undefined;
  const reads = props.reading && event ? eventDetails(event, { edit: !busy, remove: removeLabel, notes: !!props.onMeetingNotes, busy, error }) : undefined;
  const sheet = (): NativeForm => reads?.form ?? eventForm({
    id: JSON.stringify(["edit", event?.id, scope]), name: event ? "Edit event" : schedule ? "Schedule a task" : "New event", save: event ? "Save" : "Add",
    title, time, repeat, location, url, notes, disabled: disabled || !title.trim() || typeof wrong === "string", busy, dirty: changed, canRepeat,
    error: problem, ...(typeof wrong === "string" ? { wrongTime: wrong } : {}), localTime: localTimeText(time),
    ...(series ? { scope: { value: scope, note: scopeNote || undefined } } : {}),
    picks: [...(canChangeCalendar && writable.length > 1 ? [{ id: "calendar", label: "Calendar", symbol: "calendar", value: calendar, choices: writable.map((c) => ({ id: c.id, label: c.name })) }] : []),
      { id: "free", label: "Show as", symbol: "circle.lefthalf.filled", value: free ? "free" : "busy", choices: showAs },
      ...(local && !time.allDay ? [{ id: "remind", label: "Reminder", symbol: "bell", value: remind, choices: remindChoices }] : [])],
    ...(canPickTask ? { task: { label: taskChoices.find((it) => it.id === task)?.label ?? "No linked task", ...(taskLabel ? { note: taskLabel } : {}) } } : {}),
    where: instead ? instead : !target || canChangeCalendar || local ? "" : "Syncs to " + target.name + ".", remove: event?.ref ? removeLabel : undefined,
  });
  useNativeForm(native ? sheet() : undefined, {
    close, asks: true, save: () => (reads ? props.edit() : save()),
    find: (id, words) => (id === "zone" ? zones(time, words) : matching(taskChoices, words, task)),
    press: async (id) => {
      if (id === "delete") { if (!busy && target) setConfirm("delete"); return; }
      try { await (id === "notes" ? props.onMeetingNotes?.() : reads?.press(id)); }
      catch (e) { setError(e instanceof Error ? e.message : "Could not open this link."); }
    },
    set: (id, value, on) => {
      const text = String(value);
      if (id === "title") modify(setTitle, text);
      else if (id === "location") modify(setLocation, text);
      else if (id === "url") modify(setURL, text);
      else if (id === "notes") modify(setNotes, text.slice(0, 16000));
      else if (id === "allDay") { if (value !== time.allDay) setTimes(toggleAllDay(time)); }
      else if (id === "start" || id === "end" || id === "zone") setTimes(eventTimes(time, id, text, lasts.current));
      else if (id === "repeat") setRule({ frequency: text as RepeatDraft["frequency"] });
      else if (id === "interval") setRule({ interval: text });
      else if (id === "until") setRule({ until: text });
      else if (id === "weekdays") setRule({ additionalDays: on ? [...new Set([...repeat.additionalDays, +text])] : repeat.additionalDays.filter((n) => n !== +text) });
      else if (id === "calendar") pickCalendar(text);
      else if (id === "free") modify(setFree, text === "free");
      else if (id === "remind") pickRemind(text);
      else if (id === "task") pickTask(text);
      else if (id === "scope") pickScope(text);
    },
  });
  const wanted = readRange(time);
  const ask = confirm ? <BasedConfirm open title={modal.title} description={modal.body} actionLabel={modal.action} busy={busy}
    onClose={() => setConfirm(undefined)} onConfirm={modal.accept} /> : null;
  if (native) return ask;
  // Beim Einplanen ist die Aufgabe die erste Frage, sonst eine Angabe am Rand.
  // „Open task“ braucht die Liste der Aufgaben nicht.
  const openTask = local && !!event && !!fields.taskID && task === fields.taskID;
  const linked = canPickTask || openTask || (local && taskLabel && !loadError) ? <div className="event-strip">
    {canPickTask ? <EventChoice label="Task" selected={task} items={taskChoices} pick={pickTask} none={schedule ? undefined : "Link a task"} /> : null}
    {openTask ? <BasedButton label="Open task" variant="ghost" disabled={changed || busy}
      onClick={() => { window.location.hash = routeToHash({ name: "page", id: task }); }} /> : null}
    {local && taskLabel && !loadError ? <span className="t-desc">{taskLabel}</span> : null}
  </div> : null;

  return <BasedInlineForm busy={busy} guard={false} onClose={close} onSubmit={confirm ? undefined : () => save()}
    title={event ? "Edit event" : schedule ? "Schedule a task" : "New event"} testID="event-dialog"
    actions={<>
      {event?.ref ? <BasedButton label="Delete" ariaLabel={removeLabel} variant="danger" onClick={() => setConfirm("delete")} disabled={busy || !target} /> : null}
      <BasedButton label="Cancel" variant="ghost" onClick={close} disabled={busy} />
      <BasedButton label={event ? "Save" : "Create"} variant="primary" busy={busy} disabled={disabled} onClick={() => save()} />
    </>}>
    <div className="event-editor form-stacked">
      {series ? <>
        <BasedSwitcher label="Edit scope" value={scope} fill items={[{ id: "occurrence", label: "This occurrence" }, { id: "series", label: "Entire series" }]}
          onChange={pickScope} />
        <span className="t-desc">{scopeNote}</span>
      </> : null}
      <BasedField label="Title" labelHidden placeholder="Title" value={title} onChange={(v) => modify(setTitle, v)} onEnter={() => save()} autoFocus required />
      {schedule ? linked : null}
      <EventTiming time={time} change={(next) => modify(setTime, next)} onEditing={setEditingDuration} />
      {!time.allDay && !free && typeof wanted !== "string" ? props.clash?.(wanted, (startMs, endMs) => modify(setTime, readTime({ startMs, endMs, allDay: false, zone: time.zone })), !series || !instance) : null}
      {canRepeat || (local && !time.allDay) ? <div className="event-strip">
        {canRepeat ? <RepeatPicker day={time.day} value={repeat} onChange={(v) => modify(setRepeat, v)} /> : null}
        {local && !time.allDay ? <BasedPicker label="Reminder" value={remind}
          options={remindChoices} onChange={pickRemind} /> : null}
      </div> : null}
      <div className="event-clock-row">
        <BasedField label="Location" value={location} onChange={(v) => modify(setLocation, v)} />
        <BasedField label="Link" value={url} type="url" placeholder="https://" onChange={(v) => modify(setURL, v)} />
      </div>
      <EventActions value={url} location={location} notes={notes}
        onMeetingNotes={scope === "occurrence" ? props.onMeetingNotes : undefined} disabled={changed || busy} />
      <BasedTextArea label="Notes" value={notes} rows={2} maxLength={16000} onChange={(v) => modify(setNotes, v)} />
      <div className="event-strip">
        {canChangeCalendar ? <BasedPicker label="Calendar" value={calendar} options={calendarOptions}
          onChange={pickCalendar} /> : null}
        <BasedPicker label="Show as" value={free ? "free" : "busy"} options={showAs}
          onChange={(v) => modify(setFree, v === "free")} />
      </div>
      {schedule ? null : linked}
      {instead ? <span className="t-desc" role="status" data-testid="event-saved-instead">{instead}</span>
        : !local && target && !canChangeCalendar ? <span className="t-desc">Syncs to {target.name}.</span> : null}
      {problem ? <p className="event-warning" role="alert">{problem}</p> : null}
      {ask}
    </div>
  </BasedInlineForm>;
}
