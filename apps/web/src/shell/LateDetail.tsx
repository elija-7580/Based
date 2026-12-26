// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Liste und Vorschau (26. 12. 2026): Mit J/K oder den Pfeilen wandert zuerst die Markierung, die Vorschau folgt im
// nächsten Zug. Vorher wartete das Bild nach der Taste, bis die ganze Vorschau stand (in Safari 200 bis 300 ms).
// Kommt schon die nächste Taste, wird eine halbfertige Vorschau verworfen.
import { startTransition, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

/** Tasten, die nur weiterwandern oder selbst nichts tun: sie warten nicht auf die Vorschau. */
const PASSES = new Set(["ArrowDown", "ArrowUp", "j", "k", "J", "K", "Home", "End", "Shift", "Meta", "Control", "Alt"]);

/** Nach dem nächsten Bild; ein verborgenes Fenster zeichnet keins, dann nach 100 ms. */
function afterPaint(run: () => void): () => void {
  let timer = setTimeout(run, 100);
  const frame = requestAnimationFrame(() => { clearTimeout(timer); timer = setTimeout(run, 0); });
  return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
}

/**
 * Zeichnet die Vorschau zu `id`. Mit `late` bleibt nach einem Wechsel von `id` ein Bild lang die alte stehen, damit die
 * Liste sofort antwortet; ohne `late` (Klick, Fokus in die Vorschau) wechselt sie im selben Bild. Eine Taste, die in
 * der Vorschau etwas auslösen kann (E, A, Enter …), holt sie vorher nach – sie trifft nie den vorigen Eintrag.
 */
export function LateDetail({ id, late, children }: { id: string | undefined; late: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(id);
  if (!late && shown !== id) setShown(id);
  const waiting = late && shown !== id;
  const drawn = useRef(children);
  useLayoutEffect(() => { if (!waiting) drawn.current = children; });
  useEffect(() => (waiting ? afterPaint(() => startTransition(() => setShown(id))) : undefined), [waiting, id]);
  useLayoutEffect(() => {
    if (!waiting) return;
    const settle = (e: KeyboardEvent) => { if (!PASSES.has(e.key)) flushSync(() => setShown(id)); };
    window.addEventListener("keydown", settle, true);
    return () => window.removeEventListener("keydown", settle, true);
  }, [waiting, id]);
  return waiting ? drawn.current : children;
}
