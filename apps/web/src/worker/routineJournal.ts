// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ereignisse in der Ruhezeit einer Routine überleben das Schließen der App. Der Server hält sie in einer eigenen
// Tabelle (apps/server/src/routine-journal.ts), die App in einem `meta`-Wert der lokalen Datei: gehört dem Gerät, geht
// nicht in den Sync, eine ältere App liest daran vorbei.
import type { PendingRoutineEvent, RoutineJournal } from "@based/brain";

export const ROUTINE_PENDING_KEY = "routines.pending";

export interface MetaStore { meta(key: string): string | undefined; setMeta(key: string, value: string | undefined): void }

export const hasMeta = (p: unknown): p is MetaStore =>
  typeof (p as MetaStore | undefined)?.meta === "function" && typeof (p as MetaStore).setMeta === "function";

function isEvent(v: unknown): v is PendingRoutineEvent {
  const e = v as PendingRoutineEvent | null;
  return typeof e?.routineID === "string" && typeof e.event === "string" && typeof e.subjectID === "string" && typeof e.dueAt === "number" && typeof e.since === "number";
}

function read(file: MetaStore): Map<string, PendingRoutineEvent> {
  try {
    const all = Object.entries(JSON.parse(file.meta(ROUTINE_PENDING_KEY) ?? "{}") as Record<string, unknown>);
    return new Map(all.filter((x): x is [string, PendingRoutineEvent] => isEvent(x[1])));
  } catch {
    return new Map(); // unlesbar: wie eine Datei ohne Wartendes
  }
}

/** Alle Änderungen eines Arbeitsschritts werden zusammen geschrieben (ein Import legt Tausende Seiten auf einmal an). */
export function routineJournal(file: MetaStore): RoutineJournal {
  const events = read(file);
  let queued = false;
  const write = () => {
    queued = false;
    try {
      file.setMeta(ROUTINE_PENDING_KEY, events.size ? JSON.stringify(Object.fromEntries(events)) : undefined);
    } catch {
      // Platte voll oder schreibgeschützt: im Speicher wartet das Ereignis weiter, die nächste Änderung schreibt es mit
    }
  };
  const later = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(write);
  };
  return {
    load: () => [...events],
    put: (key, event) => { events.set(key, event); later(); },
    remove: (key) => { if (events.delete(key)) later(); },
    // Termine prüft im Browser der Hauptthread (tasks/runtime.ts), hier wartet dafür nichts
    calendarThrough: () => undefined,
    markCalendar: () => {},
  };
}
