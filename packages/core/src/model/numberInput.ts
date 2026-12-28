// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Getippte Zahlen lesen, für Zellen und Formulare gleich.
import { plainDecimal } from "../query/value.js";

/**
 * Zahl aus einer Eingabe („1,234.5“, „12 %“, „€ 3“); `undefined` wenn keine Zahl.
 * 26. 12.: Auch wie auf Deutsch getippt: „2,5“ ist 2.5 und „1.234,50“ ist 1234.5 (vorher wurde aus „2,5“ still 25).
 * Dreiergruppen ohne Punkt („1,234“) bleiben Tausender, so zeigt Based die Zahl auch an.
 */
export function parseNumberInput(s: string): number | undefined {
  const t = s.replace(/[\s€$£¥₹₩₽₺%]|CHF|CN|R\$/g, "");
  if (!t) return undefined;
  const n = Number(plainDecimal(t));
  return Number.isFinite(n) ? n : undefined;
}
