// ⌘A wie in Notion: Es werden nur die Blöcke der Seite ausgewählt – nie Titel, Metazeile, Seitenleiste oder sonst
// etwas von der Oberfläche. In einem Eingabefeld markiert ⌘A dessen Text (wie überall); im Seitentitel wählt ein
// zweites ⌘A die Blöcke. Wo es keine Seite gibt (Home, Einstellungen), passiert nichts, statt alles blau zu färben.
import { commandOnly } from "./shortcuts.js";

export const SELECT_ALL_BLOCKS = "based:select-all-blocks";

/** Felder ohne Text (Datei, Ankreuzfeld, Schalter): Darin gibt es nichts zu markieren. */
const NO_TEXT = "[type='file'], [type='checkbox'], [type='radio'], [type='range'], [type='color'], [type='button'], [type='submit'], [type='reset'], [type='image']";

const isEditable = (el: Element | null): el is HTMLElement =>
  el instanceof HTMLElement && ((el.tagName === "INPUT" && !el.matches(NO_TEXT)) || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);

/** Der Editor der Hälfte, in der die Taste kam (geteilte Ansicht: beide stehen im Dokument); ohne Ort: die aktive. */
function editorAt(target: Element | null, doc: Document): Element | null {
  const half = target?.closest(".panel") ?? doc.querySelector(".panel[data-active]") ?? doc;
  return half.querySelector(".page-body [data-testid='block-editor']");
}

/** Was ⌘A an dieser Stelle tun soll. */
export function selectAllTarget(target: Element | null, doc: Document): "native" | "blocks" | "nothing" {
  // Menüs und Auswahllisten regeln ihre Tasten selbst; der Block-Editor auch (Text, dann alle Blöcke).
  if (target?.closest("[role='menu'], [role='listbox'], [data-testid='block-editor']")) return "native";
  // Im Dialog gilt ⌘A nur dem Feld. Sonst färbt WebKit den Dialog und die ganze Seite dahinter.
  if (target?.closest("dialog, [role='dialog']")) return isEditable(target) ? "native" : "nothing";
  if (isEditable(target)) {
    const field = target as HTMLInputElement | HTMLTextAreaElement;
    const title = target.closest(".page-head") !== null && target.tagName === "TEXTAREA";
    // Titel schon ganz markiert (oder leer): das zweite ⌘A nimmt die Blöcke.
    if (title && field.selectionStart === 0 && field.selectionEnd === field.value.length && editorAt(target, doc)) return "blocks";
    return "native";
  }
  return editorAt(target, doc) ? "blocks" : "nothing";
}

/** Am Mac gehört ⌃A dem Text: Sprung an den Zeilenanfang (Astra, E16-026). */
export function installSelectAll(win: Window): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.key.toLowerCase() !== "a" || !(e.metaKey || (e.ctrlKey && !commandOnly())) || e.shiftKey || e.altKey) return;
    const doc = win.document;
    const target = e.target instanceof Element ? e.target : null, what = selectAllTarget(target, doc);
    if (what === "native") return;
    e.preventDefault();
    if (what !== "blocks") return;
    win.getSelection()?.removeAllRanges();
    editorAt(target, doc)?.dispatchEvent(new CustomEvent(SELECT_ALL_BLOCKS));
  };
  win.addEventListener("keydown", onKey);
  return () => win.removeEventListener("keydown", onKey);
}
