// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bahnen eines Boards und Untergruppen einer Tabelle (`swimlanePropertyID`), rein und ohne React: im Browser zeichnet sie Board.tsx, in der iPhone-App
// beschreibt sie layouts/SystemLanes.ts. Beide lesen dieselbe Aufteilung.
import { propertyOf, valueForGroup, type Block, type Database, type DatabaseView, type FilterGroup, type PropertySchema, type PropertyValue, type QueryEngine, type RowGroup } from "@based/core";
import { scoped } from "./filters.js";

export interface BoardLane { group: RowGroup; /** Die Spalten des Boards mit den Zeilen dieser Bahn. */ columns: RowGroup[] }

/** Property der Bahnen; keine, wenn das Board schon nach ihr gruppiert ist. */
export function laneProperty(db: Database, view: DatabaseView): PropertySchema | undefined {
  const prop = view.swimlanePropertyID ? propertyOf(db, view.swimlanePropertyID) : undefined;
  return prop && prop.id !== view.groupBy?.propertyID ? prop : undefined;
}

/** Gruppen der Bahn-Property (aus der Engine, wie Spalten) mit den Zeilen des Ergebnisses, leere fallen weg. */
export function boardLanes(engine: QueryEngine, view: DatabaseView, scope: FilterGroup | undefined, prop: PropertySchema, groups: readonly RowGroup[]): BoardLane[] {
  const byLane = engine.run({ ...scoped(view, scope), groupBy: { propertyID: prop.id }, sorts: view.sorts ?? [] }, "").groups ?? [];
  // Mit zwei Tags steht eine Karte in beiden Bahnen, wie in den Spalten auch.
  const lanesOf = new Map<string, string[]>();
  for (const g of byLane) for (const r of g.rows) { const at = lanesOf.get(r.id); if (at) at.push(g.id); else lanesOf.set(r.id, [g.id]); }
  // Je Spalte einmal durchgehen: 20 Bahnen × 6 Spalten × 1.000 Zeilen wären sonst 120.000 Vergleiche bei jeder Änderung.
  const columns = groups.filter((g) => g.id !== "" || g.rows.length > 0).map((column) => {
    const rows = new Map<string, Block[]>();
    for (const r of column.rows) for (const lane of lanesOf.get(r.id) ?? []) { const at = rows.get(lane); if (at) at.push(r); else rows.set(lane, [r]); }
    return { column, rows };
  });
  return byLane.map((group) => ({ group, columns: columns.map(({ column, rows }) => ({ ...column, rows: rows.get(group.id) ?? [] })) }))
    .filter((l) => l.columns.some((c) => c.rows.length > 0));
}

/** Zelle eines Boards mit Bahnen als eine Kennung (für die Hülle der iPhone-App). */
const BETWEEN = "\u001f";
export const cellID = (lane: string, group: string) => lane + BETWEEN + group;
export function cellOf(id: string): { lane: string; group: string } | undefined {
  const at = id.indexOf(BETWEEN);
  return at < 0 ? undefined : { lane: id.slice(0, at), group: id.slice(at + 1) };
}

/**
 * Untergruppen einer Tabelle: dieselbe Aufteilung, nur je Gruppe statt je Bahn. Die Kennung trägt Gruppe und Untergruppe
 * (`cellID`), denn dieselbe Untergruppe steht unter mehreren Gruppen.
 */
export function subGroups(engine: QueryEngine, view: DatabaseView, scope: FilterGroup | undefined, prop: PropertySchema, groups: readonly RowGroup[]): ReadonlyMap<string, RowGroup[]> {
  const out = new Map<string, RowGroup[]>();
  for (const { group, columns } of boardLanes(engine, view, scope, prop, groups)) for (const c of columns) {
    if (!c.rows.length) continue;
    const sub = { ...group, id: cellID(group.id, c.id), rows: c.rows }, at = out.get(c.id);
    if (at) at.push(sub); else out.set(c.id, [sub]);
  }
  return out;
}

/** Werte einer neuen Karte bekommen den Wert ihrer Bahn dazu; in der Bahn „No …“ gerade keinen. */
export function withLane(values: Record<string, PropertyValue>, prop: PropertySchema, laneID: string): Record<string, PropertyValue> {
  const out = { ...values };
  const value = valueForGroup({ id: "", type: "page", parent: "", sk: "", createdAt: 0, updatedAt: 0 }, prop, undefined, laneID);
  if (value) out[prop.id] = value;
  else if (value === null) delete out[prop.id];
  return out;
}
