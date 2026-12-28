// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ebenen im Bereich (22.12.2026, „zurück mit wischen … geht immer in die letzte geöffnete Page hinein“): Was sich in
// einem Screen über ihn legt (eine Anfrage auf Home, eine Zeile im Peek, die Vorschau im schmalen Fenster), hat keine
// eigene Adresse. Zurück kannte es deshalb nicht und verließ gleich den ganzen Bereich. Hier meldet sich die Ebene an,
// solange sie offen ist; `History.back()` schließt zuerst die oberste.
import { useContext, useEffect, useRef } from "react";
import { ActivePane } from "./areaSidebar.js";

export interface BackStep {
  close(): void;
  /** Verdeckt die Ebene gerade etwas? (Im breiten Fenster steht die Vorschau neben der Liste, dann ist sie kein Schritt.) */
  covers?(): boolean;
}

const steps: BackStep[] = [];
const listeners = new Set<() => void>();
/** Was am Telefon im Browser gerade über allem liegt (phone/phoneBack.ts). */
let cover: (() => BackStep | undefined) | undefined;
const emit = () => listeners.forEach((f) => f());

export const backSteps = {
  add(step: BackStep): () => void {
    steps.push(step);
    emit();
    return () => {
      const i = steps.indexOf(step);
      if (i >= 0) steps.splice(i, 1);
      emit();
    };
  },
  /** Die Ebene, die Zurück als Nächstes schließt. */
  top(): BackStep | undefined {
    for (let i = steps.length - 1; i >= 0; i -= 1) if (steps[i]!.covers?.() ?? true) return steps[i];
    return undefined;
  },
  cover(find: () => BackStep | undefined): () => void {
    cover = find;
    return () => { if (cover === find) cover = undefined; };
  },
  /** Menü oder Blatt über der Ansicht, das Zurück des Browsers vor jeder Ebene schließt. */
  covering: (): BackStep | undefined => cover?.(),
  /** Wie viele Ebenen gerade etwas verdecken. */
  count(): number { return steps.filter((s) => s.covers?.() ?? true).length; },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  },
};

/** Ist das Element in `root` zu sehen? Der eigene „Back“-Knopf einer Vorschau zeigt, dass sie die Liste gerade verdeckt. */
export const shownIn = (root: Element | null, selector: string): boolean => {
  const el = root?.querySelector(selector);
  return !!el && el.getClientRects().length > 0;
};

/** Solange `open`, schließt Zurück (Wischen, Pfeil, ⌘[) diese Ebene mit `close`, statt den Bereich zu verlassen. */
export function useBackStep(open: boolean, close: () => void, covers?: () => boolean): void {
  const active = useContext(ActivePane);
  const latest = useRef({ close, covers });
  latest.current = { close, covers };
  useEffect(() => {
    if (!open || !active) return;
    return backSteps.add({ close: () => latest.current.close(), covers: () => latest.current.covers?.() ?? true });
  }, [open, active]);
}
