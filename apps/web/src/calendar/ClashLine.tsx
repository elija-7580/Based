// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Überschneidung im Formular eines Termins (Astra, 26.12.2026, Befund 26: „Design review“ kollidierte erst nach dem
// Speichern). Eine Zeile unter den Zeiten; daneben die nächste freie Zeit desselben Tages, ein Klick übernimmt sie.
import type { CalendarEvent } from "@based/brain/calendar";
import { BasedButton } from "@based/ui/astryx";
import { nextFree } from "./availability.js";
import { clock, eventKey, nextDay, overlapping, startOfDay } from "./planner.js";

export function ClashLine({ events, range, event, whole = true, shown, use }: {
  events: readonly CalendarEvent[]; range: { startMs: number; endMs: number };
  /** Der Termin, der gerade bearbeitet wird: er steht sich nicht selbst im Weg. */
  event?: CalendarEvent | undefined;
  /** Gilt die Änderung der ganzen Serie? Sonst stehen ihre anderen Vorkommen sehr wohl im Weg. */
  whole?: boolean | undefined;
  /** Ist der Kalender des Termins eingeblendet? Von einem ausgeblendeten steht kein Name da. */
  shown: (e: CalendarEvent) => boolean;
  use: (startMs: number, endMs: number) => void;
}) {
  const others = events.filter((e) => !e.allDay && !(event && (eventKey(e) === eventKey(event) || (whole && !!event.seriesID && e.seriesID === event.seriesID))));
  const hits = overlapping(others, range.startMs, range.endMs);
  if (!hits.length) return null;
  const first = hits.find(shown);
  const rest = hits.length - 1;
  const free = nextFree(others, range.startMs, range.endMs, nextDay(startOfDay(range.startMs)));
  return <div className="event-clash" role="status" data-testid="event-clash">
    <span className="t-desc">Overlaps {first ? `${first.title} · ${clock(first.startMs)} – ${clock(first.endMs)}` : "an event in a hidden calendar"}{rest ? ` and ${rest} more` : ""}</span>
    {free ? <BasedButton variant="ghost" label={`Use ${clock(free.startMs)} – ${clock(free.endMs)}`} ariaLabel={`Use the next free time, ${clock(free.startMs)} – ${clock(free.endMs)}`} onClick={() => use(free.startMs, free.endMs)} /> : null}
  </div>;
}
