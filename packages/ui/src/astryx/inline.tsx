// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ausfüllen an der Stelle statt in einem Fenster (docs/design/elements.md, „Fenster nur im Notfall“; Elija 22.12.2026:
// „allgemein popups reduzieren“, „eher so einzelne Felder“). Zwei Bausteine:
// - BasedInlineForm: mehrere Angaben, steht im Seitenfluss dort, wo das Ergebnis erscheint. Gleiche Angaben wie BasedDialog.
// - BasedInlineName: ein Name, direkt in der Zeile oder im Titel. Enter und Verlassen speichern, Escape verwirft.
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useReturnFocus } from "../native/returnFocus.js";
import { BasedDialog, BasedDialogFooter, BasedField, BasedTextArea } from "./index.js";

export interface BasedInlineFormProps {
  onClose: () => void;
  title: string;
  subtitle?: string | undefined;
  children: ReactNode;
  /** Aktionen unter den Feldern, primäre zuletzt. */
  actions?: ReactNode;
  /** Solange etwas läuft, schließt Escape nicht. */
  busy?: boolean;
  /** ⌘↵ speichert, auch aus einem mehrzeiligen Feld oder von einem Knopf aus. */
  onSubmit?: (() => void) | undefined;
  /** Steht Getipptes in einem Feld, fragt das erste Escape nach, erst das zweite verwirft. Standard: an, wo `onSubmit`
   *  speichert. `false`, wenn `onClose` selbst nachfragt. */
  guard?: boolean | undefined;
  /** Das Formular geht mit einem früher begonnenen Text auf: Er zählt als getippt, Escape und Verlassen fragen. */
  restored?: boolean | undefined;
  /** Weiß das Formular selbst, ob etwas ungespeichert ist (auch eine Auswahl oder ein gerade nicht gezeigtes Feld), sagt es
   *  das hier. Sonst zählt, ob jemand getippt hat und ein Feld Text trägt. */
  unsaved?: boolean | undefined;
  testID?: string;
}

/** Ein Formular mit ungespeichertem Text, wie es die App beim Verlassen der Ansicht fragt. */
export interface FormDraft { label: string; dirty(): boolean; save(): Promise<boolean>; discard(): void }
/** Hook der App, der Formulare für die Rückfrage beim Verlassen anmeldet (apps/web shell/draftGuard.ts). Ohne App: nichts. */
export const FormDrafts = createContext<(draft: FormDraft) => unknown>(() => undefined);

/** Gleich nach dem Speichern führt mancher Weg weiter, bevor das Formular weg ist: dann ist nichts mehr zu fragen. */
const SAVED_MS = 1000;
const SAVE_WAIT_MS = 15_000;

// Ein verstecktes Feld (Dateiauswahl) nimmt keinen Fokus: der bliebe sonst draußen, und Escape schlösse nichts.
const TEXT = "input:not([type=checkbox], [type=radio], [type=file], [hidden]), textarea, [contenteditable=true]";

const holdsText = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(TEXT)].some((f) =>
  (f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement ? (f.type === "search" ? "" : f.value) : f.textContent ?? "").trim() !== "");

export function BasedInlineForm({ onClose, title, subtitle, children, actions, busy, onSubmit, guard = !!onSubmit, restored = false, unsaved, testID }: BasedInlineFormProps) {
  const root = useRef<HTMLElement>(null);
  const heading = useId();
  const [asked, setAsked] = useState(false);
  const typed = useRef(restored);
  const now = useRef({ onClose, onSubmit, busy, guard, unsaved, asked });
  now.current = { onClose, onSubmit, busy, guard, unsaved, asked };
  const holds = (el: HTMLElement) => now.current.unsaved ?? (typed.current && holdsText(el));
  const busyUntil = useRef(-Infinity); // 0 hieße: in der ersten Sekunde nach dem Laden gilt nichts als ungespeichert
  useEffect(() => { if (busy) return () => { busyUntil.current = performance.now(); }; }, [busy]);
  // Navigation, Zurück und Schließen gingen am Escape vorbei und nahmen Getipptes mit (Prüfung 26.12.2026, C05-4)
  useContext(FormDrafts)({
    label: title,
    dirty: () => guard && !busy && performance.now() - busyUntil.current > SAVED_MS && !!root.current && holds(root.current),
    save: async () => {
      if (!onSubmit) return false;
      const el = root.current;
      onSubmit();
      // Gespeichert ist es, wenn das Formular geht; steht es danach noch da, sagt es selbst, was fehlt.
      const end = performance.now() + SAVE_WAIT_MS;
      do await new Promise((next) => setTimeout(next, 50)); while (el?.isConnected && now.current.busy && performance.now() < end);
      return !el?.isConnected;
    },
    discard: () => onClose(),
  });
  useReturnFocus();
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>(TEXT) ?? el).focus({ preventScroll: true });
    el.firstElementChild?.scrollIntoView?.({ block: "nearest" });
    const submits = (e: KeyboardEvent) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !e.isComposing;
    // Knöpfe und Ankreuzfelder verbrauchen Enter selbst, deshalb schon beim Hineinlaufen abfangen
    const early = (e: KeyboardEvent) => {
      if (!submits(e) || !now.current.onSubmit) return;
      e.preventDefault();
      e.stopPropagation();
      if (!now.current.busy) now.current.onSubmit();
    };
    const late = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const target = e.target as HTMLElement;
      if (e.key === "Escape") {
        // Ein offenes Menü gehört zuerst zu; ebenso ein Fenster, das im Formular liegt (Auswahl für „@“): Esc schließt nur dieses
        if (e.defaultPrevented || target.getAttribute("aria-expanded") === "true" || target.closest("dialog, [role=dialog], [role=alertdialog], [role=menu]")) return;
        e.preventDefault();
        e.stopPropagation();
        if (now.current.busy) return;
        // Astra, 26.12.2026: Escape nahm Getipptes ohne ein Wort mit
        if (now.current.guard && !now.current.asked && holds(el)) { setAsked(true); return; }
        now.current.onClose();
        return;
      }
      // Einzeltasten des Bereichs (1 bis 9, N, J, K) gehören nicht hierher: ein „1“ auf einem Knopf verließe das Formular
      if (e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey && !target.matches(TEXT)) e.stopPropagation();
    };
    const input = (e: Event) => { if ((e.target as HTMLElement).matches(TEXT)) { typed.current = true; setAsked(false); } };
    el.addEventListener("input", input);
    el.addEventListener("keydown", early, true);
    el.addEventListener("keydown", late);
    return () => { el.removeEventListener("input", input); el.removeEventListener("keydown", early, true); el.removeEventListener("keydown", late); };
  }, []);
  // Statt `:has(> .astryx-field)` in elements.css: deren Ziel hat keine Klasse, das kostete bei jeder Eingabe der App.
  useLayoutEffect(() => {
    const el = root.current!;
    const mark = () => { el.toggleAttribute("data-fields", [...el.children].some((child) => child.classList.contains("astryx-field"))); };
    mark();
    const seen = new MutationObserver(mark);
    seen.observe(el, { childList: true });
    return () => seen.disconnect();
  }, []);
  return (
    <section ref={root} role="form" className="based-form" aria-labelledby={heading} aria-busy={busy || undefined} tabIndex={-1} data-testid={testID}>
      <header className="based-form-head">
        <h2 id={heading} className="t-heading">{title}</h2>
        {subtitle ? <p className="t-desc">{subtitle}</p> : null}
      </header>
      {children}
      {asked ? <p className="t-desc" role="status" ref={(e) => e?.scrollIntoView?.({ block: "nearest" })}>Not saved yet. Press Esc again to discard.</p> : null}
      {actions ? <BasedDialogFooter>{actions}</BasedDialogFooter> : null}
    </section>
  );
}

/** Dieselben Angaben als Fenster: nur für ein Formular, das auch ohne eigene Stelle geöffnet wird (⌘K, Menü einer Zeile). */
export function BasedFormDialog({ subtitle, onSubmit, guard: _guard, restored: _restored, unsaved: _unsaved, ...props }: BasedInlineFormProps) {
  return <BasedDialog open form {...props} {...(subtitle ? { subtitle } : {})} {...(onSubmit ? { onSubmit } : {})} />;
}

export interface BasedInlineNameProps {
  /** Name für Screenreader, z. B. „Folder name“. */
  label: string;
  value: string;
  /** Speichert; wirft die Meldung, die am Feld stehen soll. */
  onSave: (name: string) => unknown;
  onClose: () => void;
  placeholder?: string;
  /** So viele Zeichen sind markiert (bei Dateien ohne Endung), Standard: alle. */
  select?: number;
  /** Tastatur am Telefon, z. B. „decimal“ für einen Betrag. */
  inputMode?: "text" | "decimal" | "numeric" | "tel" | "email" | "url";
  /** Leer ist erlaubt (Ziel, Budget): speichert den leeren Wert. */
  allowEmpty?: boolean;
  /** Mehrere Zeilen (Beschreibung): Enter speichert, ⇧Enter bricht um. */
  multiline?: boolean;
  /** Geht die Ansicht zu, während noch geschrieben wird (Zurück, ⌘K), speichert auch das. */
  saveOnUnmount?: boolean;
  testID?: string;
}

export function BasedInlineName({ label, value, onSave, onClose, placeholder, select, inputMode, allowEmpty, multiline, saveOnUnmount, testID }: BasedInlineNameProps) {
  const [name, setName] = useState(value);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const done = useRef(false);
  useReturnFocus();
  useEffect(() => {
    // Nach dem Menü, das hierher führte: das gibt seinen Fokus erst im nächsten Bild zurück
    const take = () => { const el = input.current; if (!el || document.activeElement === el) return; el.focus(); el.setSelectionRange(0, select ?? el.value.length); };
    take();
    const frame = requestAnimationFrame(take);
    return () => cancelAnimationFrame(frame);
  }, []);
  const close = () => { done.current = true; onClose(); };
  const save = async (left: boolean) => {
    if (done.current) return;
    const next = name.trim();
    if ((!next && !allowEmpty) || next === value.trim()) return !next && !allowEmpty && !left ? setError("Enter a name.") : close();
    done.current = true;
    try { await onSave(next); onClose(); } catch (e) { done.current = false; setError(e instanceof Error ? e.message : String(e)); }
  };
  const leave = useRef(() => {});
  leave.current = () => {
    const next = name.trim();
    if (!saveOnUnmount || done.current || next === value.trim() || (!next && !allowEmpty)) return;
    done.current = true;
    void (async () => onSave(next))().catch(() => undefined);
  };
  useEffect(() => () => leave.current(), []);
  const change = (v: string) => { setName(v); setError(undefined); };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && !(multiline && e.shiftKey)) { e.preventDefault(); e.stopPropagation(); void save(false); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
  };
  const shared = { label, labelHidden: true, value: name, inputRef: input, onChange: change, onKeyDown, ...(placeholder ? { placeholder } : {}), ...(error ? { error } : {}) };
  return (
    <span className="based-inline-name" data-testid={testID}
      // Die Zeile darunter öffnet, zieht und wählt aus; im Feld tut sie nichts davon
      onClick={(e) => { e.stopPropagation(); }} onDoubleClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}
      onBlur={() => { requestAnimationFrame(() => { if (input.current && document.activeElement !== input.current && document.hasFocus()) void save(true); }); }}>
      {multiline ? <BasedTextArea {...shared} rows={3} /> : <BasedField {...shared} {...(inputMode ? { inputMode } : {})} />}
    </span>
  );
}
