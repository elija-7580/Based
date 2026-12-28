// Hinweis, Anzeige (docs/design/elements.md, Abschnitte 4 und 5): unten Mitte, 24 px vom Rand, Fläche und Schatten wie
// das Menü, eine zur Zeit. Kommt in 180 ms mit 8 px von unten, geht nach 4 s (je Text; mit Knopf am Touchscreen nach 8 s)
// oder wenn der Anlass endet (`open` = false). Keine eigene Animation: Übergang mit @starting-style (elements.css).
import { useEffect, type ReactNode } from "react";

export const TOAST_MS = 4000;
/** Mit Knopf am Touchscreen: Dort gibt es kein ⌘Z, dieser Hinweis ist oft der einzige Rückweg. */
export const TOAST_TOUCH_MS = 8000;

export interface BasedToastProps {
  open: boolean;
  /** Schließt nach 4 s von selbst (mit Knopf am Touchscreen nach 8 s); ohne `onClose` bleibt der Hinweis, bis `open` false wird (z. B. Taste losgelassen). */
  onClose?: () => void;
  children: ReactNode;
  /** Knopf rechts (z. B. „Undo“). */
  action?: ReactNode;
  testID?: string;
}

export function BasedToast({ open, onClose, children, action, testID }: BasedToastProps) {
  // Eine neue Meldung, während die alte noch steht, bekommt ihre eigenen 4 s (sonst verschwand sie mit der alten).
  const text = typeof children === "string" ? children : undefined;
  const acts = !!action;
  useEffect(() => {
    if (!open || !onClose) return;
    const t = setTimeout(onClose, acts && globalThis.matchMedia?.("(pointer: coarse)").matches ? TOAST_TOUCH_MS : TOAST_MS);
    return () => clearTimeout(t);
  }, [open, onClose, text, acts]);
  if (!open) return null;
  return (
    <output className="based-toast" role="status" aria-live="polite" data-testid={testID}>
      <span className="based-toast-body">{children}</span>
      {action}
    </output>
  );
}
