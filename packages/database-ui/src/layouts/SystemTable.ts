// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Show as table“ in der iPhone-App (ListTable.swift): Spalten und Zellen einer Tabelle, wie sie dastehen. Geändert wird
// hier nur ein Kästchen, alles andere auf der Seite der Zeile (SystemFields.tsx).
import { CALCULATION_LABELS, calculationText, titleProperty, valueCase, type Block, type Database, type DatabaseView, type PropertySchema, type QueryEngine } from "@based/core";
import type { CircleState } from "@based/ui";
import { columnWidth, COLUMN_WIDTH } from "../logic/layout.js";
import { storedIDs } from "../logic/values.js";
import { circleOfOption } from "../ui.js";
import { fieldText } from "./SystemList.js";

export interface SystemColumn {
  id: string; label: string; type: string;
  /** Breite in Punkten bei normaler Schrift. */
  width: number;
  /** Zahlen stehen rechts. */
  end?: true;
  /** Berechnung unter der Spalte („Sum“, „€1,200“). */
  foot?: { label: string; text: string };
}
export interface SystemCell {
  text?: string; pills?: { label: string; color: string }[]; state?: CircleState;
  /** Kästchen; mit `check` lässt es sich hier umschalten. */
  on?: boolean; check?: true;
}

/** Ein Finger braucht weniger Breite als eine Maus, und am Telefon sollen neben dem Namen zwei Spalten zu sehen sein. */
const WIDTH: Record<string, number> = { checkbox: 88, number: 112, uniqueID: 88, date: 128, status: 144, select: 136 };
const REST = 160, NARROW = 88, WIDE = 280;

/** Spalten in der Reihenfolge der Ansicht, der Name zuerst: Er bleibt stehen, während die übrigen seitlich rollen. */
export function tableColumns(engine: QueryEngine, db: Database, view: DatabaseView, props: readonly PropertySchema[], rows: Block[]): SystemColumn[] {
  const foot = (p: PropertySchema): Pick<SystemColumn, "foot"> => {
    const fn = view.calculations?.[p.id] ?? "none", text = fn === "none" ? undefined : calculationText(engine, fn, p, rows, db);
    return text === undefined ? {} : { foot: { label: CALCULATION_LABELS[fn] ?? fn, text } };
  };
  const width = (p: PropertySchema) => {
    const stored = view.properties?.some((x) => x.id === p.id && x.width !== undefined && x.width !== COLUMN_WIDTH);
    return stored ? Math.min(WIDE, Math.max(NARROW, Math.round(columnWidth(view, db, p.id)))) : WIDTH[p.type] ?? REST;
  };
  return [titleProperty(db), ...props].map((p) => ({ id: p.id, label: p.name, type: p.type, width: width(p), ...(p.type === "number" ? { end: true as const } : {}), ...foot(p) }));
}

export function tableCell(engine: QueryEngine, db: Database, row: Block, p: PropertySchema, locked: boolean): SystemCell {
  if (p.type === "checkbox") {
    const c = valueCase(row.values?.[p.id]);
    return { on: c?.[0] === "checkbox" && c[1] === true, ...(locked || c && c[0] !== "checkbox" ? {} : { check: true as const }) };
  }
  if (p.type === "formula" || p.type === "rollup") {
    const v = engine.value(row, p, db);
    if (v.t === "bool") return { on: v.v };
  }
  const text = fieldText(engine, db, row, p);
  if (!text) return {};
  if (p.type === "select" || p.type === "multiSelect" || p.type === "status") {
    const c = valueCase(row.values?.[p.id]);
    const ids = p.type === "multiSelect" ? storedIDs(row, p, p.type) : c ? [c[1] as string] : [];
    const picked = ids.flatMap((id) => p.options?.find((o) => o.id === id) ?? []);
    if (p.type === "status" && picked[0]) return { text, state: circleOfOption(p, picked[0]) };
    return picked.length ? { text, pills: picked.map((o) => ({ label: o.name, color: o.color })) } : { text };
  }
  return { text };
}
