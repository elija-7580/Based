// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useState, type RefObject } from "react";

/**
 * Ob es seitlich weitergeht – für `data-more-left/right` (die Kante blendet dann aus). `slack`: so viele px Rest zählen
 * nicht. `enabled` aus: nicht messen (jede Messung beim Rollen kann ein Layout kosten).
 */
export function useScrollEdges(ref: RefObject<HTMLElement | null>, slack = 1, enabled = true): { left: boolean; right: boolean } {
  const [more, setMore] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const read = () => {
      const left = el.scrollLeft > slack, right = el.scrollLeft + el.clientWidth < el.scrollWidth - slack;
      setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
    };
    read();
    el.addEventListener("scroll", read, { passive: true });
    const ro = new ResizeObserver(read);
    ro.observe(el);
    // Auch der Inhalt: eine neue Spalte macht ihn breiter, ohne dass sich der Rahmen ändert.
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => { el.removeEventListener("scroll", read); ro.disconnect(); };
  }, [ref, slack, enabled]);
  return more;
}
