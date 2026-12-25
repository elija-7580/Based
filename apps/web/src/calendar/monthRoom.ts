// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useLayoutEffect, useState, type RefObject } from "react";

/** So viele Zeilen zeigt ein Tag im Monat mindestens (die kleinste Zelle) und so weit wächst eine volle Woche. */
export const MONTH_ROWS_MIN = 3, MONTH_ROWS_MAX = 7;
/** Zeilen, für die eine Woche Platz bekommt: so viele, wie ihr vollster Tag braucht, in Grenzen. */
export const weekRows = (days: readonly number[]) => Math.min(MONTH_ROWS_MAX, Math.max(MONTH_ROWS_MIN, ...days));

/**
 * Termine und Aufgaben eines Tages teilen sich den Platz der Zelle: passt alles, steht alles da; sonst gehören den
 * Aufgaben gut ein Drittel und den Terminen der Rest, und was eine Seite nicht braucht, bekommt die andere.
 */
export function shareRows(rows: number, events: number, tasks: number): { events: number; tasks: number } {
  if (events + tasks <= rows) return { events, tasks };
  const t = Math.min(tasks, Math.max(rows - events, Math.ceil(rows / 3)));
  return { events: Math.min(events, rows - t), tasks: t };
}

/** Wie viele Zeilen in die Tageszellen jeder Woche passen: aus ihrer Höhe, neu gemessen bei jeder Größenänderung. */
export function useMonthRows(grid: RefObject<HTMLDivElement | null>, active: boolean, content: unknown): readonly number[] {
  const [rows, setRows] = useState<readonly number[]>([]);
  useLayoutEffect(() => {
    const el = grid.current;
    if (!active || !el) return;
    const measure = () => {
      const line = Math.max(0, ...[".cal-event", ".cal-due-task"].map((s) => el.querySelector<HTMLElement>(s)?.offsetHeight ?? 0));
      if (!line) return;
      const next = [...el.querySelectorAll<HTMLElement>(".cal-date")].filter((_, i) => i % 7 === 0).map((cell) => {
        const box = getComputedStyle(cell), gap = parseFloat(box.rowGap) || 0, head = (cell.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0;
        return Math.floor((cell.clientHeight - parseFloat(box.paddingTop) - parseFloat(box.paddingBottom) - head) / (line + gap));
      });
      setRows((now) => (now.length === next.length && now.every((n, i) => n === next[i]) ? now : next));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [grid, active, content]);
  return rows;
}
