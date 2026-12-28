// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Schreibt dort gerade jemand, oder steht er in einem Formular oder Fenster? */
const takesInput = (el: Element | null) => !!el?.closest("input, textarea, [contenteditable=true], .based-form, dialog, [role=dialog], [role=menu]");

/**
 * Fokus mit Verzug (ein Fenster gibt seinen erst nach dem Schließen zurück). Wer inzwischen selbst geklickt hat oder schon
 * wieder schreibt, behält seinen (Astra Runde 2, E5-026). Gibt das Abbrechen zurück.
 */
export function focusLater(focus: () => void, ms: number): () => void {
  const cancel = () => { clearTimeout(timer); document.removeEventListener("pointerdown", cancel, true); };
  document.addEventListener("pointerdown", cancel, true);
  const timer = setTimeout(() => { cancel(); if (!takesInput(document.activeElement)) focus(); }, ms);
  return cancel;
}
