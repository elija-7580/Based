// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useRef } from "react";
import { sameKeys, type FlatItem } from "../logic/layout.js";

/**
 * `getItemKey` für den Virtualisierer. Mit jeder neuen Funktion legt er die Maße aller Zeilen neu an (100 000 Zeilen:
 * rund 40 ms, bei jedem Rollschritt und jeder Taste). Deshalb bleibt es dieselbe Funktion, solange dieselben Zeilen an
 * denselben Stellen stehen; `sizes` ist anders, wenn sich die Schätzhöhen ändern.
 */
export function useItemKeys(items: readonly FlatItem[], sizes = ""): (index: number) => string | number {
  const last = useRef<{ items: readonly FlatItem[]; sizes: string; get: (index: number) => string | number } | null>(null);
  if (last.current && last.current.sizes === sizes && sameKeys(last.current.items, items)) last.current.items = items;
  else {
    const list = { items, sizes, get: (i: number): string | number => list.items[i]?.key ?? i };
    last.current = list;
  }
  return last.current.get;
}
