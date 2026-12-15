// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Calendar“ (Elija 11.12.2026: Aufbau wie Macro, ein Eintrag je Bereich in der Leiste): die Termine aller
// verbundenen Kalender für heute und die nächsten Tage, ungekürzt. Dieselbe Liste wie auf der Startseite
// (Agenda.tsx); verbunden wird unter Einstellungen → Connected accounts.
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { useEffect, useMemo, useState, useSyncExternalStore, useContext } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import type { CalendarEvent } from "@based/brain/calendar";
import { BasedButton, BasedEmpty, BasedIconButton, BasedNavRow, BasedToast } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { commandVisible } from "../shell/beta.js";
import { AreaSection, AreaSidebar } from "../shell/areaSidebar.js";
import type { Route } from "../shell/router.js";
import { Agenda } from "./Agenda.js";
import { calendarStore } from "./store.js";
import { caldavStore } from "./caldav.js";
import { EventDialog } from "./EventDialog.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { useCreateIntent } from "../shell/createIntent.js";
import { editableRows, shownWeek, type CalendarPick } from "./view.js";

/** Beginn der Woche `offset` ab heute (sieben Tage ab heute 0:00, wie die Liste „next 7 days“). */
export function weekStart(nowMs: number, offset: number): number {
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset * 7);
  return d.getTime();
}
const weekLabel = (fromMs: number) => {
  const to = new Date(fromMs); to.setDate(to.getDate() + 6);
  const f = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `${f(new Date(fromMs))} – ${f(to)}`;
};

/** Mehr Termine hat keine Woche; die Liste rollt. */
const ALL_ROWS = 500;

export function CalendarScreen({ onNavigate }: { onNavigate: (r: Route) => void }) {
  const store = calendarStore();
  const s = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => { void store.refresh(); }, [store]);
  useEffect(() => { void caldavStore().load(true); }, []);
  const count = s.calendars.length + s.writable.length;
  const canWrite = s.writable.some((c) => !c.readOnly);
  // Tastatur (11.12.2026: alles tastaturbasiert): n neu, j/k wählt einen änderbaren Termin, Enter ändert ihn.
  const [dialog, setDialog] = useState<{ event?: CalendarEvent } | undefined>();
  // „Neu… → Event“ aus der Hülle (shell/createIntent.ts); ohne beschreibbaren Kalender zeigt die Seite „Connect“.
  useCreateIntent("event", () => { if (canWrite) setDialog({}); }, s.loaded);
  const [sel, setSel] = useState<string | undefined>();
  // Andere Wochen (14.12.2026: bisher zeigte der Kalender nur die nächsten sieben Tage): [ und ] blättern, T heute.
  const [offset, setOffset] = useState(0);
  const [loadedWeek, setWeek] = useState<{ fromMs: number; events: CalendarEvent[] }>();
  const wantFrom = weekStart(Date.now(), offset);
  useEffect(() => {
    if (offset === 0) { setWeek(undefined); return; }
    let alive = true;
    const fromMs = weekStart(Date.now(), offset), toMs = weekStart(Date.now(), offset + 1);
    void Promise.all([store.eventsBetween(fromMs, toMs).catch(() => []), caldavStore().eventsBetween(fromMs, toMs).catch(() => [])])
      .then(([a, b]) => { if (alive) setWeek({ fromMs, events: [...a, ...b] }); });
    return () => { alive = false; };
  }, [offset, store, s.events]);
  // Audit A05: nur die Antwort für die angefragte Woche zählt; bis dahin „Loading“ statt der alten Termine.
  const week = offset === 0 ? undefined : shownWeek(wantFrom, loadedWeek);
  // Leiste des Bereichs: alle Kalender oder einer davon, per Kennung (A06: Namen können doppelt sein).
  // Ein entfernter Kalender fällt zurück auf „alle“.
  const [picked, setPicked] = useState<string | undefined>();
  const choices: CalendarPick[] = useMemo(() => [...s.writable, ...s.calendars].map((c) => ({ id: c.id, name: c.name })), [s.writable, s.calendars]);
  const only = choices.find((c) => c.id === picked);
  const [notice, showToast] = useState<string | undefined>();
  // Audit A02: j/k und Enter gehen über genau die Termine, die die Liste gerade zeigt.
  const editable = useMemo(() => editableRows(week ? week.events : s.events, only, Date.now()), [week?.events, s.events, only]);
  useEffect(() => { if (sel !== undefined && !editable.some((e) => e.id === sel)) setSel(undefined); }, [editable, sel]);
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const paneActive = useContext(ActivePane);
  useEffect(() => {
    if (!paneActive) return;
    const on = (e: KeyboardEvent) => {
      if (dialog || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || ownsPlainKeys(e.target) || document.querySelector("dialog[open], [role=dialog]")) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k === "n" && canWrite) { e.preventDefault(); setDialog({}); }
      else if ((k === "j" || k === "k") && editable.length) {
        e.preventDefault();
        const i = editable.findIndex((x) => x.id === sel);
        setSel(editable[Math.max(0, Math.min(editable.length - 1, i < 0 ? 0 : i + (k === "j" ? 1 : -1)))]!.id);
      } else if (k === "Enter" && sel) { const ev = editable.find((x) => x.id === sel); if (ev) { e.preventDefault(); setDialog({ event: ev }); } }
      else if (k === "Escape" && sel) setSel(undefined);
      else if (k === "[" || k === "]") { e.preventDefault(); setOffset((o) => o + (k === "]" ? 1 : -1)); }
      else if (k === "t" && offset !== 0) { e.preventDefault(); setOffset(0); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [dialog, canWrite, editable, sel, paneActive, offset]);
  const pick = (ev: CalendarEvent) => {
    setSel(ev.id);
    if (ev.locked) showToast("This event has guests or repeats. Change it in your calendar app.");
    else setDialog({ event: ev });
  };
  const settings = () => onNavigate({ name: "settings", page: "my-connections" });
  return (
    <div className="content" data-testid="calendar-screen">
      <AreaKeys testID="calendar-keys" hints={[{ keys: "J / K", label: "move" }, { keys: "Enter", label: "edit" }, { keys: "N", label: "new event" }, { keys: "[ / ]", label: "week" }, { keys: "T", label: "today" }]} />
      <AreaSidebar label="Calendar">
        <AreaSection label="Calendars">
          <BasedNavRow label="All calendars" icon={<Icon name="calendar" size={16} />} current={!only} onClick={() => setPicked(undefined)} testID="calendar-all" />
          {s.writable.map((c) => (
            <BasedNavRow key={c.id} label={c.name} icon={<Icon name="calendar" size={16} />} current={only?.id === c.id} onClick={() => setPicked(c.id)} />
          ))}
          {s.calendars.map((c) => (
            <BasedNavRow key={c.id} label={c.name} icon={<Icon name="calendar" size={16} />} count={c.events} current={only?.id === c.id} onClick={() => setPicked(c.id)} />
          ))}
        </AreaSection>
        {commandVisible("calls") ? <AreaSection label="Meetings">
          <BasedNavRow label="Calls" icon={<Icon name="phone" size={16} />} onClick={() => onNavigate({ name: "calls" })} />
        </AreaSection> : null}
        <AreaSection label="Accounts">
          <BasedNavRow label={count === 0 ? "Connect a calendar" : "Manage calendars"} icon={<Icon name={count === 0 ? "plus" : "settings"} size={16} />} onClick={settings} />
        </AreaSection>
      </AreaSidebar>
      <div className="column">
        <header className="trash-head">
          <div className="trash-title">
            <h1 className="t-heading">Calendar</h1>
            <p className="t-meta" data-head-count="" data-testid="calendar-count">{!s.loaded ? "" : count === 0 ? "No calendars connected" : `${count === 1 ? "1 calendar" : `${count} calendars`} · ${offset === 0 ? "next 7 days" : weekLabel(weekStart(Date.now(), offset))}`}</p>
          </div>
          {count > 0 ? (
            <span className="calendar-week" role="group" aria-label="Week">
              <BasedIconButton label="Previous week" tooltip="Previous week ([)" icon={<Icon name="back" size={16} />} onClick={() => setOffset((o) => o - 1)} />
              <BasedButton label="Today" variant="ghost" disabled={offset === 0} keys="T" onClick={() => setOffset(0)} />
              <BasedIconButton label="Next week" tooltip="Next week (])" icon={<Icon name="forward" size={16} />} onClick={() => setOffset((o) => o + 1)} />
            </span>
          ) : null}
          {canWrite ? <BasedButton label="New event" variant="primary" onClick={() => setDialog({})} /> : null}
          <BasedButton label={count === 0 ? "Connect a calendar" : "Manage calendars"} variant={count === 0 ? "primary" : "secondary"} onClick={settings} />
        </header>
        {s.loaded && count === 0 ? (
          <BasedEmpty icon={<Icon name="calendar" />} title="No calendars connected" description="Connect iCloud to see and change your events here, or any calendar with its iCalendar link to read it. Events show here and on Home, and agents can use them." action={{ label: "Connect a calendar", onClick: settings }} testID="calendar-empty" />
        ) : (
          <Agenda rows={ALL_ROWS} testID="calendar-agenda" selected={sel} onPick={pick} {...(only ? { only } : {})} {...(week ? { week } : {})} />
        )}
      </div>
      <BasedToast open={notice !== undefined} onClose={() => showToast(undefined)} testID="calendar-toast">{notice ?? ""}</BasedToast>
      {dialog ? <EventDialog event={dialog.event} calendars={s.writable} onClose={(m) => { setDialog(undefined); if (m) showToast(m); }} /> : null}
    </div>
  );
}
