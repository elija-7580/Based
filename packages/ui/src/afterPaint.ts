// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Erst das Sichtbare, dann der Rest: was unterhalb des Fensters liegt, zeichnet eine Liste im Zug nach dem ersten Bild.
import { startTransition, useEffect, useState } from "react";

/** Nach dem nächsten Bild; ein verborgenes Fenster zeichnet keins, dann nach 100 ms. */
export function afterPaint(run: () => void): () => void {
  let timer = setTimeout(run, 100);
  const frame = requestAnimationFrame(() => { clearTimeout(timer); timer = setTimeout(run, 0); });
  return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
}

/**
 * Wie viele von `count` Zeilen jetzt gezeichnet werden: zuerst höchstens so viele, wie bei `rowHeight` (Mindesthöhe
 * einer Zeile, px) ins Fenster passen, nach dem ersten Bild alle. `whole` (etwa: eine Zeile ist gewählt und soll in
 * den Blick) zeichnet sofort alle. Einmal alle, bleibt es dabei.
 */
export function useFirstRows(count: number, rowHeight: number, whole = false): number {
  const [all, setAll] = useState(whole);
  const [first] = useState(() => (typeof window === "undefined" ? Infinity : Math.ceil(window.innerHeight / rowHeight) + 1));
  if (whole && !all) setAll(true);
  const waiting = !all && !whole && count > first;
  useEffect(() => (waiting ? afterPaint(() => startTransition(() => setAll(true))) : undefined), [waiting]);
  return waiting ? first : count;
}
