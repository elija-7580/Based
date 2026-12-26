// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Seite als ein fortlaufender Text (25.12.2026, Editor der iPhone-App): Dort steht die ganze Seite in EINEM Textfeld
// von iOS, damit Auswahl über Absätze, Diktat, Autokorrektur und Lupe so gehen wie überall. Das Feld kennt keine Blöcke, es
// meldet „von–bis ersetzt durch“. Hier wird daraus der Befehl, den auch die Tastatur im Browser auslöst.
//
// Abbildung: je sichtbarem Block eine Zeile und dahinter „\n“. Ein Zeilenumbruch im Block ist U+2028 (gleiche Länge), ein
// Block ohne Text (Bild, Trenner, Unterseite) ist das eine Zeichen U+FFFC. Nur lesbare Records, kein neues Datenformat.
// Spalten haben keine eigene Zeile: Ihr Inhalt steht untereinander, von links nach rechts. Über den Rand einer Spalte
// hinweg wird gelöscht, aber nie zusammengeführt; am Rechner stünde der Text sonst in einer anderen Spalte.
import type { Block } from "../../model/records.js";
import type { WorkspaceStore } from "../../store/store.js";
import {
  applyInlineMarkdown, applyMarkdownShortcut, deleteBackward, deleteBlocks, deleteForward, insertBlock, moveBlocks, replaceText, splitBlock, type Focus,
} from "./blocks.js";
import { insertContent } from "./paste.js";
import { runsLength, runsOf, splitRuns, type Marks } from "./text.js";
import { codeView } from "../syntax.js";
import { canNestUnder, isBoundary, isTextBlock as hasText, isToggle, liveChildren, parentBlockID, siblings, topLevel, visibleChildren } from "./tree.js";

export const FLAT_OBJECT = "\uFFFC", FLAT_BREAK = "\u2028";

export interface FlatLine { id: string; block: Block; depth: number; /** Erstes Zeichen in der Seite. */ start: number; /** Ohne das „\n“ dahinter. */ length: number }
export interface FlatEdit { from: number; to: number; insert: string; /** Entfernt „⌦“ statt „⌫“ den Umbruch. */ forward?: boolean; /** Zeichenformat des Getippten, wenn es ein anderes ist als das davor (Fett an, ohne Auswahl). */ marks?: Marks }

/** Steht der Block als Text da? HTML und Diagramme zeigen ihr Ergebnis, ihr Code ist dann eine Zeile ohne Text. */
export const isFlatText = (b: Block | undefined): boolean => hasText(b) && !(b?.type === "code" && (codeView(b.props) ?? "code") !== "code");
const isTextBlock = isFlatText;

/** `open`: Wer nur liest, klappt für sich auf und zu, ohne die Seite zu ändern. Ohne Antwort gilt, was in der Seite steht. */
export function flatPage(store: WorkspaceStore, pageID: string, open?: (b: Block) => boolean | undefined): FlatLine[] {
  const out: FlatLine[] = [];
  // Jeder Block steht höchstens einmal da, auch wenn sein Original und eine Kopie davon auf derselben Seite liegen.
  const seen = new Set<string>();
  let start = 0;
  const walk = (ids: readonly string[], depth: number) => {
    for (const id of ids) {
      const block = store.blocks.get(id);
      if (!block || seen.has(id)) continue;
      seen.add(id);
      if (block.type === "columnList" || block.type === "column") { walk(liveChildren(store, id), depth); continue; }
      const length = isTextBlock(block) ? runsLength(runsOf(block.text)) : 1;
      out.push({ id, block, depth, start, length });
      start += length + 1;
      walk(shownChildren(store, block, open), depth + 1);
    }
  };
  walk(liveChildren(store, pageID), 0);
  return out;
}

/** Die Vorlage eines Knopfs steht erst da, wenn er sie einfügt; eine Kopie zeigt den Inhalt ihres Originals. */
function shownChildren(store: WorkspaceStore, b: Block, open?: (b: Block) => boolean | undefined): string[] {
  if (b.type === "button") return [];
  const own = open && isToggle(b) ? open(b) : undefined;
  if (own !== undefined) return own ? liveChildren(store, b.id) : [];
  const source = b.type === "syncedBlock" && typeof b.props?.syncSource === "string" ? store.blocks.get(b.props.syncSource) : undefined;
  return visibleChildren(store, source ?? b);
}

export function flatText(lines: readonly FlatLine[]): string {
  return lines.map((l) => (isTextBlock(l.block) ? runsOf(l.block.text).map((r) => r.t).join("").replaceAll("\n", FLAT_BREAK) : FLAT_OBJECT) + "\n").join("");
}

/** Zeile an einer Stelle; hinter dem letzten Umbruch gibt es keine. */
function lineAt(lines: readonly FlatLine[], pos: number): FlatLine | undefined {
  let lo = 0, hi = lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lines[mid]!.start <= pos) lo = mid; else hi = mid - 1;
  }
  const l = lines[lo];
  return l && pos >= l.start && pos <= l.start + l.length ? l : undefined;
}

/** Die Seite oder Spalte, in der ein Block liegt. */
function room(store: WorkspaceStore, l: FlatLine): string {
  let id = parentBlockID(l.block);
  for (let b = id ? store.blocks.get(id) : undefined; b && !isBoundary(b); b = id ? store.blocks.get(id) : undefined) id = parentBlockID(b);
  return id ?? "";
}

/** Oberste Blöcke einer Auswahl. Ist alles gewählt, was in einem Satz Spalten steht, sind die Spalten selbst gemeint. */
export function flatRoots(store: WorkspaceStore, lines: readonly FlatLine[], ids: readonly string[]): string[] {
  const chosen = new Set(ids), all = new Map<string, string[]>();
  if (ids.length > 1) for (const l of lines) {
    for (let id = parentBlockID(l.block), n = 0; id && n < 1000; id = parentBlockID(store.blocks.get(id)!), n++) {
      if (!store.blocks.has(id)) break;
      if (store.blocks.get(id)!.type !== "columnList") continue;
      const inside = all.get(id);
      if (inside) inside.push(l.id); else all.set(id, [l.id]);
    }
  }
  return topLevel(store, [...ids, ...[...all].filter(([, inside]) => inside.length > 1 && inside.every((id) => chosen.has(id))).map(([id]) => id)]);
}

/** Fokus eines Befehls als Stelle in der Seite. */
export function flatRange(lines: readonly FlatLine[], f: Focus | undefined): { from: number; to: number } | undefined {
  const l = f && lines.find((x) => x.id === f.blockId);
  if (!f || !l) return undefined;
  if ("range" in f) return { from: l.start + f.range.from, to: l.start + f.range.to };
  if ("selected" in f) return { from: l.start, to: l.start + l.length };
  const at = l.start + Math.min(f.offset, l.length);
  return { from: at, to: at };
}

/** Bereiche je Textblock, die eine Auswahl der Seite trifft (Fett, Link, Farbe …). */
export function flatRanges(lines: readonly FlatLine[], from: number, to: number): { blockId: string; from: number; to: number }[] {
  return lines.flatMap((l) => (isTextBlock(l.block) && l.start <= to && l.start + l.length >= from
    ? [{ blockId: l.id, from: Math.max(0, from - l.start), to: Math.min(l.length, to - l.start) }] : []));
}

/** Eine Änderung aus dem Textfeld ausführen. `undefined`: Hier geschieht nichts, die Seite bleibt, wie sie ist. */
export function editFlat(store: WorkspaceStore, pageID: string, edit: FlatEdit): Focus | undefined {
  const lines = flatPage(store, pageID);
  const end = lines.length ? lines.at(-1)!.start + lines.at(-1)!.length + 1 : 0;
  const from = Math.max(0, Math.min(edit.from, edit.to, end)), to = Math.min(end, Math.max(edit.from, edit.to));
  const insert = edit.insert.replaceAll(FLAT_BREAK, "\n").replace(/\r\n?/g, "\n");
  const breaks = edit.insert.replace(/\r\n?/g, "\n");
  const a = lineAt(lines, from), b = lineAt(lines, to);
  if (from === to && !insert) return undefined;

  // Unter dem letzten Block: dort weiterschreiben.
  if (!a) return write(store, insertBlock(store, { inside: pageID }, "text"), breaks);

  // ⌫ am Anfang einer Zeile, ⌦ am Ende: genau der Umbruch dazwischen.
  if (!insert && to === from + 1 && from === a.start + a.length) {
    if (!b) return undefined;
    const apart = room(store, a) !== room(store, b);
    // Neben einem Ergebnis: Sein Code wird nie mit dem Absatz daneben verbunden. Ein leerer Absatz geht weg.
    const shown = [a, b].find((l) => hasText(l.block) && !isTextBlock(l.block));
    if (shown) {
      const other = shown === a ? b : a;
      const empty = isTextBlock(other.block) && other.length === 0 && liveChildren(store, other.id).length === 0;
      return empty ? drop(store, [other.id], { blockId: shown.id, selected: true }) : { blockId: shown.id, selected: true };
    }
    if (edit.forward && isTextBlock(a.block)) return deleteForward(store, { blockId: a.id, from: a.length, to: a.length }) ?? { blockId: a.id, offset: a.length };
    if (isTextBlock(b.block)) {
      // Ein leerer Absatz am Anfang einer Spalte geht weg, mit ihm die leere Spalte: Zu sehen ist hier nur eine leere Zeile.
      if (apart && b.block.type === "text" && b.length === 0 && liveChildren(store, b.id).length === 0 && siblings(store, b.block)[0] === b.id && store.blocks.get(parentBlockID(b.block) ?? "")?.type === "column") {
        return drop(store, [b.id], isTextBlock(a.block) ? { blockId: a.id, offset: a.length } : { blockId: a.id, selected: true });
      }
      return deleteBackward(store, { blockId: b.id, from: 0, to: 0 }) ?? { blockId: b.id, offset: 0 };
    }
    if (apart) return { blockId: b.id, selected: true };
    // Davor steht ein leerer Absatz, dahinter ein Bild: der Absatz geht. Sonst ist das Bild gewählt.
    return isTextBlock(a.block) && a.length === 0 && liveChildren(store, a.id).length === 0 ? drop(store, [a.id], { blockId: b.id, selected: true }) : { blockId: b.id, selected: true };
  }
  if (a === b && isTextBlock(a.block)) {
    if (breaks === "\n") return splitBlock(store, a.id, from - a.start, to - a.start);
    if (!insert && from !== to) return replaceText(store, { blockId: a.id, from: from - a.start, to: to - a.start }, "");
    return typed(store, a.id, from - a.start, to - a.start, insert, breaks, edit.marks);
  }
  if (from === to) {
    // Vor oder hinter einem Block ohne Text entsteht ein eigener Absatz.
    const place = from === a.start ? { before: a.id } : { after: a.id };
    const made = insertBlock(store, place, "text");
    return breaks === "\n" ? made : write(store, made, breaks);
  }
  return store.atomic("Delete", () => {
    const left = b && room(store, a) !== room(store, b)
      ? cut(store, lines, a, from - a.start, b, to - b.start, !insert) : join(store, lines, a, from - a.start, b, b ? to - b.start : 0);
    if (!insert) return left;
    if (!left) return write(store, insertBlock(store, { inside: pageID, at: "start" }, "text"), breaks);
    if ("selected" in left) return write(store, insertBlock(store, { after: left.blockId }, "text"), breaks);
    const pos = "offset" in left ? left.offset : left.range.from;
    return breaks === "\n" ? splitBlock(store, left.blockId, pos) : typed(store, left.blockId, pos, pos, insert, breaks);
  });
}

const drop = (store: WorkspaceStore, ids: readonly string[], focus: Focus): Focus => { deleteBlocks(store, ids); return focus; };

/** In einen gerade angelegten, leeren Absatz schreiben. */
function write(store: WorkspaceStore, made: Focus | undefined, text: string): Focus | undefined {
  if (!made || text === "\n") return made;
  return typed(store, made.blockId, 0, 0, text.replaceAll(FLAT_BREAK, "\n"), text);
}

function typed(store: WorkspaceStore, id: string, from: number, to: number, insert: string, breaks: string, marks?: Marks): Focus | undefined {
  // Mehrere Absätze auf einmal (Diktat, Textbaustein): Klartext, nichts wird aus Zeichen zur Überschrift.
  if (breaks.includes("\n")) return insertContent(store, { blockId: id, from, to }, { text: insert, plainOnly: true });
  const f = replaceText(store, { blockId: id, from, to }, insert, { ...(insert.length > 1 ? { coalesce: null } : {}), ...(marks ? { marks } : {}) });
  if (!f || !("offset" in f) || from !== to) return f;
  const last = insert.at(-1)!;
  // Dieselben Kürzel wie an der Tastatur: „- “, „## “, „---“, dann **fett** beim schließenden Zeichen.
  const block = " -`".includes(last) ? applyMarkdownShortcut(store, id, f.offset) : undefined;
  return block ?? ("*`~_".includes(last) ? applyInlineMarkdown(store, id, f.offset) : undefined) ?? f;
}

/**
 * Löschen über Blockgrenzen: Der Anfang der ersten und das Ende der letzten Zeile werden ein Block, was dazwischen steht,
 * fällt weg. Unterpunkte eines gelöschten Blocks, die nicht mit ausgewählt waren, bleiben und rücken an seine Stelle.
 */
function join(store: WorkspaceStore, lines: readonly FlatLine[], a: FlatLine, offA: number, b: FlatLine | undefined, offB: number): Focus | undefined {
  const ia = lines.indexOf(a), ib = b ? lines.indexOf(b) : lines.length;
  // Ganze Zeilen samt Umbruch: Die Zeile dahinter bleibt, was sie ist (eine Überschrift würde sonst zum Absatz davor).
  const whole = !!b && offA === 0 && offB === 0;
  const keepsA = !whole && (isTextBlock(a.block) || offA === 1);
  // Bild am Ende: nur wer es ganz ausgewählt hat, löscht es.
  const keepsB = whole || !!b && (isTextBlock(b.block) ? !isTextBlock(a.block) : offB === 0);
  const doomed = new Set(lines.slice(keepsA ? ia + 1 : ia, keepsB ? ib : ib + 1).map((l) => l.id));
  const tail = b && !keepsB && isTextBlock(b.block) ? splitRuns(runsOf(b.block.text), offB)[1] : [];
  if (keepsA && isTextBlock(a.block)) replaceText(store, { blockId: a.id, from: offA, to: a.length }, tail, { coalesce: null });
  if (keepsB && b && isTextBlock(b.block) && offB > 0) replaceText(store, { blockId: b.id, from: 0, to: offB }, "", { coalesce: null });
  const orphans = [
    ...(b && !keepsB ? liveChildren(store, b.id) : []),
    ...lines.slice(keepsB ? ib : ib + 1).filter((l) => doomed.has(parentBlockID(l.block) ?? "")).map((l) => l.id),
  ];
  const kept = topLevel(store, orphans);
  if (kept.length) {
    if (!keepsA) moveBlocks(store, kept, topLevel(store, [...doomed])[0]!, "before");
    else moveBlocks(store, kept, a.id, canNestUnder(store.blocks.get(a.id)) ? "inside" : "after");
  }
  const gone = doomed.size ? deleteBlocks(store, [...doomed]) : undefined;
  if (keepsA && isTextBlock(a.block)) return { blockId: a.id, offset: offA };
  if (keepsB && b && isTextBlock(b.block)) return { blockId: b.id, offset: 0 };
  return keepsA ? { blockId: a.id, selected: true } : gone;
}

/** Löschen von einer Spalte in die nächste: Beide Ränder bleiben eigene Zeilen in ihrer Spalte, dazwischen fällt alles weg. */
function cut(store: WorkspaceStore, lines: readonly FlatLine[], a: FlatLine, offA: number, b: FlatLine, offB: number, whole: boolean): Focus | undefined {
  const keepsA = !(whole && offA === 0 && offB === 0) && (isTextBlock(a.block) || offA === 1), keepsB = offB === 0 || offB < b.length;
  const doomed = new Set(lines.slice(lines.indexOf(a) + (keepsA ? 1 : 0), lines.indexOf(b) + (keepsB ? 0 : 1)).map((l) => l.id));
  if (keepsA && isTextBlock(a.block) && offA < a.length) replaceText(store, { blockId: a.id, from: offA, to: a.length }, "", { coalesce: null });
  if (keepsB && isTextBlock(b.block) && offB > 0) replaceText(store, { blockId: b.id, from: 0, to: offB }, "", { coalesce: null });
  // Unterpunkte, die nicht gewählt waren, bleiben in ihrer Spalte: vor dem obersten Block, der über ihnen wegfällt.
  for (const l of lines.slice(lines.indexOf(b)).filter((x) => !doomed.has(x.id) && doomed.has(parentBlockID(x.block) ?? ""))) {
    let top = parentBlockID(l.block)!;
    for (let up = store.blocks.get(top); up; up = store.blocks.get(parentBlockID(up) ?? "")) if (doomed.has(up.id)) top = up.id;
    moveBlocks(store, [l.id], top, "before");
  }
  const gone = doomed.size ? deleteBlocks(store, [...doomed]) : undefined;
  if (keepsA && isTextBlock(a.block)) return { blockId: a.id, offset: offA };
  if (keepsB && isTextBlock(b.block)) return { blockId: b.id, offset: 0 };
  return keepsA ? { blockId: a.id, selected: true } : gone;
}
