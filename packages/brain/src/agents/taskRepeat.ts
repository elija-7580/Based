// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wiederholung von Aufgaben (Abnahme 22.12.2026). Eine Aufgabe mit „Repeat“ (Daily, Weekdays, Weekly, Monthly, Yearly)
// bekommt beim Erledigen eine Nachfolgerin mit dem nächsten Termin; die erledigte Zeile bleibt als
// Verlauf stehen. So gilt sie auf jedem Weg (Tabelle, Board, Home, Agent), weil sie am Stand der Zeile hängt und nicht
// am Knopf.
//
// Ohne Gedächtnis gebaut: die Kennung der Nachfolgerin ist aus der Zeile abgeleitet. Zwei Geräte (oder Gerät und
// Server) legen dieselbe Zeile an, ein zweites Erledigen legt nichts doppelt an, und eine gelöschte Nachfolgerin (im
// Papierkorb) beendet die Reihe. Die erledigte Zeile selbst wird nicht angefasst – sonst ließe sich das Erledigen
// nicht mehr zurücknehmen (Undo dreht nur zurück, was seither unverändert ist). Wird es zurückgenommen und die
// Nachfolgerin ist noch unberührt, verschwindet sie wieder.
//
// Datenformat: keine neue Form. Zeile, Datumswert (mit `day`, BSD-578) und Auswahl-Option gab es schon.
import {
  addRow, calendarDayStart, databaseOfRow, deleteForever, derivedID, isTaskTracker, isTrashed, localDay, nextRepeatDay, personRef, plainText, pv, repeatProperty,
  taskRepeat, valueCase, values, type Block, type Database, type PropertySchema, type PropertyValue, type WorkspaceStore,
} from "@based/core";
import { dueRule } from "../home/due.js";

interface DateLike { start: number; end?: number; includeTime: boolean; day?: string; endDay?: string; remind?: boolean }

/** Kennung der Aufgabe, die auf `rowID` folgt (eine je Zeile). */
export const repeatSuccessorID = (rowID: string) => derivedID("task-repeat", rowID);

const COPIED = new Set(["select", "multiSelect", "person", "number", "text", "url", "email", "phone"]);

const dateOf = (row: Block, p: PropertySchema): DateLike | undefined => {
  const c = valueCase(row.values?.[p.id]);
  return c?.[0] === "date" && c[1] && typeof (c[1] as DateLike).start === "number" ? (c[1] as DateLike) : undefined;
};
const dayOfDate = (v: DateLike) => (v.includeTime ? localDay(v.start) : v.day ?? localDay(v.start));
const utc = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
const addDays = (day: string, n: number) => new Date(utc(day) + n * 86_400_000).toISOString().slice(0, 10);

/** Datum um ganze Tage verschieben; die Uhrzeit bleibt (in der Zeitzone dieses Geräts), ein Bereich behält seine Länge. */
function shiftDate(v: DateLike, days: number): DateLike | undefined {
  const move = (sec: number, day: string | undefined) => {
    const from = v.includeTime ? localDay(sec) : day ?? localDay(sec);
    const to = addDays(from, days), base = calendarDayStart(to), fromStart = calendarDayStart(from);
    return base === undefined || fromStart === undefined ? undefined : { sec: base + (v.includeTime ? sec - fromStart : 0), day: to };
  };
  const a = move(v.start, v.day);
  if (!a) return undefined;
  const out: DateLike = { ...v, start: a.sec };
  if (!v.includeTime) out.day = a.day;
  if (v.end !== undefined) {
    const b = move(v.end, v.endDay);
    if (!b) return undefined;
    out.end = b.sec;
    if (!v.includeTime) out.endDay = b.day;
  }
  return out;
}

const statusOf = (db: Database) => db.properties.find((p) => p.type === "status");
const statusID = (row: Block, p: PropertySchema) => { const c = valueCase(row.values?.[p.id]); return c?.[0] === "status" ? (c[1] as string) : undefined; };
const firstStatus = (p: PropertySchema) => p.statusGroups?.[0]?.optionIDs[0] ?? p.options?.[0]?.id;
/** Noch nicht begonnen: kein Status oder einer aus der ersten Gruppe. */
const notStarted = (row: Block, p: PropertySchema) => { const id = statusID(row, p); return id === undefined || (p.statusGroups?.[0]?.optionIDs.includes(id) ?? id === p.options?.[0]?.id); };

/** Werte der Nachfolgerin: Auswahl, Menschen, Zahlen und Text bleiben; Status von vorn; alle Daten um `days` verschoben. */
function successorValues(row: Block, db: Database, days: number): Record<string, PropertyValue> {
  const out: Record<string, PropertyValue> = {};
  for (const p of db.properties) {
    const value = row.values?.[p.id];
    if (p.type === "status") { const first = firstStatus(p); if (first) out[p.id] = pv("status", first); continue; }
    if (value === undefined) continue;
    if (p.type === "date") { const d = dateOf(row, p), next = d && shiftDate(d, days); if (next) out[p.id] = pv("date", next); continue; }
    if (!COPIED.has(p.type)) continue;
    if (p.type === "person") {
      // Agenten und Squads beginnen sofort mit einer Aufgabe, die sie bekommen – die nächste ist aber erst später dran.
      // Wiederkehrende Arbeit für Agenten sind Zeitpläne; hier bleiben nur Menschen stehen.
      const c = valueCase(value);
      const people = c?.[0] === "person" && Array.isArray(c[1]) ? (c[1] as unknown[]).filter((x): x is string => typeof x === "string" && !personRef(x)) : [];
      if (people.length) out[p.id] = pv("person", people);
      continue;
    }
    out[p.id] = structuredClone(value);
  }
  return out;
}

// Folgeschritt, kein eigener Undo-Schritt: Undo nimmt das Erledigen zurück, und daraus folgt hier das Zurücknehmen
// der Nachfolgerin. Stünde der Schritt auf dem Stapel, legte ihn der Beobachter nach jedem Undo sofort wieder an.
const FOLLOW_UP = { undoable: false } as const;

export type RepeatResult = { created: string } | { removed: string } | undefined;

/**
 * Nach jeder Änderung an einer Zeile aufzurufen (der Beobachter der Aufgaben-Zeilen tut das): legt beim Erledigen die
 * nächste Aufgabe an oder nimmt sie beim Wiederöffnen zurück. Tut nichts, wenn nichts zu tun ist.
 */
export function repeatTask(store: WorkspaceStore, rowID: string): RepeatResult {
  if (store.isReadOnly) return undefined;
  const row = store.blocks.get(rowID);
  if (!row || !row.parent.startsWith("d:") || row.trashedAt !== undefined || row.props?.isTemplate === true || isTrashed(store, rowID)) return undefined;
  const db = databaseOfRow(store, rowID);
  if (!db || db.locked || !isTaskTracker(store.blocks.get(db.blockID))) return undefined;
  const field = repeatProperty(db), rule = dueRule(db), status = statusOf(db);
  if (!field || !rule || !status) return undefined;
  // Ohne Fälligkeit zählt der Tag des Erledigens („eine Woche danach wieder“).
  const due = dateOf(row, rule.date);
  const day = due ? dayOfDate(due) : localDay(store.now());
  const nextID = repeatSuccessorID(rowID);
  const repeat = taskRepeat(row, db);
  if (!repeat) return undefined;
  const current = statusID(row, status);
  const canceled = /cancel|abgebrochen/i.test(status.options?.find((o) => o.id === current)?.name ?? "");
  const nextDay = nextRepeatDay(day, repeat);
  if (!nextDay) return undefined;

  if (rule.isDone(row)) {
    // Gibt es die Nachfolgerin schon (auch im Papierkorb: die Reihe wurde beendet), bleibt es dabei.
    if (canceled || store.blocks.has(nextID)) return undefined;
    const days = Math.round((utc(nextDay) - utc(day)) / 86_400_000);
    const created = store.atomic("Repeat task", () =>
      addRow(store, db.id, {
        id: nextID, title: structuredClone(row.text ?? ""), position: { after: rowID },
        values: { ...successorValues(row, db, days), ...(due ? {} : { [rule.date.id]: pv("date", { ...values.parseDate(nextDay)!, includeTime: false }) }) },
      }), FOLLOW_UP);
    return created ? { created } : undefined;
  }

  // Erledigen zurückgenommen: die unberührte Nachfolgerin verschwindet (endgültig – sie entsteht beim nächsten Erledigen neu).
  const next = store.blocks.get(nextID);
  if (!next || next.parent !== row.parent || next.trashedAt !== undefined || taskRepeat(next, db) !== repeat || !notStarted(next, status)) return undefined;
  const nextDue = dateOf(next, rule.date);
  if (!nextDue || (due && dayOfDate(nextDue) !== nextDay) || plainText(next.text) !== plainText(row.text) || store.children("b:" + next.id).length > 0) return undefined;
  store.atomic("Repeat task", () => deleteForever(store, [next.id]), FOLLOW_UP);
  return { removed: next.id };
}
