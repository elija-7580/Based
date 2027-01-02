// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { deviceZone, type EventRecurrence } from "@based/brain/calendar";
import { BasedButton, BasedCheck, BasedField, BasedLinkRow, BasedPicker, BasedShowMore } from "@based/ui/astryx";
import { applyDuration, displayZone, durationLabel, durationUnits, durationValue, readRange, readTime, toggleAllDay, weekday, type TimeDraft } from "./eventTime.js";

const repeats = [
  { id: "none", label: "Never" }, { id: "daily", label: "Daily" }, { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" }, { id: "yearly", label: "Yearly" },
];
const units = { daily: "days", weekly: "weeks", monthly: "months", yearly: "years" };
export const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Touch devices use the system's localized picker. On desktop the time field accepts
 * keyboard adjustments and partially typed values before validation. */
function CalendarField({ kind, ...field }: {
  kind: "date" | "time";
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const [touch] = useState(() => typeof matchMedia === "function" && matchMedia("(pointer: coarse), (max-width: 40rem)").matches);
  if (!touch) return <BasedField {...field} />;
  return <label className="event-picker">
    <span>{field.label}</span>
    <input type={kind} value={field.value} onChange={e=>field.onChange(e.currentTarget.value)} />
  </label>;
}

export function repeatLabel(rule: EventRecurrence) {
  const pace = rule.interval && rule.interval > 1 ? "every " + rule.interval + " " + units[rule.frequency] : rule.frequency;
  const days = rule.weekdays?.length ? " on " + rule.weekdays.map((n) => dayNames[n]).join(", ") : "";
  return "Repeats " + pace + days + (rule.until ? " until " + rule.until : "");
}

export interface RepeatDraft {
  frequency: EventRecurrence["frequency"] | "none";
  interval: string;
  until: string;
  additionalDays: number[];
}

export function initRepeat(rule: EventRecurrence | undefined, anchor: string): RepeatDraft {
  return {
    frequency: rule?.frequency ?? "none", interval: String(rule?.interval ?? 1),
    until: rule?.until ?? "", additionalDays: rule?.weekdays?.filter((d) => d !== weekday(anchor)) ?? [],
  };
}

export function readRepeat(rule: RepeatDraft, day: string): EventRecurrence | null | string {
  const { frequency, interval, additionalDays } = rule;
  if (frequency === "none") return null;
  if (!/^\d{1,3}$/.test(interval) || !+interval) return "Choose a repeat interval from 1 to 999.";
  const until = rule.until.trim();
  if (until && (weekday(until) === undefined || until < day.trim())) return "Choose a valid last date on or after the first event.";
  const start = weekday(day);
  if (start === undefined) return "Check the first date.";
  const weekdays = [...new Set([start, ...additionalDays])].sort((a,b) => a - b);
  return { frequency, interval: Number(interval), ...(until ? { until } : {}),
    ...(frequency === "weekly" && weekdays.length > 1 ? { weekdays } : {}) };
}

export function RepeatPicker({ value, onChange, day }: { value: RepeatDraft; onChange: (v: RepeatDraft) => void; day: string }) {
  const anchor = weekday(day);
  return <>
    <BasedPicker label="Repeat" options={repeats} value={value.frequency} defaultValue="none"
      onChange={(id) => onChange({ ...value, frequency: id as RepeatDraft["frequency"] })} />
    {value.frequency !== "none" ? <div className="event-repeat">
      <div className="event-clock-row">
        <BasedField label={"Every (" + units[value.frequency] + ")"} inputMode="numeric" value={value.interval}
          onChange={(v) => onChange({ ...value, interval: v })} />
        <CalendarField kind="date" label="Last date" placeholder="No end date" value={value.until} onChange={(v) => onChange({ ...value, until: v })} />
      </div>
      {value.frequency === "weekly" ? <div className="event-strip" role="group" aria-label="Repeat on">
        {[1,2,3,4,5,6,0].map((d) => <BasedCheck key={d} label={dayNames[d]!} checked={anchor === d || value.additionalDays.includes(d)}
          disabled={anchor === d} onChange={(on) => onChange({ ...value, additionalDays: on
            ? [...value.additionalDays, d] : value.additionalDays.filter((n) => n !== d) })} />)}
      </div> : null}
    </div> : null}
  </>;
}

export interface Choice { id: string; label: string }
const searchText = (s: string) => s.toLowerCase().replace(/[_/\s]+/g, " ").trim();

/** Keep the short picker for common choices. Large lists get an inline, searchable object chooser. */
export function EventChoice({ label, selected, items, pick, usual = "", none }: {
  label: string; selected: string; items: Choice[]; pick: (id: string) => void;
  /** Steht der übliche Wert (`usual`) da, zeigt die Pille nur diesen Text. */ usual?: string; none?: string | undefined;
}) {
  const [search, setSearch] = useState<string>();
  const q = searchText(search ?? "");
  const filtered = search !== undefined ? items.filter((it) => searchText(it.label).includes(q)) : [];
  const active = items.find((it) => it.id === selected);
  const options = items.length <= 8 ? items : [
    ...items.slice(0, 5), ...(active && !items.slice(0, 5).includes(active) ? [active] : []),
    { id: "__search__", label: "Find " + label.toLowerCase() + "…" },
  ];
  return <>
    <BasedPicker label={label} options={options} value={selected} {...(none ? { defaultValue: usual, emptyLabel: none } : {})} onChange={(id) => {
      if (id === "__search__") setSearch("");
      else { setSearch(undefined); pick(id); }
    }} />
    {search !== undefined ? <div className="event-lookup">
      <div className="event-find">
        <BasedField label={"Find " + label.toLowerCase()} type="search" value={search} labelHidden autoFocus
          placeholder={"Find " + label.toLowerCase()} onChange={setSearch} onKeyDown={(e) => {
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setSearch(undefined); }
          }} onEnter={() => { if (filtered.length === 1) { pick(filtered[0]!.id); setSearch(undefined); } }} />
        <BasedButton label="Cancel search" variant="ghost" onClick={() => setSearch(undefined)} />
      </div>
      <div className="event-options">
        {filtered.length ? <BasedShowMore items={filtered} limit={6}>{(shown) => shown.map((it) =>
          <BasedLinkRow key={it.id} label={it.label} onClick={() => { pick(it.id); setSearch(undefined); }} />)}</BasedShowMore> :
          <p role="status" className="t-desc">No matches</p>}
      </div>
    </div> : null}
  </>;
}

export function zoneOptions(current: string): Choice[] {
  const zones = new Set([deviceZone(), "UTC", "Europe/London", "America/New_York", "America/Los_Angeles", current,
    "Europe/Vienna", "Europe/Berlin", "Europe/Zurich", "Asia/Tokyo", "Asia/Kolkata", "Australia/Sydney"]);
  for (const id of Intl.supportedValuesOf?.("timeZone") ?? []) zones.add(id);
  return [...zones].map((id) => ({ id, label: displayZone(id) }));
}

export function EventTiming({ time, change, onEditing }: {
  time: TimeDraft; change: (next: TimeDraft) => void; onEditing: (editing: boolean) => void;
}) {
  const duration = durationUnits(time);
  const lastLength = useRef(duration || 60);
  const [custom, setCustom] = useState<string>();
  const zones = useMemo(() => zoneOptions(time.zone), [time.zone]);
  const minutes = time.allDay ? [1,2,3,7,14] : [15,30,45,60,90,120];
  const options = [...new Set(duration ? [...minutes, duration] : minutes)].sort((a,b) => a-b)
    .map((n) => ({ id: String(n), label: durationLabel(n, time.allDay) }));
  if (!duration) options.unshift({ id: "", label: "Choose…" });
  options.push({ id: "custom", label: "Custom…" });
  const selected = custom === undefined ? undefined : durationValue(custom, time.allDay);
  const actual = readRange(time);
  const edit = (raw?: string) => { setCustom(raw); onEditing(raw !== undefined); };
  const patch = (next: TimeDraft) => {
    edit();
    const n = durationUnits(next);
    if (n) lastLength.current = n;
    change(next);
  };
  const shift = (values: Partial<TimeDraft>) => patch(applyDuration({ ...time, ...values }, lastLength.current));
  const key = (field: "from" | "to") => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    if (typeof actual === "string" || e.metaKey || e.altKey || e.ctrlKey) return;
    e.preventDefault();
    const delta = (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 15 : 1) * 60_000;
    const startMs = actual.startMs + (field === "from" ? delta : 0);
    const endMs = actual.endMs + delta;
    if (endMs > startMs) patch(readTime({ startMs, endMs, allDay: false, zone: time.zone }));
  };
  const apply = () => { if (selected) patch(applyDuration(time, selected)); };
  return <>
    <div className="event-dates" data-timed={time.allDay ? undefined : ""}>
      <div className="event-start">
        <CalendarField kind="date" label="Date" value={time.day} placeholder="YYYY-MM-DD" onChange={(day) => shift({ day })} />
        {!time.allDay ? <CalendarField kind="time" label="Start" value={time.from} placeholder="09:00" onChange={(from) => shift({ from })} onKeyDown={key("from")} /> : null}
      </div>
      <div className="event-start">
        <CalendarField kind="date" label="End date" value={time.endDay} placeholder="YYYY-MM-DD" onChange={(endDay) => patch({ ...time, endDay })} />
        {!time.allDay ? <CalendarField kind="time" label="End" value={time.to} placeholder="10:00" onChange={(to) => patch({ ...time, to })} onKeyDown={key("to")} /> : null}
      </div>
    </div>
    <div className="event-strip">
      <BasedCheck label="All day" checked={time.allDay} onChange={() => patch(toggleAllDay(time))} />
      <BasedPicker label="Duration" brief options={options} value={duration ? String(duration) : ""} onChange={(id) => {
        if (id === "custom") edit("");
        else if (id) patch(applyDuration(time, Number(id)));
      }} />
      {!time.allDay ? <EventChoice label="Time zone" selected={time.zone} items={zones} usual={deviceZone()} none="Time zone"
        pick={(zone) => shift({ zone })} /> : null}
    </div>
    {custom !== undefined ? <div className="event-find">
      <BasedField label="Custom duration" autoFocus value={custom} placeholder={time.allDay ? "3 days" : "1h 30m"} onChange={edit}
        onEnter={apply} error={custom && !selected ? time.allDay ? "Use days or weeks." : "Use minutes or hours." : undefined} />
      <BasedButton label="Apply" onClick={apply} disabled={!selected} />
      <BasedButton label="Cancel" variant="ghost" onClick={() => edit()} />
    </div> : null}
    <LocalTime time={time} />
  </>;
}

export function localTimeText(time: TimeDraft) {
  if (time.allDay || time.zone === deviceZone()) return undefined;
  const actual = readRange(time);
  if (typeof actual === "string") return undefined;
  const own = readTime({ ...actual, allDay: false });
  return `${displayZone(own.zone)} · ${own.day} ${own.from} – ${own.day !== own.endDay ? own.endDay + " " : ""}${own.to}`;
}

export function LocalTime({ time }: { time: TimeDraft }) {
  const text = localTimeText(time);
  return text ? <p className="t-desc">{text}</p> : null;
}
