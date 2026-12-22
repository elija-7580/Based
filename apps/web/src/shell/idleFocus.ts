// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Nichts Bestimmtes hat den Fokus“: body oder die Hälfte selbst. Die Hülle (arrowNav.ts) fängt den Fokus auf der
// Hälfte auf, wenn das fokussierte Element verschwand (Review 3, H05) – Bereichstasten gelten dort wie auf body.
import { ownsPlainKeys } from "./goKeys.js";

export function idleFocus(el: Element | null | undefined): boolean {
  if (!el) return true;
  const doc = el.ownerDocument;
  return el === doc.body || el === doc.documentElement || (el instanceof HTMLElement && el.matches("main .panel"));
}

/**
 * Gelten die einfachen Tasten eines Bereichs (A, D, R …) bei diesem Ziel? Ja, solange dort niemand schreibt und
 * nichts eigene Tasten hat (Textfeld, Editor, Menü, Dialog, Raster, fremde Auswahlliste) – also auch auf einem Knopf
 * der Vorschau, im Kopf der Fläche, in der Leiste oder auf der aufgefangenen Hälfte. Derselbe Gedanke wie in Mail
 * (22.12.2026, „Tasten gelten überall“): eine Taste, die am Knopf steht, darf nicht davon abhängen, wo man zuletzt
 * geklickt hat. Die eigene Liste des Bereichs (`data-list-keys`) zählt nicht als fremde Auswahlliste.
 */
export function areaKeysApply(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  return idleFocus(el) || !ownsPlainKeys(el);
}
