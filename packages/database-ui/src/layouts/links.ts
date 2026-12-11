// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abhängigkeiten in der Zeitleiste (Elija 11.12.2026, Gantt wie Macro): der Weg des Pfeils von der Aufgabe, auf die
// gewartet wird, zur wartenden.

/**
 * Weg mit rechten Winkeln. Er beginnt an der Unterkante des Balkens kurz vor dessen Ende (oben, wenn das Ziel darüber
 * liegt) – nicht an der Stirnseite, denn dort steht bei kurzen Balken der Titel. Beginnt das Ziel vor diesem Punkt,
 * läuft der Weg zwischen den Zeilen zurück. `x1`: Ende des ersten Balkens, `x2`: Anfang des zweiten; `y`: Zeilenmitte.
 */
export function dependencyPath(x1: number, y1: number, x2: number, y2: number, barH: number, rowH: number, gap = 10): string {
  const dir = y2 >= y1 ? 1 : -1;
  const sx = x1 - 8, sy = y1 + dir * (barH / 2);
  if (x2 >= sx + gap) return `M${sx} ${sy}V${y2}H${x2}`;
  return `M${sx} ${sy}V${y1 + dir * (rowH / 2)}H${x2 - gap}V${y2}H${x2}`;
}
