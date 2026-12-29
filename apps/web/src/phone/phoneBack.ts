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

function closeTop(over: Element) {
  const focus = document.activeElement;
  (focus && focus !== document.body ? focus : over)
    .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
}

export function installPhoneBack(history: History): () => void {
  if (barsPort()) return () => undefined;
  const uninstall = backSteps.cover(() => {
    const over = openOverlay(document, ROLES, `dialog[open]${OWN}`);
    return over ? noteBackStep(over) ?? { close: () => closeTop(over) } : undefined;
  });
  // Ohne Eintrag davor verließe Zurück die App, bevor Based etwas schließen kann.
  const tap = () => history.keepOneBehind();
  document.addEventListener("click", tap, true);
  return () => { uninstall(); document.removeEventListener("click", tap, true); };
}
