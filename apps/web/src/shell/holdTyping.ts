// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// „New task“ und sofort lostippen: Bis der Bereich offen ist und sein Feld den Fokus hat, vergeht Zeit (Code laden,
// Liste lesen, Dialog öffnen). Die Anfangsbuchstaben gingen verloren oder lösten Tastenkürzel aus. `holdTyping` fängt
// sie auf und gibt sie dem ersten Feld, das den Fokus bekommt. Für neue Seiten und Datenbanken gilt freshPage.ts.
import { editable, typeAheadStep, type TypedAhead } from "./freshPage.js";

/** Länger wartet niemand auf ein Feld; danach gelten die Tasten wieder, wo der Fokus ist. */
const WINDOW_MS = 3000;

let release: (() => void) | undefined;

/** Das Aufgefangene, wie es ins Feld gehört: Ein Zeilenumbruch gilt nur dort, wo es Zeilen gibt. */
export function heldText(typed: TypedAhead, multiline: boolean): string {
  return multiline && typed.body !== undefined ? typed.title + "\n" + typed.body : typed.title;
}

/** Tasten ab jetzt auffangen, bis ein Feld den Fokus bekommt, man klickt, abbricht (Esc, Tab, Kürzel) oder die Zeit abläuft. */
export function holdTyping(target: Window = window): void {
  release?.();
  const typed: TypedAhead = { title: "" };
  let flushing: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    clearTimeout(flushing);
    target.removeEventListener("keydown", onKey, true);
    target.removeEventListener("pointerdown", stop, true);
    target.removeEventListener("focusin", onFocus, true);
    if (release === stop) release = undefined;
  };
  const onKey = (e: KeyboardEvent) => {
    // Ein zweites Enter soll den halb offenen Dialog nicht absenden: schlucken und weiter warten.
    const step = e.key === "Enter" && typed.body !== undefined && !e.metaKey && !e.ctrlKey ? "take" : typeAheadStep(typed, e);
    if (step === "take") {
      e.preventDefault();
      e.stopImmediatePropagation();
    } else if (step === "stop") stop();
  };
  const onFocus = (e: Event) => {
    const field = e.target as Element | null;
    if (flushing !== undefined || !editable(field)) return;
    // Erst nach den Effekten des Dialogs einsetzen. Bis dahin weiter auffangen, sonst überholt eine Taste das Aufgefangene.
    flushing = setTimeout(() => {
      flushing = undefined;
      const active = target.document.activeElement;
      if (!editable(active)) return; // Fokus ging weiter (Dialog baut sich noch auf): auf das nächste Feld warten
      stop();
      const text = heldText(typed, active instanceof HTMLTextAreaElement);
      if (text) target.document.execCommand("insertText", false, text);
    }, 0);
  };
  const timer = setTimeout(stop, WINDOW_MS);
  release = stop;
  target.addEventListener("keydown", onKey, true);
  target.addEventListener("pointerdown", stop, true);
  target.addEventListener("focusin", onFocus, true);
}
