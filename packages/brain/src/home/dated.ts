// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Seiten mit Datum im Kalender (Elija, 24.12.2026: „wenn man dann gewisse Seiten auch im Kalender sieht“).
// Jede Datenbank mit einer Datums-Property kann ihre Zeilen in den Kalender geben; welche, wählt man dort je Gerät.
// Aufgabenlisten (mit Checkbox oder Status samt Erledigt-Gruppe) zählen nicht: ihre Zeilen stehen schon als fällige
// Aufgaben am Tag (`dueItems`). Rein lesend, ohne DOM.
import { isTrashed, plainText, resolveDate, rowsOf, titleOf, type DateValue, type WorkspaceStore } from "@based/core";
import { SWIFT_EPOCH_MS } from "../agents/records.js";
import { CRM_BLOCK_ID } from "../crm/customers.js";
import { doneValue } from "./due.js";

export interface DatedSource { databaseID: string; title: string; property: string }
export interface DatedPage {
  rowID: string;
  title: string;
  databaseID: string;
  databaseTitle: string;
  /** Beginn (ms seit 1970); ganztägig = lokale Mitternacht des Tages. */
  startMs: number;
  /** Ende, ausschließend; ganztägig = Mitternacht nach dem letzten Tag. */
  endMs: number;
  allDay: boolean;
}

const toMs = (swift: number) => swift * 1000 + SWIFT_EPOCH_MS;
const HOUR = 3_600_000;
/** Mitternacht nach dem Tag, in der Zone des Geräts. Nicht + 24 h: am Tag der Zeitumstellung hat der Tag 23 oder 25 Stunden. */
const dayAfter = (ms: number) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(); };

function sources(store: WorkspaceStore) {
  const out = [];
  for (const db of store.databases.values()) {
    if (!store.blocks.has(db.blockID) || isTrashed(store, db.blockID)) continue;
    if (store.blocks.get(db.blockID)?.parent === "b:" + CRM_BLOCK_ID) continue;
    // Dieselbe Wahl wie bei Fälligem: bei mehreren Datums-Spalten zählt die Frist, sonst die erste.
    const dates = db.properties.filter((p) => p.type === "date");
    const date = dates.find((p) => /^(due|due date|deadline|fällig|fällig am|frist)$/i.test(p.name.trim())) ?? dates[0];
    if (!date || doneValue(db)) continue;
    out.push({ db, date, title: plainText(db.title) || "Untitled" });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title) || (a.db.id < b.db.id ? -1 : 1));
}

/** Datenbanken, deren Seiten im Kalender stehen können, nach Namen. */
export function datedSources(store: WorkspaceStore): DatedSource[] {
  return sources(store).map(({ db, date, title }) => ({ databaseID: db.id, title, property: date.name }));
}

/** Seiten der gewählten Datenbanken, deren Datum das Fenster [fromMs, toMs) berührt, nach Beginn (höchstens `limit`). */
export function datedPages(store: WorkspaceStore, fromMs: number, toMs_: number, databaseIDs: readonly string[], limit = 300): DatedPage[] {
  const out: DatedPage[] = [];
  const wanted = new Set(databaseIDs);
  for (const { db, date, title } of sources(store)) {
    if (!wanted.has(db.id)) continue;
    for (const row of rowsOf(store, db.id)) {
      if (row.props?.isTemplate) continue;
      const raw = (row.values?.[date.id] as { date?: { _0?: DateValue } } | undefined)?.date?._0;
      if (!raw || typeof raw.start !== "number") continue;
      const v = resolveDate(raw);
      const startMs = toMs(v.start);
      // Ohne Uhrzeit ist das Ende der letzte Tag (einschließend); mit Uhrzeit ohne Ende dauert es eine Stunde.
      const endMs = v.includeTime ? Math.max(startMs + 15 * 60_000, v.end === undefined ? startMs + HOUR : toMs(v.end))
        : dayAfter(Math.max(startMs, v.end === undefined ? startMs : toMs(v.end)));
      if (endMs <= fromMs || startMs >= toMs_) continue;
      out.push({ rowID: row.id, title: titleOf(store, row.id) || "Untitled", databaseID: db.id, databaseTitle: title, startMs, endMs, allDay: !v.includeTime });
    }
  }
  out.sort((a, b) => a.startMs - b.startMs || (a.rowID < b.rowID ? -1 : 1));
  return out.slice(0, limit);
}
