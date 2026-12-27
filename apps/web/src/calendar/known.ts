// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verbundene Kalender, die gerade fehlen (Anbieter oder Server antwortet nicht). Based merkt sich je Gerät Namen und eine
// undurchsichtige Kennung, nie die Adresse. So sagt „New event“, dass „Work“ fehlt, statt still woanders zu speichern.
import { derivedID } from "@based/core";

type Known = { id: string; name: string };
type Writable = { id: string; name: string; readOnly: boolean };

/** Dieselbe Kennung wie bei den ausgeblendeten Kalendern (`hiddenCalendarIDs`). */
export const calendarKey = (id: string): string => derivedID("visible-calendar", id);

/** Der neue Stand. `partial`: ein Konto fehlt gerade, dann bleiben seine Kalender bekannt. */
export function rememberCalendars(known: readonly Known[], now: readonly Writable[], partial: boolean): Known[] {
  const here = now.filter((c) => !c.readOnly).map((c) => ({ id: calendarKey(c.id), name: c.name }));
  if (!partial) return here;
  const fresh = new Map(here.map((c) => [c.id, c])), gone = new Set(now.filter((c) => c.readOnly).map((c) => calendarKey(c.id)));
  const kept = known.filter((c) => !gone.has(c.id)).map((c) => { const f = fresh.get(c.id); fresh.delete(c.id); return f ?? c; });
  return [...kept, ...fresh.values()];
}

/** Was gerade fehlt, und ob es der Kalender ist, in den „New event“ sonst schriebe. */
export interface MissingCalendars { names: string[]; usual?: string | undefined; why: string }
export function missingCalendars(known: readonly Known[], writable: readonly Writable[], hidden: readonly string[], answered: boolean): MissingCalendars | undefined {
  const here = new Set(writable.map((c) => calendarKey(c.id)));
  const missing = known.filter((c) => !here.has(c.id));
  if (!missing.length) return undefined;
  const first = known.find((c) => !hidden.includes(c.id));
  return { names: missing.map((c) => c.name), usual: first && !here.has(first.id) ? first.name : undefined, why: answered ? "is not reachable" : "has not answered yet" };
}
/** „Work is not reachable. This event is saved in Based only.“ */
export const savedInstead = (missing: MissingCalendars | undefined, target: Known | undefined, local: boolean): string =>
  missing?.usual && target ? `${missing.usual} ${missing.why}. This event is saved in ${target.name}${local ? " only" : ""}.` : "";
