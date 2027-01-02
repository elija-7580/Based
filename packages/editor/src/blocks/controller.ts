// ADR 0016 (E2/E3): Zustand eines Block-Editors außerhalb von React – Fokus-Manager (Cursor = Block + Offsets),
// Blockauswahl (Menge von Block-IDs) und die Ausführung von Befehlen. Die Ansicht meldet ihre Textfelder an; nach
// jedem Rendern setzt der Controller den ausstehenden Cursor ins DOM.
import { blockCommands as cmd, plainText, type EditorFocus, type WorkspaceStore } from "@based/core";
import { drawEverything } from "@based/ui";
import { offsetAtPoint, selectionIn, setSelectionIn, textLength } from "./dom.js";

type Listener = () => void;

/** Cursor bzw. Textauswahl in einem Block (UTF-16-Offsets wie der Kern; eine Erwähnung zählt ihre Textlänge). */
export interface Caret {
  id: string;
  from: number;
  to: number;
}

/** Textänderung in der Form von Y.Text: behalten, einfügen, löschen. */
export type TextDelta = readonly { insert?: unknown; delete?: number | undefined; retain?: number | undefined }[];

/** Eine Stelle im Text nach der Änderung `delta`. `stay`: genau an der Stelle Eingefügtes schiebt nicht mit. */
export function shiftOffset(pos: number, delta: TextDelta, stay = false): number {
  // `at` zählt im alten Text, wie `pos`; `gap` ist der Anfang der laufenden Löschung: Dort steht auch, was sie ersetzt.
  let at = 0, gap = 0, out = pos;
  for (const op of delta) {
    if (op.retain !== undefined) gap = at += op.retain;
    else if (typeof op.insert === "string") {
      if (stay ? gap < pos : gap <= pos) out += op.insert.length;
    } else if (op.delete !== undefined) {
      if (at < pos) out -= Math.min(op.delete, pos - at);
      at += op.delete;
    }
    if (gap > pos) break;
  }
  return Math.max(0, out);
}

/** Die eine zusammenhängende Änderung zwischen zwei Texten. */
export function textDelta(old: string, next: string): TextDelta {
  let from = 0;
  while (from < old.length && from < next.length && old[from] === next[from]) from++;
  let end = 0;
  while (end < old.length - from && end < next.length - from && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
  return [{ retain: from }, { delete: old.length - from - end }, { insert: next.slice(from, next.length - end) }];
}

/**
 * Wo ein gemerktes Textstück inzwischen steht, wenn der Block sich geändert hat, während etwas wartete (KI-Antwort,
 * offenes Feld). `undefined`: das Stück selbst ist nicht mehr dasselbe, dann wird nichts ersetzt.
 */
export function rebaseRange(old: string, next: string, from: number, to: number): { from: number; to: number } | undefined {
  const delta = textDelta(old, next);
  const start = shiftOffset(from, delta), end = from === to ? start : shiftOffset(to, delta, true);
  return next.slice(start, end) === old.slice(from, to) ? { from: start, to: end } : undefined;
}

export const OBJECT = "\uFFFC";
/** Wortlaut mit Platzhaltern gleicher Länge für Erwähnungen und Formeln: Ihr Text ist nicht getippt und nur ganz ersetzbar. */
export const masked = (runs: readonly cmd.Run[]): string => runs.map((r) => (r.mention !== undefined || r.eq !== undefined ? OBJECT.repeat(r.t.length) : r.t)).join("");

/** Anfang des Getippten eines offenen Menüs („/ta“, „@an“): vor der Schreibmarke, sonst an der gemerkten Stelle; `undefined`: weg. */
export function typedAt(text: string, at: number, typed: string, caret: number | undefined): number | undefined {
  if (caret !== undefined && caret >= typed.length && text.slice(caret - typed.length, caret) === typed) return caret - typed.length;
  return text.slice(at, at + typed.length) === typed ? at : undefined;
}

const HAND = ["keydown", "pointerdown", "mousedown", "beforeinput", "compositionstart", "blur"] as const;
/**
 * Ist die Hand seit einer aufgeschobenen Taste weiter (Taste, Klick, Eingabe, Eingabehilfe, anderes Feld oder Fenster)?
 * Dann gilt die Taste nicht mehr. Der Tastendruck, in dem das Warten beginnt, ist am Fenster schon vorbei. Immer mit `stop` beenden.
 */
export function watchHand(win: Window): { moved: () => boolean; stop: () => void } {
  let moved = false;
  const stop = () => { for (const k of HAND) win.removeEventListener(k, on, true); };
  const on = () => { moved = true; stop(); };
  for (const k of HAND) win.addEventListener(k, on, true);
  return { moved: () => moved, stop };
}

/**
 * Gehört die Taste der Eingabehilfe (Japanisch, Chinesisch, Koreanisch)? WebKit beendet die Eingabe schon vor dem Enter,
 * das die Zeichen bestätigt: Dann verrät es nur noch `keyCode` 229 (wie apps/web/src/shell/composing.ts).
 */
export const inComposition = (e: { keyCode: number; nativeEvent: { isComposing: boolean } }): boolean => e.nativeEvent.isComposing || e.keyCode === 229;

/** Leere Textzeile ohne Eingerücktes: nur die darf ein eingefügter Block ersetzen. */
export function isEmptyLine(store: WorkspaceStore, id: string): boolean {
  const b = store.blocks.get(id);
  return b !== undefined && b.trashedAt === undefined && cmd.isTextBlock(b) && plainText(b.text) === "" && store.children("b:" + id).length === 0;
}

/** Eingabefelder in Blöcken (Sprache suchen, Bildlink, Datenbank- und Tabellenzellen) behalten ihre Tasten und ihre Zwischenablage. */
export function ownsInput(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  if (!el) return false;
  if (el.closest("input, textarea, select")) return true;
  const field = el.closest<HTMLElement>("[contenteditable]:not([contenteditable=false])");
  return field !== null && field.dataset.editableId === undefined && el.closest("[data-editable-id]") === null && field.closest(".bx2-editor") !== null;
}

export class EditorController {
  caret: Caret | undefined;
  private pending = false;
  /** Wunsch-x beim Wechsel mit ↑/↓ und die Kante, an der der Cursor landen soll. */
  private pendingPoint: { x: number; edge: "first" | "last" } | undefined;
  selected: readonly string[] = [];
  /** Anker der Blockauswahl (für ⇧↑/⇧↓). */
  anchor: string | undefined;
  /**
   * Marks für das nächste getippte Zeichen an genau dieser Stelle (⌘B ohne Auswahl, nach **fett**): `null` = ohne
   * Formatierung. Gilt nur, solange der Cursor dort steht.
   */
  stored: { id: string; at: number; marks: Record<string, unknown> | null } | undefined;
  /** Block mit laufender IME-Komposition (dessen DOM wird nicht neu geschrieben). */
  composing: string | undefined;
  /** Was die laufende Komposition ersetzt, im Text des Modells; wandert mit fremden Änderungen mit. */
  composeStart: Caret | undefined;
  private readonly editables = new Map<string, HTMLElement>();
  private readonly listeners = new Set<Listener>();
  private version = 0;
  root: HTMLElement | null = null;

  constructor(readonly store: WorkspaceStore, readonly pageID: string) {}

  subscribe = (fn: Listener) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getVersion = () => this.version;
  private changed() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  register(id: string, el: HTMLElement | null) {
    if (el) this.editables.set(id, el);
    else this.editables.delete(id);
  }
  editable(id: string): HTMLElement | undefined {
    return this.editables.get(id);
  }

  /** Cursor setzen; wird angewandt, sobald das Feld gerendert ist (sofort, wenn es schon steht). */
  setCaret(c: Caret | undefined, point?: { x: number; edge: "first" | "last" }) {
    this.caret = c;
    this.pending = c !== undefined;
    this.pendingPoint = point;
    if (c && this.selected.length) {
      this.selected = [];
      this.changed();
    }
    // Fallback, falls kein Rendern folgt (reine Navigation)
    requestAnimationFrame(() => {
      // Das Ziel steht noch nicht da (Ende einer langen Seite, die eben aufgeht): jetzt zeichnen
      if (this.pending && this.caret && !this.editables.has(this.caret.id)) drawEverything();
      this.applyPending();
    });
    this.applyPending();
  }

  /** Aus der Ansicht nach jedem Rendern eines Felds. */
  applyPending(id?: string) {
    if (!this.pending || !this.caret || (id !== undefined && id !== this.caret.id)) return;
    const el = this.editables.get(this.caret.id);
    if (!el || !el.isConnected) return;
    if (this.pendingPoint) {
      const off = offsetAtPoint(el, this.pendingPoint.x, this.pendingPoint.edge);
      this.caret = { id: this.caret.id, from: off, to: off };
      this.pendingPoint = undefined;
    }
    const len = textLength(el);
    const from = Math.min(this.caret.from, len), to = Math.min(this.caret.to, len);
    if (el.ownerDocument.activeElement !== el) focusFresh(el);
    setSelectionIn(el, from, to);
    this.pending = false;
    scrollIntoViewIfNeeded(el);
  }

  /**
   * Nach dem Neuschreiben eines Felds (Modell → DOM) oder nach einem Neu-Einhängen (Block hat den Elternteil
   * gewechselt): den Cursor wieder setzen, wenn er in diesem Block steht und der Fokus nicht woanders ist.
   */
  restore(id: string) {
    if (!this.caret || this.caret.id !== id) return;
    const el = this.editables.get(id);
    if (!el || !el.isConnected) return;
    const active = el.ownerDocument.activeElement;
    const free = active === el || active === null || active === el.ownerDocument.body || active === this.root;
    if (!this.pending && !free) return;
    this.pending = true;
    this.applyPending(id);
  }

  /**
   * ADR 0016 (E7): Ein anderer hat den Text eines Blocks geändert (Delta wie Y.Text). Steht die eigene Schreibmarke
   * darin, wird sie mitverschoben und nach dem Neuzeichnen wieder gesetzt. Zurück kommt, wo sie davor stand.
   */
  shiftCaret(id: string, delta: TextDelta, stay = false): Caret | undefined {
    const start = this.composeStart;
    if (start && this.composing === id) {
      // Das Feld zeigt noch den alten Text samt Entwurf der Eingabemethode: nur die gemerkte Stelle rückt mit.
      const from = shiftOffset(start.from, delta, stay && start.from === start.to);
      this.composeStart = { id, from, to: start.from === start.to ? from : Math.max(from, shiftOffset(start.to, delta, true)) };
      return undefined;
    }
    const el = this.editables.get(id);
    const focused = el && el.ownerDocument.activeElement === el;
    const c = focused ? this.readCaret(id) : this.caret?.id === id ? this.caret : undefined;
    if (!c) return undefined;
    const map = (pos: number) => shiftOffset(pos, delta, stay);
    this.caret = { id, from: map(c.from), to: map(c.to) };
    if (focused) this.pending = true;
    return c;
  }

  /** Zuletzt gezeichneter Text je Feld: Ausgangsstand, wenn eine fremde Änderung ankommt. */
  readonly shown = new Map<string, string>();

  /** Der Text des Blocks kam von außen (anderes Fenster, Sync, Agent): die Schreibmarke bleibt an ihrer Stelle im Satz. */
  textArrived(id: string, next: string) {
    // Mit Echtzeit-Text kommt der Text über Yjs, und die Schreibmarke ist schon mitgewandert (`shiftCaret`). Der Record
    // vom Server hinkt hinterher: An ihm verschoben, landete das Getippte ein paar Zeichen zu weit links.
    for (const live of this.store.liveText) if (live(id)) return;
    const old = this.shown.get(id);
    if (this.caret?.id !== id || old === undefined || old === next) return;
    // `stay`: schreiben beide am selben Ende, bleiben zwei Wörter – sonst wechselten sich die Buchstaben ab
    const gone = this.gone, delta = textDelta(old, next), before = this.shiftCaret(id, delta, true);
    this.shown.set(id, next);
    this.gone = undefined;
    const from = delta[0]!.retain!, cut = delta[1]!.delete!, added = delta[2]!.insert as string, at = this.caret.from;
    if (!before || before.from !== before.to) return;
    // Kam ein älterer Stand dazwischen, fehlt das eben hier Getippte für einen Augenblick. Kommt es wieder, war es kein
    // anderer: Die Schreibmarke steht danach wieder dahinter, sonst käme der nächste Buchstabe davor.
    const back = gone?.id === id && gone.at === before.from ? gone.text : "";
    if (back && from === before.from && cut === 0 && added.startsWith(back)) this.caret = { id, from: at + back.length, to: at + back.length };
    else {
      const lost = added === "" && from < before.from && before.from <= from + cut ? old.slice(from, before.from) : "";
      if (lost || back) this.gone = { id, at, text: lost + back };
    }
  }
  /** Text unmittelbar vor der Schreibmarke, der ohne eigenes Zutun verschwand. */
  private gone: { id: string; at: number; text: string } | undefined;

  /** Cursor aus der DOM-Auswahl lesen (vor jedem Befehl). */
  readCaret(id: string): Caret | undefined {
    const el = this.editables.get(id);
    if (!el) return undefined;
    const s = selectionIn(el);
    if (!s) return this.caret?.id === id ? this.caret : { id, from: 0, to: 0 };
    this.caret = { id, from: s.from, to: s.to };
    return this.caret;
  }

  /** Fokus nach einem Befehl übernehmen (Schreibmarke, Textauswahl oder ausgewählter Block). */
  apply(f: EditorFocus | undefined) {
    if (!f) return;
    if ("selected" in f) this.select([f.blockId]);
    else if ("range" in f) this.setCaret({ id: f.blockId, from: f.range.from, to: f.range.to });
    else this.setCaret({ id: f.blockId, from: f.offset, to: f.offset });
  }

  /** Sichtbare Blöcke der Seite in Lesereihenfolge, ohne die Spalten-Hüllen (die sind keine eigenen Zeilen). */
  order(): string[] {
    return cmd.visibleOrder(this.store, this.pageID).filter((id) => {
      const t = this.store.blocks.get(id)?.type;
      return t !== "columnList" && t !== "column";
    });
  }

  /** Nächster/vorheriger sichtbarer Block mit Textfeld (Pfeiltasten, auch über Spalten hinweg). */
  neighbourText(id: string, dir: -1 | 1): string | undefined {
    const order = this.order();
    // BSD-407 Teil 5: Blöcke in einem eigenen Bereich (Notizen/Zusammenfassung eines Meetings) stehen nicht in der
    // Seitenreihenfolge – dort bleiben die Pfeile im Bereich (nextVisible/previousVisible halten an der Grenze).
    if (!order.includes(id)) {
      let cur: string | undefined = id;
      for (let n = 0; n < 10_000; n++) {
        cur = dir > 0 ? cmd.nextVisible(this.store, cur) : cmd.previousVisible(this.store, cur);
        if (!cur || cmd.isTextBlock(this.store.blocks.get(cur))) return cur;
      }
      return undefined;
    }
    for (let i = order.indexOf(id) + dir; i >= 0 && i < order.length; i += dir) {
      if (cmd.isTextBlock(this.store.blocks.get(order[i]!))) return order[i];
    }
    return undefined;
  }

  select(ids: readonly string[], anchor?: string) {
    this.selected = cmd.topLevel(this.store, ids);
    this.anchor = anchor ?? this.selected[0];
    if (this.selected.length) {
      this.caret = undefined;
      this.pending = false;
      const active = this.root?.ownerDocument.activeElement as HTMLElement | null;
      if (active && active.isContentEditable) active.blur();
      this.root?.ownerDocument.getSelection()?.removeAllRanges();
      this.root?.focus({ preventScroll: true });
    }
    this.changed();
  }
  clearSelection() {
    if (!this.selected.length) return;
    this.selected = [];
    this.changed();
  }
  private selectedIn: { list: readonly string[]; set: ReadonlySet<string> } | undefined;
  isSelected(id: string) {
    // Jede Blockzeile fragt bei jeder Änderung der Auswahl: nicht je Zeile die ganze Liste durchsuchen (⌘A)
    if (this.selectedIn?.list !== this.selected) this.selectedIn = { list: this.selected, set: new Set(this.selected) };
    return this.selectedIn.set.has(id);
  }

  /** Blockauswahl von `anchor` bis `head` (sichtbare Reihenfolge). */
  selectRange(anchor: string, head: string) {
    const order = this.order();
    const a = order.indexOf(anchor), b = order.indexOf(head);
    if (a < 0 || b < 0) return;
    this.select(order.slice(Math.min(a, b), Math.max(a, b) + 1), anchor);
  }
}

/**
 * Fokus in ein Feld, das eben erst gezeichnet wurde. Vorher das Layout nachziehen: Ist der Stil noch offen, rechnet
 * WebKit ihn für die Frage „bearbeitbar?“ einmal nur für dieses Feld und danach noch einmal für alles – und bleibt danach
 * bei jeder weiteren neuen Zeile langsam (2 000 Blöcke, Enter: 250 statt 110 ms, gemessen 26.12.2026).
 */
function focusFresh(el: HTMLElement) {
  void el.offsetHeight;
  el.focus({ preventScroll: true });
}

function scrollIntoViewIfNeeded(el: HTMLElement) {
  const sel = el.ownerDocument.getSelection();
  const rect = sel && sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : el.getBoundingClientRect();
  const box = rect.height === 0 && rect.width === 0 ? el.getBoundingClientRect() : rect;
  const scroller = scrollParent(el);
  if (!scroller) return;
  const s = scroller.getBoundingClientRect();
  const margin = 48;
  if (box.bottom > s.bottom - margin) scroller.scrollTop += box.bottom - (s.bottom - margin);
  else if (box.top < s.top + margin) scroller.scrollTop -= s.top + margin - box.top;
}

export function scrollParent(el: HTMLElement): HTMLElement | null {
  let p = el.parentElement;
  while (p) {
    const o = getComputedStyle(p).overflowY;
    if ((o === "auto" || o === "scroll") && p.scrollHeight > p.clientHeight) return p;
    p = p.parentElement;
  }
  return null;
}
