// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Schreiben in den Zellen einer einfachen Tabelle. Wie im Textfeld eines Blocks entscheidet das Modell und das DOM folgt:
// `beforeinput` wird zu einer Änderung der Läufe, die Zelle danach neu gezeichnet (`paint`). Ein Schreiber gilt für die ganze
// Tabelle, die Zellen selbst sind nur Fläche (`data-cell="Zeile:Spalte"`).
import { blockCommands as cmd, pageIDOfLink, plainText, type RichText, type WorkspaceStore } from "@based/core";
import type { PageEditorProps } from "../ui/props.js";
import { rebaseRange, shiftOffset, textDelta } from "./controller.js";
import { offsetAt, offsetOf, renderRich, selectionIn, setSelectionIn, type AtomRenderer } from "./dom.js";

type Run = cmd.Run;
/** Stelle in einer Zelle. `row` und `col` ab 0. */
export interface CellCaret { row: number; col: number; from: number; to: number }
/** Eine Zelle über Wartezeiten hinweg: die Zeile über ihren Record, dazu der Text von damals. */
export interface CellSpot extends CellCaret { id: string | undefined; whole: string }

export interface CellHost {
  store: WorkspaceStore;
  tableId: string;
  props: PageEditorProps;
  editable: boolean;
  atoms: AtomRenderer;
  notify: (message: string) => void;
  /** Nach dem Tippen (für das Menü hinter „@“ und „[[“); `data`: das getippte Zeichen. */
  typed: (el: HTMLElement, caret: CellCaret, data: string) => void;
  /** Ein Raster einsetzen, ab dieser Zelle. */
  pasteGrid: (at: CellCaret, grid: RichText[][]) => void;
}

const OBJECT = "\uFFFC";
export const cellAt = (target: EventTarget | null): { el: HTMLElement; row: number; col: number } | undefined => {
  const el = (target instanceof Element ? target : target instanceof Node ? target.parentElement : null)?.closest<HTMLElement>("[data-cell]");
  const at = el?.dataset.cell?.split(":").map(Number);
  return el && at ? { el, row: at[0]!, col: at[1]! } : undefined;
};

/** Text im DOM; Erwähnungen und Formeln stehen als Platzhalter in ihrer Länge, denn sie zeigen anderes als sie speichern. */
function domText(el: Node): string {
  let out = "";
  for (const n of el.childNodes) {
    if (n.nodeType === 3) out += n.nodeValue ?? "";
    else if ((n as HTMLElement).dataset?.atom !== undefined) out += OBJECT.repeat(Number((n as HTMLElement).dataset.len) || 1);
    else out += domText(n);
  }
  return out;
}
const masked = (runs: readonly Run[]) => runs.map((r) => (r.mention !== undefined || r.eq !== undefined ? OBJECT.repeat(r.t.length) : r.t)).join("");
const URL_ONLY = /^https?:\/\/\S+$/;

export class CellWriter {
  /** Wo die Schreibmarke nach dem nächsten Zeichnen steht. */
  private pending: CellCaret | undefined;
  /** Was eine Zelle gerade zeigt; kommt etwas von außen, rückt die Schreibmarke danach mit. */
  private readonly shown = new WeakMap<HTMLElement, string>();
  private composing: { el: HTMLElement; from: number; to: number; whole: string } | undefined;
  /** ⌘B ohne Auswahl gilt für das, was als Nächstes getippt wird. */
  private stored: { el: HTMLElement; at: number; marks: cmd.Marks } | undefined;
  private plainPasteAt = 0;

  constructor(private host: CellHost) {}
  update(host: CellHost) { this.host = host; }

  // MARK: Lesen

  runs(row: number, col: number): Run[] {
    return cmd.runsOf(cmd.tableModel(this.host.store, this.host.tableId)?.rows[row]?.cells[col]);
  }
  caret(el: HTMLElement): CellCaret | undefined {
    const at = cellAt(el), s = selectionIn(el);
    return at && s ? { row: at.row, col: at.col, from: s.from, to: s.to } : undefined;
  }
  spot(c: CellCaret): CellSpot {
    const m = cmd.tableModel(this.host.store, this.host.tableId);
    return { ...c, id: m?.rows[c.row]?.id, whole: plainText(m?.rows[c.row]?.cells[c.col]) };
  }
  /** Dieselbe Stelle jetzt; `undefined`, wenn die Zeile weg ist oder jemand das Stück geändert hat. */
  find(s: CellSpot): CellCaret | undefined {
    const m = cmd.tableModel(this.host.store, this.host.tableId);
    const row = s.id ? m?.rows.findIndex((r) => r.id === s.id) ?? -1 : s.row;
    const now = m && row >= 0 && s.col < m.cols ? rebaseRange(s.whole, plainText(m.rows[row]?.cells[s.col]), s.from, s.to) : undefined;
    return now && { row, col: s.col, ...now };
  }

  // MARK: Schreiben

  /** `[from, to)` ersetzen; die Schreibmarke steht danach dahinter (oder an `caret`). */
  replace(at: CellCaret, insert: string | readonly Run[], opts: { marks?: cmd.Marks | undefined; coalesce?: boolean; preserveSelection?: boolean } = {}): CellCaret {
    const runs = this.runs(at.row, at.col), [, to] = cmd.snapRange(runs, at.from, at.to);
    const next = cmd.replaceRuns(runs, at.from, at.to, insert, opts.marks);
    const pos = cmd.runsLength(next) - (cmd.runsLength(runs) - to);
    // Eine verspätete Antwort: paint verschiebt die inzwischen neue Auswahl mit dem Text.
    if (opts.preserveSelection) {
      cmd.setTableCellRuns(this.host.store, this.host.tableId, at.row, at.col, next);
      return { ...at, from: pos, to: pos };
    }
    return this.set(next, { ...at, from: pos, to: pos }, opts.coalesce ?? false);
  }
  set(runs: readonly Run[], caret: CellCaret, coalesce = false): CellCaret {
    this.pending = caret;
    if (!cmd.setTableCellRuns(this.host.store, this.host.tableId, caret.row, caret.col, runs, { coalesce })) {
      this.pending = undefined;
      const el = this.element(caret);
      if (el && el.ownerDocument.activeElement === el) setSelectionIn(el, caret.from, caret.to);
    }
    return caret;
  }
  /** Fett, Farbe oder Link über der Auswahl; ohne Auswahl gilt ein Umschalten für das nächste Zeichen. */
  mark(el: HTMLElement, at: CellCaret, key: cmd.MarkKey, value?: string | boolean) {
    const runs = this.runs(at.row, at.col);
    if (at.from !== at.to) {
      this.set(key === "color" || key === "link" ? cmd.setMark(runs, at.from, at.to, key, value) : cmd.toggleMark(runs, at.from, at.to, key), at);
      return;
    }
    if (key === "color" || key === "link") return;
    const marks = { ...(this.marksFor(el, at.from) ?? cmd.marksAt(runs, at.from)) };
    if (marks[key]) delete marks[key];
    else marks[key] = true;
    this.stored = { el, at: at.from, marks };
  }
  private marksFor = (el: HTMLElement, at: number) => (this.stored?.el === el && this.stored.at === at ? this.stored.marks : undefined);
  private table?: HTMLElement | undefined;
  element = (c: { row: number; col: number }) => this.table?.querySelector<HTMLElement>(`[data-cell="${c.row}:${c.col}"]`) ?? undefined;

  // MARK: Zeichnen

  /** Eine Zelle aus dem Modell zeichnen. Steht die Schreibmarke darin, bleibt sie an ihrem Wort. */
  paint = (el: HTMLElement, text: RichText | undefined) => {
    if (this.composing?.el === el) return;
    const next = plainText(text), at = cellAt(el)!, mine = this.pending?.row === at.row && this.pending.col === at.col ? this.pending : undefined;
    const here = el.ownerDocument.activeElement === el;
    const sel = here && !mine ? selectionIn(el) : undefined;
    const old = this.shown.get(el) ?? next;
    renderRich(el, text, this.host.atoms);
    this.shown.set(el, next);
    if (mine) this.pending = undefined;
    if (!here) return;
    if (mine) setSelectionIn(el, mine.from, mine.to);
    else if (sel) {
      const by = textDelta(old, next);
      setSelectionIn(el, shiftOffset(sel.from, by), shiftOffset(sel.to, by, true));
    }
  };

  // MARK: Eingaben

  /** An der Tabelle lauschen; zurück kommt das Abmelden. */
  attach(table: HTMLElement): () => void {
    this.table = table;
    const on = { beforeinput: this.onBeforeInput, input: this.onInput, compositionstart: this.onCompositionStart, compositionend: this.onCompositionEnd, paste: this.onPaste, copy: this.onCopy, cut: this.onCopy, dragstart: this.onDragStart, drop: this.onDrop } as Record<string, (e: never) => void>;
    for (const [k, f] of Object.entries(on)) table.addEventListener(k, f as unknown as EventListener);
    table.addEventListener("keydown", this.onPlainKey, true);
    return () => {
      for (const [k, f] of Object.entries(on)) table.removeEventListener(k, f as unknown as EventListener);
      table.removeEventListener("keydown", this.onPlainKey, true);
      this.table = undefined;
    };
  }

  private onBeforeInput = (e: InputEvent) => {
    const cell = cellAt(e.target);
    if (!cell) return;
    if (!this.host.editable) { e.preventDefault(); return; }
    if (["insertCompositionText", "insertFromComposition", "deleteCompositionText"].includes(e.inputType)) return;
    const { el } = cell, c = this.caret(el);
    if (!c) return;
    const r = e.getTargetRanges?.()[0];
    const target = r ? { ...c, from: offsetOf(el, r.startContainer, r.startOffset), to: offsetOf(el, r.endContainer, r.endOffset) } : c;
    e.preventDefault();
    const text = this.runs(c.row, c.col).map((x) => x.t).join("");
    const drop = (at: CellCaret) => { if (at.from !== at.to) this.after(el, this.replace(at, "", { coalesce: true }), ""); };
    switch (e.inputType) {
      case "insertText": this.type(el, c, e.data ?? ""); break;
      case "insertReplacementText": this.replace(target, e.dataTransfer?.getData("text/plain") ?? e.data ?? ""); break;
      case "insertParagraph": case "insertLineBreak": this.replace(c, "\n", { coalesce: true }); break;
      case "deleteContentBackward": drop(c.from !== c.to ? c : { ...c, from: c.from > 0 ? cmd.previousGrapheme(text, c.from) : 0 }); break;
      case "deleteContentForward": drop(c.from !== c.to ? c : { ...c, to: c.to < text.length ? cmd.nextGrapheme(text, c.to) : c.to }); break;
      case "formatBold": this.mark(el, c, "b"); break;
      case "formatItalic": this.mark(el, c, "i"); break;
      case "formatUnderline": this.mark(el, c, "u"); break;
      case "formatStrikeThrough": this.mark(el, c, "s"); break;
      case "historyUndo": this.host.store.undo(); break;
      case "historyRedo": this.host.store.redo(); break;
      default: if (e.inputType.startsWith("delete")) drop(c.from !== c.to ? c : target);
    }
  };

  /** Getipptes einsetzen, mit Inline-Markdown beim schließenden Zeichen. */
  private type(el: HTMLElement, c: CellCaret, data: string) {
    const marks = c.from === c.to ? this.marksFor(el, c.from) : undefined;
    let now = this.replace(c, data, { marks, coalesce: true });
    this.stored = marks ? { el, at: now.from, marks } : undefined;
    if (/^[*`~_]$/.test(data)) {
      const hit = cmd.inlineMarkdown(this.runs(c.row, c.col), now.from);
      if (hit) {
        now = this.set(hit.runs, { ...now, from: hit.offset, to: hit.offset });
        this.stored = { el, at: hit.offset, marks: {} };
      }
    }
    this.after(el, now, data);
  }
  private after(el: HTMLElement, c: CellCaret, data: string) { this.host.typed(el, c, data); }

  /** Was der Browser trotzdem selbst ins DOM geschrieben hat (Diktat, Hilfstechnik), kommt als Unterschied ins Modell. */
  private onInput = (e: Event) => {
    const cell = cellAt(e.target);
    if (!cell || this.composing || (e as InputEvent).isComposing) return;
    this.fromDOM(cell.el, cell.row, cell.col);
  };
  private fromDOM(el: HTMLElement, row: number, col: number) {
    const runs = this.runs(row, col), old = masked(runs), next = domText(el);
    if (old === next) return;
    let a = 0, z = 0;
    while (a < old.length && a < next.length && old[a] === next[a]) a++;
    while (z < old.length - a && z < next.length - a && old[old.length - 1 - z] === next[next.length - 1 - z]) z++;
    this.replace({ row, col, from: a, to: old.length - z }, next.slice(a, next.length - z).replaceAll(OBJECT, ""), { coalesce: true });
  }

  private onCompositionStart = (e: CompositionEvent) => {
    const cell = cellAt(e.target), c = cell && this.caret(cell.el);
    if (cell && c) this.composing = { el: cell.el, from: c.from, to: c.to, whole: this.runs(cell.row, cell.col).map((r) => r.t).join("") };
  };
  private onCompositionEnd = (e: CompositionEvent) => {
    const start = this.composing, cell = cellAt(e.target);
    this.composing = undefined;
    if (!start || !cell || start.el !== cell.el) return;
    const now = rebaseRange(start.whole, this.runs(cell.row, cell.col).map((r) => r.t).join(""), start.from, start.to);
    if (e.data && now) this.type(cell.el, { row: cell.row, col: cell.col, ...now }, e.data);
    // Das DOM trägt noch, was die Eingabemethode hineingeschrieben hat: auf jeden Fall aus dem Modell zeichnen
    const caret = this.pending ?? (now && !e.data ? { row: cell.row, col: cell.col, ...now } : undefined);
    this.pending = caret;
    this.paint(cell.el, cmd.toRichText(this.runs(cell.row, cell.col)));
    this.pending = e.data ? caret : undefined;
  };

  // MARK: Zwischenablage

  private onPlainKey = (e: KeyboardEvent) => {
    if (e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "v") this.plainPasteAt = Date.now();
  };
  /** ⇧⌘V kurz davor gedrückt? Dann gilt nur der Text. */
  content(data: DataTransfer): cmd.PasteContent & { cells?: string } {
    const plainOnly = Date.now() - this.plainPasteAt < 1000, text = data.getData("text/plain") || undefined;
    this.plainPasteAt = 0;
    return plainOnly ? { text, plainOnly: true } : { text, html: data.getData("text/html") || undefined, cells: data.getData(cmd.TABLE_CLIPBOARD_MIME) || undefined } as cmd.PasteContent & { cells?: string };
  }
  options = (): cmd.PasteOptions => ({ pageExists: (x) => this.host.store.blocks.has(x) || this.host.props.pages?.get(x) !== undefined });

  private onPaste = (e: ClipboardEvent) => {
    const cell = cellAt(e.target), data = e.clipboardData, c = cell && this.caret(cell.el);
    if (!cell || !data || !c || !this.host.editable) return;
    e.preventDefault();
    const content = this.content(data), grid = cmd.parseTableCells(content, this.options());
    if (grid && (grid.length > 1 || grid[0]!.length > 1)) { this.host.pasteGrid(c, grid); return; }
    if (!content.text && !content.html && data.files.length) { this.host.notify("Images and files can’t go into a table cell. Paste them above or below the table."); return; }
    const url = (content.text ?? "").trim();
    if (!content.plainOnly && !grid && URL_ONLY.test(url)) {
      if (c.from !== c.to) { this.mark(cell.el, c, "link", url); return; }
      const page = pageIDOfLink(url);
      if (!page) { this.replace(c, [{ t: url, m: { link: url } }]); return; }
    }
    const page = content.plainOnly || c.from !== c.to ? undefined : pageIDOfLink(url);
    const title = page ? this.host.props.pages?.get(page)?.title ?? (this.host.store.blocks.has(page) ? plainText(this.host.store.blocks.get(page)!.text) : undefined) : undefined;
    const runs: Run[] = page && title !== undefined ? [{ t: title || "Untitled", m: {}, mention: { page: { _0: page } } }]
      : grid ? cmd.runsOf(grid[0]![0]) : cmd.parseCellText(content, this.options());
    if (runs.length) this.after(cell.el, this.replace(c, runs), "");
  };

  private onCopy = (e: ClipboardEvent) => {
    const cell = cellAt(e.target), c = cell && this.caret(cell.el);
    if (!c || c.from === c.to || !e.clipboardData) return;
    e.preventDefault();
    const piece = cmd.toRichText(cmd.splitRuns(cmd.splitRuns(this.runs(c.row, c.col), c.to)[0], c.from)[1]);
    e.clipboardData.setData("text/plain", plainText(piece));
    e.clipboardData.setData("text/html", cmd.inlineHTML(piece));
    e.clipboardData.setData(cmd.TABLE_CLIPBOARD_MIME, JSON.stringify([[piece]]));
    if (e.type === "cut" && this.host.editable) this.replace(c, "");
  };

  /** Markierten Text ziehen: verschieben, mit ⌥ (Strg) kopieren. Aus anderen Feldern kommt nur eine Kopie. */
  private dragged: CellSpot | undefined;
  private onDragStart = (e: DragEvent) => {
    const cell = cellAt(e.target), c = cell && this.caret(cell.el);
    this.dragged = c && c.from !== c.to ? this.spot(c) : undefined;
  };
  private onDrop = (e: DragEvent) => {
    const cell = cellAt(e.target), text = e.dataTransfer?.files.length ? "" : e.dataTransfer?.getData("text/plain");
    const from = this.dragged && this.find(this.dragged);
    this.dragged = undefined;
    if (!cell || !text || !this.host.editable) return;
    e.preventDefault();
    e.stopPropagation();
    const { el, row, col } = cell, at = offsetAt(el, e.clientX, e.clientY) ?? cmd.runsLength(this.runs(row, col));
    const same = from?.row === row && from.col === col, move = from && !e.altKey && !e.ctrlKey;
    if (same && move && at >= from.from && at <= from.to) return;
    const piece = from ? cmd.splitRuns(cmd.splitRuns(this.runs(from.row, from.col), from.to)[0], from.from)[1] : [{ t: text.replace(/\r\n?/g, "\n"), m: {} }];
    el.focus({ preventScroll: true });
    this.host.store.atomic(move ? "Move text" : "Edit table", () => {
      if (move) this.replace(from, "");
      const to = move && same && at > from.to ? at - (from.to - from.from) : at;
      this.replace({ row, col, from: to, to }, piece);
    });
  };
}
