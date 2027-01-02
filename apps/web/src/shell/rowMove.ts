// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #850: Zeilen einer neu sortierten Liste gleiten an ihren Platz, statt zu springen. Ein zweiter Klick mitten in der
// Bewegung setzt dort an, wo jede Zeile gerade steht. Mit „Bewegung reduzieren“ stehen sie sofort richtig.
import { useLayoutEffect, useRef, type RefObject } from "react";
import { MOTION, reducedMotion } from "./motion.js";

export interface RowMove<T extends HTMLElement> {
  /** Das Element, dessen direkte Kinder die Zeilen sind. Jede Zeile braucht einen festen `key`. */
  rows: RefObject<T | null>;
  /** Merkt sich, wo die Zeilen stehen: im Klick aufrufen, bevor sich die Reihenfolge ändert. */
  beforeMove: () => void;
}

export function useRowMove<T extends HTMLElement>(): RowMove<T> {
  const rows = useRef<T | null>(null);
  const from = useRef<ReadonlyMap<Element, number> | undefined>(undefined);
  const running = useRef<readonly Animation[]>([]);

  useLayoutEffect(() => {
    const old = from.current;
    if (!old) return;
    from.current = undefined;
    for (const move of running.current) move.cancel();
    running.current = [];
    if (reducedMotion()) return;
    // Erst alles messen, dann bewegen: So rechnet der Browser das Layout nur einmal.
    const moves = [...rows.current?.children ?? []].map((row) => ({ row, by: (old.get(row) ?? NaN) - row.getBoundingClientRect().top }));
    running.current = moves.filter(({ by }) => by).map(({ row, by }) =>
      row.animate([{ translate: `0 ${by}px` }, { translate: "0 0" }], { duration: MOTION.base, easing: MOTION.ease }));
  });

  return {
    rows,
    beforeMove: () => { from.current = new Map([...rows.current?.children ?? []].map((row) => [row, row.getBoundingClientRect().top])); },
  };
}
