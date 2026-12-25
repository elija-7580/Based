// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die gemeinsame Belegung in der Web-App (24.12.2026). Welche Taste was heißt, steht in packages/ui/src/actionKeys.ts;
// hier steht, was sie in jedem Bereich tut, ohne dass der Bereich etwas dafür schreibt:
//   · Ein Buchstabe drückt den sichtbaren Knopf, der ihn trägt (`keys`), auch an einem Hinweis („Undo“, Z).
//   · „.“ öffnet „More“, „/“ und ⌘F gehen in die Suche der offenen Fläche.
// Der Hörer kommt immer zuletzt dran: was ein Bereich selbst mit der Taste macht (gewählte Zeile, Entwurf), geht vor.
import { ACTION_KEYS } from "@based/ui";
import { overlayOpen } from "./areaKeys.js";
import { ownsPlainKeys } from "./goKeys.js";
import { buttonsWithKey, plainKey } from "./screenKeys.js";

export { ACTION_KEYS };

/** Die Fläche, die gerade die Tasten hat (in der geteilten Ansicht die aktive Hälfte). */
export const activePanel = (doc: Document = document) => doc.querySelector<HTMLElement>(".panel[data-active], .panel:not([data-pane])");

const shown = (el: HTMLElement) => el.getClientRects().length > 0 && !el.closest("[inert]") && !el.matches(":disabled");

/** Suche der offenen Fläche: ihr Suchfeld, oder der Knopf, der es öffnet (`data-area-search`; Aufgaben: die Lupe der Ansicht). */
export function areaSearch(doc: Document = document): HTMLElement | undefined {
  const panel = activePanel(doc);
  if (!panel) return undefined;
  const find = (selector: string) => [...panel.querySelectorAll<HTMLElement>(selector)].find((el) => shown(el) && !el.closest("[data-testid=block-editor], .based-form"));
  return find("input[type=search]:not(.dbui-input)") ?? find("[data-area-search] button")
    ?? (panel.dataset.keyArea === "Tasks" ? find(".dbui-root input.dbui-search, .dbui-root [data-db-command=KeyL]") : undefined);
}

/** Fokus in die Suche der Fläche. `false`: sie hat keine (dann öffnet „/“ die Suche der Hülle). */
export function openAreaSearch(doc: Document = document): boolean {
  if (overlayOpen()) return false;
  const at = areaSearch(doc);
  if (!at) return false;
  if (at instanceof HTMLInputElement) { at.focus(); at.select(); } else at.click();
  return true;
}

/**
 * Unter mehreren Knöpfen mit derselben Taste der gemeinte: der einzige; sonst der in der Zeile oder Vorschau, in der
 * der Fokus steht; sonst der einzige außerhalb des Kopfs. Bleibt es mehrdeutig, passiert nichts.
 */
export function chooseButton(buttons: readonly HTMLElement[], focus: Element | null): HTMLElement | undefined {
  if (buttons.length < 2) return buttons[0];
  for (let at = focus; at && !at.matches(".panel, body"); at = at.parentElement) {
    const near = buttons.filter((b) => at.contains(b));
    if (near.length) return near.length === 1 ? near[0] : undefined;
  }
  const inside = buttons.filter((b) => !b.closest(".area-topbar"));
  return inside.length === 1 ? inside[0] : undefined;
}

export function installActionKeys(win: Window): () => void {
  const doc = win.document;
  const last = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.repeat || e.isComposing || doc.documentElement.dataset.chord) return;
    const undo = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "z";
    const key = undo ? ACTION_KEYS.undo : plainKey(e);
    // Nur Buchstaben, F2 und „.“: Enter, Leertaste, Pfeile und Esc gehören dem, was den Fokus hat.
    if (!key || !/^(?:(?:Shift\+)?[A-Z]|F2|\.)$/.test(key)) return;
    // Zuletzt, weil `overlayOpen` das ganze Dokument durchsucht: im Textfeld ist vorher Schluss.
    if (ownsPlainKeys(e.target) || overlayOpen()) return;
    const toasts = [...doc.querySelectorAll<HTMLElement>(".based-toast")].flatMap((t) => buttonsWithKey(t, key));
    // ⌘Z nimmt nur zurück, was der Hinweis gerade anbietet.
    const panel = undo ? null : activePanel(doc);
    const button = toasts[0] ?? (panel ? chooseButton(buttonsWithKey(panel, key), doc.activeElement) : undefined);
    if (!button) return;
    e.preventDefault();
    button.scrollIntoView({ block: "nearest" });
    button.click();
  };
  // Bei jeder Taste neu ans Ende der Hörer am Fenster: so läuft er nach denen, die ein Bereich später angemeldet hat.
  const arm = () => { win.removeEventListener("keydown", last); win.addEventListener("keydown", last); };
  win.addEventListener("keydown", arm, true);
  return () => { win.removeEventListener("keydown", arm, true); win.removeEventListener("keydown", last); };
}
