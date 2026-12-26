// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { PointerEvent } from "react";

let pressed: (() => void) | undefined;

/**
 * Geteilte Ansicht: Klick oder Fokus macht die Hälfte aktiv, beim Klick erst mit dem Loslassen (Astra, 26. 12. 2026,
 * Befund 31). Mit der aktiven Hälfte wechselt die Spalte des Bereichs, und alles rückt: schon beim Drücken aktiviert,
 * lag der Knopf beim Loslassen woanders, und der Klick ging daneben. Die rechte Taste öffnet ihr Menü schon beim
 * Drücken und wartet deshalb nicht.
 */
export function paneTake(activate: () => void) {
  return {
    onPointerDownCapture: (e: PointerEvent) => {
      pressed?.();
      if (e.button !== 0) { activate(); return; }
      const stop = () => {
        pressed = undefined;
        window.removeEventListener("pointerup", done, true);
        window.removeEventListener("pointercancel", done, true);
      };
      const done = () => { stop(); activate(); };
      pressed = stop;
      window.addEventListener("pointerup", done, true);
      window.addEventListener("pointercancel", done, true);
    },
    onFocusCapture: () => { if (!pressed) activate(); },
  };
}
