// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Lange Listen, die mit ihrer Seite rollen (kein eigener Rollbereich wie bei `VirtualList`): Es stehen nur die Zeilen
// im Fenster im DOM, die übrigen vertreten Platzhalter in ihrer Höhe. Kurze Listen stehen immer ganz da.
import { sameRange, windowRange, type WindowRange } from "@based/ui";
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Bis hierher steht die Liste ganz im DOM (Suche des Browsers, Drucken, Vorlesen bleiben wie sie sind). */
export const WHOLE_ROWS = 100;
const OVERSCAN = 12;

export type RowPart = { from: number; to: number; gap?: never } | { gap: number; from: number; to: number };

/**
 * Abschnitte der Liste von oben nach unten: Zeilen `[from, to)` oder eine Lücke von `gap` Zeilen. `pinned` (Zeile mit
 * Fokus, beim Ziehen oder Umbenennen) bleibt stehen, auch wenn sie aus dem Fenster gerollt ist.
 */
export function rowParts(count: number, range: WindowRange, pinned = -1): RowPart[] {
  if (count <= 0) return [];
  // Ist die Liste kürzer geworden, steht mindestens die letzte Zeile da: an ihr misst das Fenster neu.
  const start = Math.min(range.start, count - 1);
  const shown: WindowRange[] = [{ start, end: Math.max(start + 1, Math.min(range.end, count)) }];
  if (pinned >= 0 && pinned < count && (pinned < shown[0]!.start || pinned >= shown[0]!.end)) {
    const one = { start: pinned, end: pinned + 1 };
    if (pinned < shown[0]!.start) shown.unshift(one); else shown.push(one);
  }
  const out: RowPart[] = [];
  let at = 0;
  for (const r of shown) {
    if (r.start > at) out.push({ gap: r.start - at, from: at, to: r.start });
    out.push({ from: r.start, to: r.end });
    at = r.end;
  }
  if (at < count) out.push({ gap: count - at, from: at, to: count });
  return out;
}

/** Zuletzt gemessene Zeilenhöhe je Liste: So stimmt die Höhe schon beim ersten Zeichnen (Rückkehr an die alte Stelle). */
const heights = new Map<string, number>();

/**
 * `list` ist das Element um die Zeilen; jede Zeile trägt `data-row-at` mit ihrer Nummer. Alle Zeilen sind gleich hoch.
 * `style` gehört an `list` (feste Höhe, kein Festhalten an einer Zeile): Sonst verschiebt WebKit die Stelle beim Rollen,
 * sobald Zeilen und Platzhalter wechseln. `more`: so viele Zeilen stehen darüber, die nicht mitzählen.
 */
export function useRowWindow(name: string, list: RefObject<HTMLElement | null>, count: number, pinned: number, more = 0) {
  const whole = count <= WHOLE_ROWS;
  const [height, setHeight] = useState(() => heights.get(name) ?? 44);
  const [range, setRange] = useState<WindowRange>(() => windowRange(count, height, 0, 900, OVERSCAN));
  const last = useRef(range);
  const update = useCallback(() => {
    const row = list.current?.querySelector<HTMLElement>("[data-row-at]");
    if (!row) return;
    const box = row.getBoundingClientRect();
    if (box.height <= 0) return; // gerade nicht zu sehen
    if (Math.abs(box.height - height) > 0.01) { heights.set(name, box.height); setHeight(box.height); return; }
    // Oberkante der ganzen Liste aus einer Zeile, die gerade steht: gilt auch, wenn darüber etwas eingefügt ist.
    const next = windowRange(count, height, Number(row.dataset.rowAt) * height - box.top, window.innerHeight, OVERSCAN);
    if (!sameRange(next, last.current)) { last.current = next; setRange(next); }
  }, [name, list, count, height]);
  useLayoutEffect(() => {
    if (whole) return;
    update();
    // In der Einfangphase: Welcher Bereich darüber rollt, ist der Liste gleich.
    window.addEventListener("scroll", update, { capture: true, passive: true });
    window.addEventListener("resize", update);
    return () => { window.removeEventListener("scroll", update, true); window.removeEventListener("resize", update); };
  }, [whole, update]);
  return { height, style: whole ? undefined : { height: (count + more) * height, overflowAnchor: "none" as const }, parts: whole ? rowParts(count, { start: 0, end: count }) : rowParts(count, range, pinned) };
}
