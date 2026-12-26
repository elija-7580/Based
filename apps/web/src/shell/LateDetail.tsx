// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Liste und Vorschau (26. 12. 2026): Mit J/K oder den Pfeilen wandert zuerst die Markierung, die Vorschau folgt im
// nächsten Zug. Vorher wartete das Bild nach der Taste, bis die ganze Vorschau stand (in Safari 200 bis 300 ms).
// Kommt schon die nächste Taste, wird eine halbfertige Vorschau verworfen.
import { startTransition, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { afterPaint } from "@based/ui";

/** Tasten, die nur weiterwandern oder selbst nichts tun: sie warten nicht auf die Vorschau. */
const PASSES = new Set(["ArrowDown", "ArrowUp", "j", "k", "J", "K", "Home", "End", "Shift", "Meta", "Control", "Alt"]);

/**
 * `value`, mit `late` aber erst nach dem nächsten Bild: so lange bleibt der vorige Wert. Ohne `late` gilt der neue sofort.
 * Eine Taste, die etwas auslösen kann (nicht in `PASSES`), holt ihn vorher nach.
 */
export function useLate<T>(value: T, late: boolean): T {
  const [shown, setShown] = useState(value);
  if (!late && shown !== value) setShown(value);
  const waiting = late && shown !== value;
  useEffect(() => (waiting ? afterPaint(() => startTransition(() => setShown(value))) : undefined), [waiting, value]);
  useLayoutEffect(() => {
    if (!waiting) return;
    const settle = (e: KeyboardEvent) => { if (!PASSES.has(e.key)) flushSync(() => setShown(value)); };
    window.addEventListener("keydown", settle, true);
    return () => window.removeEventListener("keydown", settle, true);
  }, [waiting, value]);
  return waiting ? shown : value;
}

/**
 * Zeichnet die Vorschau zu `id`. Mit `late` bleibt nach einem Wechsel von `id` ein Bild lang die alte stehen, damit die
 * Liste sofort antwortet; ohne `late` (Klick, Fokus in die Vorschau) wechselt sie im selben Bild. Eine Taste, die in
 * der Vorschau etwas auslösen kann (E, A, Enter …), holt sie vorher nach – sie trifft nie den vorigen Eintrag.
 */
export function LateDetail({ id, late, children }: { id: string | undefined; late: boolean; children: ReactNode }) {
  const waiting = useLate(id, late) !== id;
  const drawn = useRef(children);
  useLayoutEffect(() => { if (!waiting) drawn.current = children; });
  return waiting ? drawn.current : children;
}
