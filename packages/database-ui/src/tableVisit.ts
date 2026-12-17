// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createContext, type RefObject } from "react";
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

// Nur beim Öffnen einer Zeile merken. Kein Schreiben in die Datenbank beim Scrollen.
const visits = new Map<string, { view: string; search: string; position: TableVisit }>();
export function rememberTable(block: string, view: string, search: string, position: TableVisit) {
  visits.delete(block);
  if (visits.size >= 12) visits.delete(visits.keys().next().value!);
  visits.set(block, { view, search, position });
}
export const lastVisit = (block: string) => visits.get(block);
export const forgetVisit = (block: string) => { visits.delete(block); };
