// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zurück am Telefon im Browser schließt zuerst, was über der Seite liegt: Menü, dann Blatt, dann Ebene, dann die Seite
// (docs/design/elements.md, „Zurück am Telefon“). Geschlossen wird mit Escape, wie an der Tastatur: So bekommen
// ungesicherte Eingaben dieselbe Rückfrage, und keine Oberfläche muss sich eigens anmelden. Nicht in den Apps: Dort
// zeichnet das System Menüs und Blätter und kennt sein eigenes Zurück.
import { openOverlay } from "@based/ui/native";
import { noteBackStep } from "./noteBack.js";
import { barsPort } from "../mobile/nativeBars.js";
import { backSteps } from "../shell/backSteps.js";
import type { History } from "../shell/router.js";

/** Eine Zeile im Peek zählt nicht, sie meldet sich selbst als Ebene. Was auf ihr liegt, schon. */
const OWN = ":not(:has(.row-peek-body))";
/** Die Listen am Schreibfeld (Erwähnung, Rechte) und im Text einer Seite („/“, „@“) gibt es nur, solange sie offen sind. Andere Listen stehen fest auf der Seite. */
const ROLES = `[aria-modal=true]${OWN}, [role=dialog]${OWN}, [role=alertdialog], [role=menu], .composer [role=listbox], .bx2-menu[role=listbox]`;

/** Ein Blatt, das gerade aufgeht, ist schon gezeichnet, aber noch nicht `open`. Rückfragen, die zu im DOM warten, sind es nicht. */
const opening = () => [...document.querySelectorAll(`dialog:not([open])${OWN}`)].find((el) => el.getClientRects().length > 0);
const top = () => openOverlay(document, ROLES, `dialog[open]${OWN}`) ?? opening();

/**
 * Wer Escape beantwortet, hält es an (preventDefault). Ein Blatt, das gerade aufgeht, hört noch nicht auf Tasten. Blieb
 * Escape ohne Antwort und liegt es noch da, kommt es deshalb noch einmal; sonst wäre Zurück verloren.
 */
function closeTop(over: Element, later: (fn: () => void) => void, tries = 5) {
  const focus = document.activeElement;
  const unanswered = (focus && focus !== document.body ? focus : over)
    .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
  if (unanswered && tries > 1) later(() => { if (over.isConnected && top() === over) closeTop(over, later, tries - 1); });
}

export function installPhoneBack(history: History): () => void {
  if (barsPort()) return () => undefined;
  // History traversal and the appearance of a sheet can span multiple frames.
  // A previous installation must never send Escape into a new view.
  let active = true;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (fn: () => void) => {
    if (!active) return;
    const timer = setTimeout(() => { timers.delete(timer); if (active) fn(); }, 60);
    timers.add(timer);
  };
  const uninstall = backSteps.cover(() => {
    const over = top();
    if (!over) return;
    const note = noteBackStep(over, later);
    return { close: () => {
      if (!active || !over.isConnected) return;
      if (note) note.close();
      else if (top() === over) closeTop(over, later);
    } };
  });
  // Ohne Eintrag davor verließe Zurück die App, bevor Based etwas schließen kann.
  const tap = () => history.keepOneBehind();
  document.addEventListener("click", tap, true);
  return () => {
    active = false;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    uninstall();
    document.removeEventListener("click", tap, true);
  };
}
