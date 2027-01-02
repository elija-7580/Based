// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Fenster an einer Auswahl auf einer Fläche (docs/design/elements.md, „Fenster an der Auswahl“, BSD-268): ein Satz, auf
// Wunsch gelesener Text, Knöpfe. Anders als BasedPopover hat es keinen Auslöser, sondern einen Ort, den die Fläche nennt.
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { BasedKeys } from "./keys.js";

export interface BasedSelectionPanelProps {
  label: string;
  /** Was gerade ist oder geschieht; wird vorgelesen. */
  note: string;
  /** Inhalt zum Prüfen; rollt, wenn er nicht passt. */
  text?: { label: string; value: string } | undefined;
  actions: ReactNode;
  /** Wechselt der Schritt, geht der Fokus auf den ersten Knopf: Enter und Esc wirken weiter. */
  step: string;
  /**
   * `false`: Das Fenster erscheint, während jemand schreibt, und nimmt keinen Fokus. F6 führt hinein (steht im
   * Fenster), Esc zurück in den Text, und geht es zu, steht der Fokus wieder dort.
   */
  takesFocus?: boolean;
  at: Pick<CSSProperties, "left" | "top" | "bottom" | "maxHeight">;
  /** Esc; ohne `takesFocus` führt Esc nur zurück in den Text. */
  onClose?: () => void;
  testID?: string;
}

/** Merkt sich, woher der Fokus in `root` kam, und gibt ihn beim Schließen zurück. */
export function useFocusBack(root: RefObject<HTMLElement | null>): () => void {
  const from = useRef<HTMLElement | undefined>(undefined);
  const back = () => from.current?.focus({ preventScroll: true });
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const entered = (e: FocusEvent) => { if (e.relatedTarget instanceof HTMLElement && !el.contains(e.relatedTarget)) from.current = e.relatedTarget; };
    el.addEventListener("focusin", entered);
    return () => {
      el.removeEventListener("focusin", entered);
      if (el.contains(document.activeElement)) from.current?.focus({ preventScroll: true });
    };
  }, [root]);
  return back;
}

export function BasedSelectionPanel({ label, note, text, actions, step, at, onClose, testID, takesFocus = true }: BasedSelectionPanelProps) {
  const root = useRef<HTMLDivElement>(null);
  const back = useFocusBack(root);
  useEffect(() => { if (takesFocus) (root.current?.querySelector<HTMLElement>("button") ?? root.current)?.focus({ preventScroll: true }); }, [step, takesFocus]);
  return (
    <div ref={root} className="based-selection-panel" role={takesFocus ? "dialog" : "region"} aria-label={label} tabIndex={-1} data-step={step} style={at} {...(takesFocus ? {} : { "aria-keyshortcuts": "F6", "data-beside-text": "" })} {...(testID ? { "data-testid": testID } : {})}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (takesFocus) onClose?.(); else back(); } }}>
      <p className="based-selection-note" role="status">{note}</p>
      {text ? <div className="based-selection-text" tabIndex={0} role="document" aria-label={text.label}>{text.value}</div> : null}
      <div className="based-selection-actions">{actions}</div>
      {takesFocus ? null : <p className="based-selection-keys" aria-hidden="true"><BasedKeys keys="F6" />moves to these buttons</p>}
    </div>
  );
}
