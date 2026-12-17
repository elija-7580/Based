// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useLayoutEffect, type RefObject } from "react";
import type { Route } from "./router.js";

// Der Verlauf behält die Route bei Zurück/Vor. Keine gemeinsam genutzte Position pro Bereich.
const offsets = new WeakMap<Route, number>();

export function useScrollPosition(ref: RefObject<HTMLElement | null>, entry: Route | undefined) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !entry) return;
    const top = offsets.get(entry) ?? 0;
    el.scrollTop = top;
    // Die Liste kann nach dem ersten Zeichnen eintreffen. Nur bis zur ersten Eingabe warten.
    const content = el.firstElementChild;
    let observer: ResizeObserver | undefined;
    const stop = () => observer?.disconnect();
    if (content && el.scrollTop < top && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        el.scrollTop = top;
        if (el.scrollTop >= top) stop();
      });
      observer.observe(content);
    }
    el.addEventListener("pointerdown", stop);
    el.addEventListener("wheel", stop);
    el.addEventListener("keydown", stop);
    return () => {
      stop();
      el.removeEventListener("pointerdown", stop);
      el.removeEventListener("wheel", stop);
      el.removeEventListener("keydown", stop);
      offsets.set(entry, el.scrollTop);
    };
  }, [entry, ref]);
}
