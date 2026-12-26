// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Board mit Bahnen, das das System zeichnet (iPhone-App, ListLanes.swift): Bahnen untereinander zum Zuklappen, darin die
// Spalten nebeneinander. Aufgeteilt wird wie im Browser (logic/lanes.ts).
import type { Block, DatabaseView } from "@based/core";
import type { CircleState } from "@based/ui";
import { cellID, type BoardLane } from "../logic/lanes.js";
import type { SystemGroup, SystemRow } from "./SystemList.js";

/** Eine Bahn. Ihre Spalten tragen die Kennung der Zelle (`cellID`): `onAdd`, `onMove` und `onMore` nehmen sie statt der Gruppe. */
export interface SystemLane { id: string; title: string; state?: CircleState; count: number; open: boolean; groups: SystemGroup[] }

/** So viele Karten zeigt eine Zelle zuerst: Eine volle Spalte soll die nächste Bahn nicht aus dem Bild schieben. */
export const CELL = 5;
/** So viele kommen je Tipp auf „n more“ dazu. */
export const CELL_MORE = 20;

/** Zugeklappte Bahnen je Ansicht. Der Schirm der Hülle bleibt stehen, während man in einer Karte liest; die Bahnen auch. */
const shut = new Map<string, ReadonlySet<string>>();
export const shutLanes = (view: Pick<DatabaseView, "id">): ReadonlySet<string> => shut.get(view.id) ?? new Set();
export function toggleLane(view: Pick<DatabaseView, "id">, lane: string): ReadonlySet<string> {
  const next = new Set(shutLanes(view));
  if (!next.delete(lane)) next.add(lane);
  shut.set(view.id, next);
  return next;
}

/**
 * Bahnen, bis `limit` Karten beisammen sind; `more`: darunter folgen weitere. Zugeklappte kosten nichts, deshalb steht ihr
 * Kopf immer da, sobald die Bahn davor passt.
 */
export function describeLanes(lanes: readonly BoardLane[], from: {
  closed: ReadonlySet<string>; limit: number; cells: ReadonlyMap<string, number>;
  laneState: (id: string) => CircleState | undefined; state: (id: string) => CircleState | undefined; row: (row: Block) => SystemRow;
}): { lanes: SystemLane[]; more: boolean } {
  const out: SystemLane[] = [];
  let told = 0;
  for (const { group, columns } of lanes) {
    if (told >= from.limit) return { lanes: out, more: true };
    const open = !from.closed.has(group.id), state = from.laneState(group.id);
    out.push({
      id: group.id, title: group.title, ...(state ? { state } : {}), count: columns.reduce((n, c) => n + c.rows.length, 0), open,
      groups: open ? columns.map((c) => {
        const id = cellID(group.id, c.id), rows = c.rows.slice(0, from.cells.get(id) ?? CELL).map(from.row), mark = from.state(c.id);
        told += rows.length;
        return { id, title: c.title, ...(mark ? { state: mark } : {}), count: c.rows.length, open: true, rows };
      }) : [],
    });
  }
  return { lanes: out, more: false };
}
