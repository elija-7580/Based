// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Wert, wie der Export ihn schreibt (GitHub #622). Bei einer Zahl gehören Währung und Prozent dazu: gespeichert ist „5“
// oder „0.25“, gemeint „$5“ oder „25%“. Wird aus der Spalte Text, darf das nicht verloren gehen.
import type { PropertySchema, PropertyValue } from "../model/records.js";
import { CURRENCY, percentShown } from "../query/display.js";
import { plainNumber } from "../query/value.js";
import { convertValue, plainString } from "../store/conversion.js";
import type { WorkspaceStore } from "../store/store.js";

/** Währung oder Prozent einer Zahlenspalte. */
export const unitOf = (p: PropertySchema | undefined): string | undefined =>
  p?.type !== "number" || p.numberFormat === undefined ? undefined : p.numberFormat === "percent" ? "%" : CURRENCY[p.numberFormat];

/** Textform eines Werts mit seiner Einheit, ungerundet. */
export function shownText(v: PropertyValue, p: PropertySchema | undefined): string {
  const unit = unitOf(p), n = "number" in v ? (v as { number: { _0: number } }).number._0 : undefined;
  if (unit === undefined || n === undefined) return plainString(v, p);
  return unit === "%" ? plainNumber(percentShown(n)) + unit : (n < 0 ? "-" : "") + unit + plainNumber(Math.abs(n));
}

/** Wie `convertValue`, die Einheit einer Zahl bleibt aber stehen. Eine Zahl bleibt eine Zahl. */
export function convertShown(store: WorkspaceStore, v: PropertyValue, was: PropertySchema, type: string, options: NonNullable<PropertySchema["options"]>, id: (name: string) => string): ReturnType<typeof convertValue> {
  if (type === "number" || !("number" in v) || unitOf(was) === undefined) return convertValue(store, v, was, type, options, id);
  return convertValue(store, { text: { _0: shownText(v, was) } } as unknown as PropertyValue, { id: was.id, name: was.name, type: "text" } as PropertySchema, type, options, id);
}
