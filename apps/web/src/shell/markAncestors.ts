// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Element zeichnet seine Vorfahren aus, solange es da ist. Ersetzt `vorfahr:has(.element) > *` in CSS: steht dort
// hinter `:has()` ein Ziel ohne Klasse, rechnet Chromium bei jeder Änderung im Dokument ganze Teilbäume neu
// (docs/design/elements.md, „Schnelle Selektoren“; geprüft in ci/css-speed.test.mjs).

const counts = new WeakMap<Element, Map<string, number>>();

/** Setzt `attribute` an jedem der Elemente; der Rückgabewert nimmt es zurück, sobald es niemand mehr braucht. */
export function markElements(elements: Iterable<Element>, attribute: string): () => void {
  const marked = [...elements];
  for (const el of marked) {
    const byName = counts.get(el) ?? new Map<string, number>();
    counts.set(el, byName);
    byName.set(attribute, (byName.get(attribute) ?? 0) + 1);
    el.setAttribute(attribute, "");
  }
  return () => {
    for (const el of marked) {
      const byName = counts.get(el)!;
      const left = byName.get(attribute)! - 1;
      byName.set(attribute, left);
      if (!left) el.removeAttribute(attribute);
    }
  };
}

/** Alle Vorfahren von `el`, die auf `selector` passen. */
export function* ancestors(el: Element, selector: string): Generator<Element> {
  for (let at = el.parentElement?.closest(selector); at; at = at.parentElement?.closest(selector)) yield at;
}
