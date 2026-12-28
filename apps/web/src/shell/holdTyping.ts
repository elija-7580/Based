// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// „New task“ und sofort lostippen: Bis der Bereich offen ist und sein Feld den Fokus hat, vergeht Zeit (Code laden,
// Liste lesen, Dialog öffnen). Die Anfangsbuchstaben gingen verloren oder lösten Tastenkürzel aus. `holdTyping` fängt
// sie auf und gibt sie dem Feld, das dafür aufgeht: keinem, das vorher schon da war, und keinem Suchfeld (Astra,
// E15-002). Für neue Seiten und Datenbanken gilt freshPage.ts.
import { prompts } from "./prompts.js";
import { editable, typeAheadStep, type TypedAhead } from "./freshPage.js";

/** Länger wartet niemand auf ein Feld; danach gelten die Tasten wieder, wo der Fokus ist. */
const WINDOW_MS = 3000;
/** So lange wird weiter aufgefangen, wenn schon getippt wurde (langsames Netz). */
const TYPED_MS = 12_000;
/** So lange liegt Aufgefangenes danach noch bereit: Geht das Formular spät auf, steht es darin (Astra, E15-003). */
const KEEP_MS = 60_000;

const FIELDS = "input, textarea, [contenteditable]";

let release: (() => void) | undefined;

/** Das Aufgefangene, wie es ins Feld gehört: Wo es keine Zeilen gibt, steht statt des Umbruchs ein Leerzeichen (Astra, E15-004). */
export function heldText(typed: TypedAhead, multiline: boolean): string {
  return typed.body ? typed.title + (multiline ? "\n" : " ") + typed.body : typed.title;
}

const isSearch = (el: HTMLElement) => (el instanceof HTMLInputElement && el.type === "search") || !!el.closest("[role=search], [role=searchbox]");

/** Setzt den Text ein, wie getippt. `false`: Das Feld hat ihn nicht genommen. */
function insert(field: HTMLElement, text: string): boolean {
  const doc = field.ownerDocument;
  if (doc.execCommand?.("insertText", false, text)) return true;
  if (!(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) || field.readOnly || field.disabled) return false;
  const at = field.selectionStart ?? field.value.length;
  try { field.setRangeText(text, at, field.selectionEnd ?? at, "end"); } catch { return false; }
  field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
  return true;
}

/** Tasten ab jetzt auffangen, bis das neue Feld den Fokus bekommt, man klickt, abbricht (Esc, Tab, Kürzel) oder die Zeit abläuft. */
export function holdTyping(target: Window = window): void {
  release?.();
  const doc = target.document;
  const typed: TypedAhead = { title: "" };
  const before = new WeakSet<Element>([...doc.querySelectorAll(FIELDS)].filter((el) => (el.checkVisibility?.() ?? true) && !el.closest("dialog, [role=dialog]")));
  let catching = true;
  let field: HTMLElement | undefined;
  let flushing: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    clearTimeout(flushing);
    target.removeEventListener("keydown", onKey, true);
    target.removeEventListener("pointerdown", onPointer, true);
    target.removeEventListener("focusin", onFocus, true);
    if (release === stop) release = undefined;
  };
  /** Das Feld, das für diesen Wunsch aufging. */
  const wanted = (el: Element | null): el is HTMLElement => editable(el) && !before.has(el) && !isSearch(el);
  const onKey = (e: KeyboardEvent) => {
    // Eine Rückfrage (ungespeicherter Entwurf) ist offen: ihr gehört die Tastatur.
    if (prompts.current()) return stop();
    if (!catching) { if (e.key === "Escape") stop(); return; }
    // Ein zweites Enter soll den halb offenen Dialog nicht absenden: schlucken und weiter warten.
    const step = e.key === "Enter" && typed.body !== undefined && !e.metaKey && !e.ctrlKey ? "take" : typeAheadStep(typed, e);
    if (step === "take") {
      e.preventDefault();
      e.stopImmediatePropagation();
    } else if (step === "stop") stop();
  };
  // Ein Klick ist eine neue Absicht, außer er geht in das Feld, auf das gewartet wird.
  const onPointer = (e: Event) => {
    const el = e.target instanceof Element ? e.target.closest(FIELDS) : null;
    if (!wanted(el)) stop();
  };
  const onFocus = (e: Event) => {
    const el = e.target as Element | null;
    if (!wanted(el)) return;
    field = el;
    // Erst nach den Effekten des Dialogs einsetzen. Bis dahin weiter auffangen, sonst überholt eine Taste das Aufgefangene.
    flushing ??= setTimeout(() => {
      flushing = undefined;
      const now = doc.activeElement;
      // Ein Suchfeld oder ein altes Feld hat sich dazwischengedrängt: Das Getippte gehört dem Neuen.
      if (now !== field && editable(now) && !wanted(now) && field?.isConnected) field.focus();
      const active = doc.activeElement;
      if (!wanted(active)) return; // Fokus ging weiter (Dialog baut sich noch auf): auf das nächste Feld warten
      const text = heldText(typed, active instanceof HTMLTextAreaElement);
      // Nicht genommen: weiter bereithalten, aber die Tasten wieder freigeben.
      if (text && !insert(active, text)) { catching = false; return; }
      stop();
    }, 0);
  };
  const later = (ms: number, then: () => void) => { timer = setTimeout(then, ms); };
  // Wurde schon getippt, bleibt es liegen, bis das Feld da ist: sonst wären die ersten Buchstaben verloren.
  let timer = setTimeout(() => {
    if (!heldText(typed, true)) return stop();
    later(TYPED_MS, () => { catching = false; later(KEEP_MS, stop); });
  }, WINDOW_MS);
  release = stop;
  target.addEventListener("keydown", onKey, true);
  target.addEventListener("pointerdown", onPointer, true);
  target.addEventListener("focusin", onFocus, true);
}
