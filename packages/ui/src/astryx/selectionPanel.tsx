// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Fenster an einer Auswahl auf einer Fläche (docs/design/elements.md, „Fenster an der Auswahl“, BSD-268): ein Satz, auf
// Wunsch gelesener Text, Knöpfe. Anders als BasedPopover hat es keinen Auslöser, sondern einen Ort, den die Fläche nennt.
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

export interface BasedSelectionPanelProps {
  label: string;
  /** Was gerade ist oder geschieht; wird vorgelesen. */
  note: string;
  /** Inhalt zum Prüfen; rollt, wenn er nicht passt. */
  text?: { label: string; value: string } | undefined;
  actions: ReactNode;
  /** Wechselt der Schritt, geht der Fokus auf den ersten Knopf: Enter und Esc wirken weiter. */
  step: string;
  at: Pick<CSSProperties, "left" | "top" | "bottom" | "maxHeight">;
  onClose: () => void;
  testID?: string;
}

export function BasedSelectionPanel({ label, note, text, actions, step, at, onClose, testID }: BasedSelectionPanelProps) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { (root.current?.querySelector<HTMLElement>("button") ?? root.current)?.focus({ preventScroll: true }); }, [step]);
  return (
    <div ref={root} className="based-selection-panel" role="dialog" aria-label={label} tabIndex={-1} data-step={step} style={at} {...(testID ? { "data-testid": testID } : {})}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <p className="based-selection-note" role="status">{note}</p>
      {text ? <div className="based-selection-text" tabIndex={0} role="document" aria-label={text.label}>{text.value}</div> : null}
      <div className="based-selection-actions">{actions}</div>
    </div>
  );
}
