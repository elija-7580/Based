// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was sich über die App legt (⌘K, „New“, Tastenübersicht), merkt sich hier, ob es offen ist. Als Zustand der App
// zeichnete jedes Öffnen und Schließen auch Seitenleiste, Reiter und den ganzen Bildschirm dahinter neu; so zeichnet
// nur die Einblendung selbst (`Shown`).
import { useSyncExternalStore, type ReactNode } from "react";

export interface Overlay {
  get: () => boolean;
  set: (next: boolean | ((open: boolean) => boolean)) => void;
  subscribe: (f: () => void) => () => void;
}

export function createOverlay(): Overlay {
  let open = false;
  const listeners = new Set<() => void>();
  return {
    get: () => open,
    set: (next) => {
      const to = typeof next === "function" ? next(open) : next;
      if (to === open) return;
      open = to;
      for (const f of [...listeners]) f();
    },
    subscribe: (f) => { listeners.add(f); return () => { listeners.delete(f); }; },
  };
}

/** Zeichnet `children()` nur, solange `when` offen ist. Ändert sich die App, bekommt die Einblendung wie bisher neue Werte. */
export function Shown({ when, children }: { when: Overlay; children: () => ReactNode }) {
  return useSyncExternalStore(when.subscribe, when.get) ? children() : null;
}
