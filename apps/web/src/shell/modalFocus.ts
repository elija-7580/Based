// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Fokus in den Fenstern, die kein `<dialog>` sind (Import, Export, Version history): beim Öffnen hinein, und Tab läuft
// darin im Kreis statt in die verdeckte Seite dahinter. Zurück gibt ihn `useReturnFocus`.
import { useEffect, type RefObject } from "react";

const STOPS = "a[href], button, input, select, textarea, summary, audio[controls], video[controls], [tabindex], [contenteditable=true]";
const stops = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(STOPS)].filter((el) =>
  el.tabIndex >= 0 && !el.matches(":disabled") && !el.closest("[inert], [hidden]") && (el.checkVisibility?.() ?? true));

export function useModalFocus(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      const root = ref.current, t = e.target as Node;
      if (e.key !== "Tab" || e.defaultPrevented || !root) return;
      // Verlorener Fokus (der Knopf wurde gesperrt) liegt auf dem Dokument und gehört auch hinein; eine Ebene darüber nicht.
      const inside = root.contains(t);
      if (!inside && t !== document.body && t !== document.documentElement) return;
      const all = stops(root), first = all[0], last = all[all.length - 1];
      if (inside && t !== root && t !== (e.shiftKey ? first : last)) return;
      if (inside && t === root && !e.shiftKey && first) return;
      e.preventDefault();
      ((e.shiftKey ? last : first) ?? root).focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [ref]);
}
