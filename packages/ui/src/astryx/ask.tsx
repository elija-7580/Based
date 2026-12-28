// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rückfrage an Ort und Stelle (BSD-505, „ein Klick löscht nichts“): Der Knopf weicht zwei Antworten. Die zweite Hälfte
// eines Doppeltipps und ein gehaltenes Enter galten dem Knopf, der eben noch hier stand, und beantworteten die Frage.
// Deshalb liegt der Fokus auf der Absage, und in den ersten 400 ms nimmt die Frage gar nichts an.
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { BasedButton } from "./button.js";

/** So lange nach dem Erscheinen zählt ein Klick noch zu dem, der die Frage geöffnet hat. */
export const ASK_SETTLE_MS = 400;

/** Für den Behälter der Antworten (`role="group"`): verwirft, was noch zum Öffnen der Frage gehört. */
export function useAskGuard() {
  const [settling, setSettling] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setSettling(false), ASK_SETTLE_MS);
    return () => clearTimeout(t);
  }, []);
  return {
    "aria-disabled": settling || undefined,
    onClickCapture: (e: MouseEvent) => { if (settling) { e.preventDefault(); e.stopPropagation(); } },
    // Ein verhinderter Tastendruck löst keinen Klick aus; Escape und Tab gehen weiter.
    onKeyDownCapture: (e: KeyboardEvent) => { if (e.repeat && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); } },
  };
}

export interface BasedAskProps {
  /** Die Tat, z. B. „Delete forever“. */
  label: string;
  /** Genauer für Vorlesehilfen („Delete “Garden” forever“). */
  ariaLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  cancelLabel?: string;
}

/** Ersetzt den Knopf, der fragt. Links die Absage mit dem Fokus, rechts die Tat; Escape sagt ab. */
export function BasedAsk({ label, ariaLabel, onConfirm, onCancel, cancelLabel = "Cancel" }: BasedAskProps) {
  const guard = useAskGuard();
  const root = useRef<HTMLSpanElement>(null);
  useEffect(() => { root.current?.querySelector("button")?.focus(); }, []);
  return (
    <span ref={root} role="group" className="based-ask-inline" {...guard}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
      <BasedButton label={cancelLabel} variant="ghost" onClick={onCancel} />
      <BasedButton label={label} {...(ariaLabel ? { ariaLabel } : {})} variant="danger" onClick={onConfirm} />
    </span>
  );
}
