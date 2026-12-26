// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Umschalter von Astryx (SegmentedControl) legt beim Erscheinen ein eigenes Stylesheet für `touch-action` an und
// nimmt es mit dem letzten Umschalter wieder weg (gestures/touchActionRule.ts dort). Jedes Hinzukommen und Verschwinden
// eines Stylesheets lässt den Browser aber die ganze App neu rechnen: 35 bis 45 ms bei jedem Wechsel in oder aus einem
// Bereich mit Umschalter (WebKit, 26.12.2026). Eine Wischgeste, die nie jemand auslöst, hält das Stylesheet am Leben.
// Sie sitzt am <head>: dort gibt es weder Berührung noch Fläche. Nur in WebKit: Chromium vergisst geladene Schriften, sobald
// neben so einem Stylesheet ein weiteres dazukommt, dann blitzt beim Start die Ersatzschrift auf (font-consistency.spec.ts).
import { createPanGesture } from "@astryxdesign/core";

/** Dieselbe Richtung wie am Umschalter, damit seine Regel schon dasteht. */
export function holdTouchRule(doc: Document = document): () => void {
  if (!navigator.vendor.startsWith("Apple")) return () => undefined;
  const pan = createPanGesture(doc.head, { axis: "x", onPan: () => undefined });
  return () => pan.destroy();
}
