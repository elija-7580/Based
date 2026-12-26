// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-669: Zeigt ein Bedienelement der Datenbank den Tastatur-Fokus, trägt sie `data-control-focus` und die aktive Zelle
// nimmt ihren Rahmen zurück (styles.css). Als `:has(… :focus-visible)` rechnete Safari die Regel für jede Zelle neu, die
// beim Rollen dazukommt.
import { useCallback } from "react";

const CONTROL = "button, a, input, select, textarea, [role=button]";

export function useControlFocus() {
  return useCallback((root: HTMLDivElement) => {
    const update = () => {
      const el = document.activeElement;
      root.toggleAttribute("data-control-focus", !!el && root.contains(el) && el.matches(CONTROL) && el.matches(":focus-visible")
        && !el.parentElement?.closest(".dbui-cell, .dbui-cell-editor"));
    };
    const stop = new AbortController(), on = { signal: stop.signal, capture: true };
    // Die Tasten auch: Nach einem Klick wird der Fokus erst mit der nächsten Taste sichtbar.
    for (const type of ["focusin", "focusout", "keydown", "keyup"]) root.addEventListener(type, update, on);
    update();
    return () => stop.abort();
  }, []);
}
