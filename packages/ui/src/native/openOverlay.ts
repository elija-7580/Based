// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-657: Ist gerade ein Menü (oder Dialog, Liste) offen, das Esc zuerst schließen soll? Astryx lässt geschlossene
// Dropdowns in einem [popover] im DOM – die zählen nicht (`:popover-open`). WebKit vor 17 (macOS 13 mit Safari 16)
// kennt `:popover-open` nicht, dort wirft querySelector einen SyntaxError; dann zählt ein Popover als offen, solange es gezeichnet wird.
// Ebenso ein <dialog> ohne `open`: Rückfragen (BasedConfirm) bleiben mit aria-modal im DOM. Als offen gezählt, sperrten sie
// auf Seiten, im Papierkorb und in Drive das Zurück mit Wischen, Maustaste und ⌘← (28.12.2026).

type Queryable = Pick<ParentNode, "querySelector" | "querySelectorAll">;

const CLOSED_DIALOG = "dialog:not([open]), dialog:not([open]) *";
const CLOSED = `:not([popover]:not(:popover-open) *, ${CLOSED_DIALOG})`;

/** Ohne `:popover-open`: ein Popover gilt als offen, solange es gezeichnet wird (geschlossen = display: none). */
const shown = (el: Element): boolean => {
  if (el.matches(CLOSED_DIALOG)) return false;
  const pop = el.closest("[popover]");
  return !pop || pop.getClientRects().length > 0;
};

/**
 * Erstes offenes Element zu `roles` (z. B. "[role=menu], [role=dialog]"), Elemente in geschlossenen Popovers und
 * Dialogen ausgenommen; `extra` sind weitere Selektoren ohne diesen Filter.
 */
export function openOverlay(root: Queryable, roles: string, extra?: string): Element | null {
  try {
    return root.querySelector(`:is(${roles})${CLOSED}${extra ? `, ${extra}` : ""}`);
  } catch {
    for (const el of Array.from(root.querySelectorAll(roles))) if (shown(el)) return el;
    return extra ? root.querySelector(extra) : null;
  }
}
