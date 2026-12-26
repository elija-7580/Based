// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createContext, type RefObject } from "react";
import type { SystemPlace } from "./layouts/SystemViews.js";
import type { CellPos, CellRange } from "./logic/cellRange.js";

export interface TableVisit {
  top: number;
  left: number;
  cell: CellPos;
  selected: ReadonlySet<string>;
  range: CellRange | null;
  collapsed: Set<string>;
}
export interface TableHistory {
  restore: TableVisit | undefined;
  save: RefObject<((id: string) => TableVisit | undefined) | null>;
}
export const TableHistoryContext = createContext<TableHistory | null>(null);

// Identität des Verlaufseintrags. Kein Übersprechen zwischen Tabs oder bei frischem Öffnen.
interface Visit {
  view: string;
  search: string;
  position?: TableVisit | undefined;
  row: string;
  scrolls: { left: number; top: number }[];
  /** Was in einem Diagramm, auf einer Karte oder in einem Dashboard der iPhone-App offen war. */
  place?: SystemPlace;
}
export const visits = new WeakMap<object, Visit>();

// Die Layouts besitzen getrennte Rollflächen, z. B. Zeitachse und undatierte Zeilen.
export const scrollers = (body: HTMLElement | null) => Array.from(body?.querySelectorAll<HTMLElement>(
  ".dbui-scroll, .dbui-board, .dbui-board-scroll, .dbui-cal-scroll, .dbui-tl-scroll, .dbui-tl-side-scroll",
) ?? []);
