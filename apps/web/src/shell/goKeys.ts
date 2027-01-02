// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tastatur ohne Maus (Elija 11.12.2026: „all das soll tastaturbasiert sein“): einfache Tasten für die Hülle, wenn kein
// Textfeld den Fokus hat. `g` + Buchstabe springt in einen Bereich (Buchstabe = Feld `jump` in NAV, sidebarNav.ts),
// `c` öffnet Create, `/` die Suche, `?` die Tastenkürzel, `s` + Taste steuert die geteilte Ansicht. Diese vier Tasten gehören der Hülle;
// Bereiche belegen sie nicht. Listen in den Bereichen nutzen shell/listKeys.ts. Rein bis auf installGoKeys.
import { NAV, type NavID } from "./sidebarNav.js";

export type JumpTarget = NavID | "meetings";
export type GoAction =
  | { kind: "jump"; id: JumpTarget }
  | { kind: "create" }
  | { kind: "search" }
  | { kind: "shortcuts" }
  | { kind: "otherPane" }
  | { kind: "closeSplit" };

/** Zweite Taste nach `s`. */
const SPLIT: Record<string, GoAction> = { s: { kind: "otherPane" }, c: { kind: "closeSplit" } };

/** So lange wartet die Hülle nach `g` oder `s` auf die zweite Taste. */
export const CHORD_MS = 1500;

export interface GoState { prefix?: "g" | "s" }

/** Eine Taste (ohne Modifikator, klein geschrieben) verarbeiten. `taken`: die Taste gehört der Hülle (preventDefault). */
export function goKeyStep(state: GoState, key: string, visible: (id: JumpTarget) => boolean = () => true): { state: GoState; action?: GoAction; taken: boolean } {
  if (state.prefix === "g") {
    // Keep the former Notifications shortcut for existing users.
    const jump = key === "n" ? "i" : key;
    if (jump === "e" && visible("meetings")) return { state: {}, action: { kind: "jump", id: "meetings" }, taken: true };
    const def = NAV.find((n) => n.jump === jump && visible(n.id));
    return def ? { state: {}, action: { kind: "jump", id: def.id }, taken: true } : { state: {}, taken: false };
  }
  if (state.prefix === "s") {
    const action = SPLIT[key];
    return action ? { state: {}, action, taken: true } : { state: {}, taken: false };
  }
  if (key === "g" || key === "s") return { state: { prefix: key }, taken: true };
  if (key === "c") return { state: {}, action: { kind: "create" }, taken: true };
  if (key === "/") return { state: {}, action: { kind: "search" }, taken: true };
  // „?“ wie in Linear und Gmail: Übersicht der Tastenkürzel (sonst nur ⇧⌘/)
  if (key === "?") return { state: {}, action: { kind: "shortcuts" }, taken: true };
  return { state: {}, taken: false };
}

/** Nimmt das Ziel Text auf, oder hat dort etwas eigene Tasten (Menü, Dialog, Raster, Editor)? Dann schweigt die Hülle. */
export function ownsPlainKeys(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  // Zuerst das Ziel, dann erst das ganze Dokument: `modalOpen` geht jedes Element durch, bei einer langen Seite mehrere
  // Millisekunden – und das lief beim Schreiben für jeden Buchstaben mehrmals.
  // Ein natives <dialog> trägt kein role-Attribut: ohne diese Prüfung hielten N, R, E, A … hinter ihm jeden Bereich in Gang.
  return targetOwnsKeys(t) || modalOpen(t.ownerDocument);
}
function targetOwnsKeys(t: HTMLElement): boolean {
  if (t.closest("dialog")) return true;
  if (t.isContentEditable || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return true;
  if (t instanceof HTMLInputElement) return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(t.type);
  // In Tasks schreiben Buchstaben nicht in die Zellen (`typeToEdit` aus): c, /, ?, g, s und W gelten auch auf der Tabelle.
  if (t.matches("[role$=grid]:not([data-editing])") && t.closest("[data-letters=free]")) return !!t.parentElement && targetOwnsKeys(t.parentElement);
  // Eine Bereichsliste (data-list-keys) ist kein Menü und kein Zellenraster: dort gelten g, c, / und s weiter.
  // Vom Ziel aus prüfen, nicht per querySelector: geschlossene Astryx-Menüs stehen mit role=menu im DOM.
  return !!t.closest("[role=textbox], [role=searchbox], [role=menu], [role=listbox]:not([data-list-keys]), [role=dialog], [role$=grid]:not([data-list-keys]), [role=application], [data-testid=block-editor], [data-plain-keys=off]");
}

/** Astryx blendet einen geschlossenen Dialog sofort aus und ruft `close()` erst im Effekt danach: so lange zählt er nicht. */
const shown = (el: Element) => typeof el.checkVisibility !== "function" || el.checkVisibility();
/**
 * Steht ein modaler Dialog offen? Native <dialog> tragen kein role-Attribut; dann gehören alle Tasten ihm, auch wenn
 * der Fokus nur auf seiner Überschrift steht. Sonst öffnete „c“ hinter dem Dialog Create und „g e“ wechselte den Bereich.
 */
export function modalOpen(doc: Pick<Document, "querySelectorAll">): boolean {
  const modal = globalThis.CSS?.supports?.("selector(:modal)") ? "dialog:modal" : "dialog[open]";
  return [...doc.querySelectorAll(modal + ", [role=dialog][aria-modal=true]")].some(shown);
}

/** So lange nach der ersten Taste erscheint die Anzeige der Folgetasten: wer die Taste kennt, sieht sie nie. */
export const CHORD_HINT_MS = 350;
let hint: string | undefined;
const hintListeners = new Set<() => void>();
const setHint = (v: string | undefined) => { if (hint !== v) { hint = v; hintListeners.forEach((f) => f()); } };
/** Die angefangene Tastenfolge („g“ oder „s“), sobald sie eine Weile steht (components/ShortcutHud.tsx zeigt die Folgetasten). */
export const chordHint = {
  get: () => hint,
  subscribe(f: () => void) { hintListeners.add(f); return () => { hintListeners.delete(f); }; },
};

/** „g“ und „s“ gehalten sind ein Druck, nicht zwei: sonst wechselte ein langes „S“ die Hälfte (Astra, E15-020). */
const heldPrefix = (e: KeyboardEvent) => e.repeat && ["g", "s"].includes(e.key.toLowerCase());

export function installGoKeys(win: Window, run: (a: GoAction) => void, visible: (id: JumpTarget) => boolean = () => true): () => void {
  let state: GoState = {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hintTimer: ReturnType<typeof setTimeout> | undefined;
  const show = (prefix: string | undefined) => {
    if (prefix) win.document.documentElement.dataset.chord = prefix;
    else delete win.document.documentElement.dataset.chord;
    clearTimeout(hintTimer);
    if (prefix) hintTimer = setTimeout(() => setHint(prefix), CHORD_HINT_MS);
    else setHint(undefined);
  };
  const onKey = (e: KeyboardEvent) => {
    // Escape clears the cell, but keyboard focus remains in the grid. Allow only G
    // and its follow-up here. Active cells, text inputs and embedded editors own all text.
    const idleGridJump = (state.prefix === "g" || e.key.toLowerCase() === "g")
      && e.target instanceof HTMLElement && e.target.matches("[data-jump-ready]")
      && !ownsPlainKeys(e.target.parentElement);
    // Retargeted keyboard events can report a custom element instead of its inner input.
    const origin = e.composedPath()[0] ?? e.target;
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || (!idleGridJump && (ownsPlainKeys(origin) || (origin !== e.target && ownsPlainKeys(e.target)))) || modalOpen(win.document)) { state = {}; show(undefined); return; }
    if (e.key === "Shift" || heldPrefix(e)) return;
    const r = goKeyStep(state, e.key.toLowerCase(), visible);
    state = r.state;
    clearTimeout(timer);
    show(state.prefix);
    if (state.prefix) timer = setTimeout(() => { state = {}; show(undefined); }, CHORD_MS);
    if (r.taken) e.preventDefault();
    if (r.action) run(r.action);
  };
  // Die Taste nach „g“ oder „s“ gehört der Hülle, bevor ein Bereich sie sieht (Fangphase): sonst hieße „g x“ in einer
  // Liste „Zeile auswählen“ und „g l“ bei den Agenten „nächster Agent“. Auch ein Buchstabe ohne Ziel endet hier.
  const onFollow = (e: KeyboardEvent) => {
    if (!state.prefix) return;
    const plain = e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey;
    const before = e.defaultPrevented;
    onKey(e);
    // Die Hülle hat sie genommen, oder sie war frei (kein Textfeld) und ohne Ziel.
    if (!before && plain && (e.defaultPrevented || !ownsPlainKeys(e.composedPath()[0] ?? e.target))) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  // Klick und Fensterwechsel beenden die Folge: „S“, Klick in die andere Hälfte, „C“ heißt Create (Astra, E15-021).
  const drop = () => { if (!state.prefix) return; state = {}; clearTimeout(timer); show(undefined); };
  win.addEventListener("keydown", onFollow, true);
  win.addEventListener("keydown", onKey);
  win.addEventListener("pointerdown", drop, true);
  win.addEventListener("blur", drop);
  return () => { win.removeEventListener("pointerdown", drop, true); win.removeEventListener("blur", drop); win.removeEventListener("keydown", onFollow, true); win.removeEventListener("keydown", onKey); clearTimeout(timer); show(undefined); };
}
