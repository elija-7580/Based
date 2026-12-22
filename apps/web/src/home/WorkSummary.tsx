// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { dayStart, type HomeList } from "@based/brain/home";
import type { CalendarEvent } from "@based/brain/calendar";
import { BasedButton, BasedLinkRow } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { clock } from "./hooks.js";
import { daySchedule, workCounts } from "./overview.js";

export function WorkProgress({ list, onSelect }: { list: HomeList; onSelect: (key: string) => void }) {
  const counts = workCounts(list);
  const max = Math.max(1, ...counts.map(c => c.value));
  return <section className="work-progress" data-empty={counts.some(c => c.value) ? undefined : ""} aria-label="Work progress" data-testid="work-progress">
    {counts.map(c => <div key={c.label} data-tone={c.tone}>
      {c.first ? <BasedButton variant="ghost" label={c.label} icon={<strong>{c.value}</strong>}
        ariaLabel={`Preview first of ${c.value} · ${c.label}`}
        onClick={() => { if (c.first) onSelect(c.first); }} />
        : <span className="work-zero"><strong>0</strong>{c.label}</span>}
      <span className="work-track" aria-hidden="true"><i style={{ width: c.value / max * 100 + "%" }} /></span>
    </div>)}
  </section>;
}

export function DaySchedule({ events, date, now, onEvent, barOnly = false }: {
  /** Die Termine stehen schon in der Liste daneben: hier nur der Tagesbalken. */
  barOnly?: boolean;
  events: readonly CalendarEvent[]; date: number; now: number; onEvent: (event: CalendarEvent) => void;
}) {
  const items = daySchedule(events, date);
  const end = dayStart(date, 1);
  const percent = (time: number) => Math.min(100, Math.max(0, (time - date) / (end - date) * 100));
  const hours = (ms: number) => ms < date ? "00:00" : ms >= end ? "24:00" : clock(ms);
  const range = (e: CalendarEvent) => e.allDay ? "All day" : hours(e.startMs) + " – " + hours(e.endMs);
  const timed = items.filter(e => !e.allDay);
  const day = date === dayStart(now) ? "Today" : new Date(date).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });
  return <section className="overview-schedule" aria-label="Day schedule" data-testid="overview-schedule">
    <div className="work-heading"><h3 className="t-label">{day}</h3>
      <span className="t-meta">{items.length === 0 ? "No events" : items.length === 1 ? "1 event" : items.length + " events"}</span></div>
    {timed.length > 0 && <div className="schedule-hours" aria-hidden="true">
      <div className="work-track">
        {timed.map(e => <i key={e.id + e.startMs} data-free={e.free || undefined} title={range(e) + " · " + e.title}
          style={{ left: percent(e.startMs) + "%", width: (percent(e.endMs) - percent(e.startMs)) + "%" }} />)}
        {now >= date && now < end && <b style={{ left: percent(now) + "%" }} />}
      </div>
      <div className="t-meta"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
    </div>}
    {barOnly ? null : items.map(e => <div key={e.id + e.startMs} data-elapsed={e.endMs <= now || undefined}>
      <BasedLinkRow label={e.title} snippet={[range(e), e.location || e.calendar].filter(Boolean).join(" · ")}
        icon={<Icon name="calendar" size={16} />} onClick={() => onEvent(e)} />
    </div>)}
  </section>;
}
