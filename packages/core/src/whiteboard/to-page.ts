// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268 (Whiteboard 6), „Turn into page“: Aus einer Auswahl auf dem Board wird eine Unterseite des Boards. Text bleibt
// Text: Zettel und Textfelder werden in Leserichtung zu Blöcken. Alles andere (Tinte, Formen, Bilder, Verbindungen samt
// dem, was sie verbinden) liegt danach als Board mitten in der Seite. Handschrift wird nicht gelesen.
import { putMarkdownBlocks } from "../editor/agent.js";
import { MarkdownImporter } from "../interop/markdown.js";
import { isTrashed } from "../query/engine.js";
import { insertPage, isPageLike, restorePages, sortKeys, subtree, trashPages } from "../store/pages.js";
import type { Block } from "../model/records.js";
import type { Tx, WorkspaceStore } from "../store/store.js";
import { duplicateObjects, isConnector, readingOrder } from "./geometry.js";
import type { WBConnector, WBObject, WBShape } from "./model.js";
import { BOARD_OBJECT_TYPE, boardObjectToBlock, boardPageCardID, insertBoardPage } from "./records.js";

const TITLE_MAX = 80;
const cutTitle = (line: string): string => (line.length <= TITLE_MAX ? line : line.slice(0, TITLE_MAX - 1).trimEnd() + "…");

/** Zeichen von Markdown am Zeilenanfang und Hervorhebungen gehören nicht in einen Titel. */
function plainLine(line: string): string {
  return line.replace(/^\s*(?:#{1,6}|>|[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/, "").replace(/\*\*|~~|`/g, "").trim();
}

/** Gehört die Zeile zu etwas, das als Titel seinen Sinn verlöre (Liste, Häkchen, Zitat, Code, Tabelle, Formel, Bild)? */
const isPartOfBlock = (line: string): boolean => /^\s*(?:```|~~~|\||\$\$|!\[|<|>|(?:[-*+•]|\d{1,9}[.)])\s)/.test(line);
const opensBlock = (line: string): boolean => /^\s*(?:```|~~~|\||\$\$|!\[|<)/.test(line);

/** Die Auswahl samt den Verbindungen, die ganz darin liegen: Lasso und Frame wählen Verbindungen nicht mit aus. */
export function withInnerConnectors(objs: readonly WBObject[], ids: ReadonlySet<string>): ReadonlySet<string> {
  const inner = objs.filter((o) => isConnector(o) && ids.has(o.from.id) && ids.has(o.to.id)).map((o) => o.id);
  return new Set([...ids, ...inner]);
}
/** Verbindungen von der Auswahl zu etwas außerhalb, das es auf dem Board noch gibt. */
export function outerConnectors(objs: readonly WBObject[], ids: ReadonlySet<string>): WBConnector[] {
  const here = new Set(objs.map((o) => o.id));
  return objs.filter((o): o is WBConnector => isConnector(o) && ids.has(o.from.id) !== ids.has(o.to.id) && here.has(o.from.id) && here.has(o.to.id));
}

/** Der Text einer Auswahl in Leserichtung; leer, wenn nur Tinte und leere Formen gewählt sind. */
export function boardSelectionText(objs: readonly WBObject[], ids: ReadonlySet<string>): string {
  const byID = new Map(objs.map((o) => [o.id, o]));
  return readingOrder(objs).filter((id) => ids.has(id)).map((id) => {
    const o = byID.get(id)!;
    return (isConnector(o) ? o.label : o.text)?.trim() ?? "";
  }).filter((t) => t !== "").join("\n\n");
}

export interface BoardSelectionPage { pageID: string; title: string }

/** Die Unterseite in einer laufenden Transaktion anlegen. Das Board selbst bleibt dabei, wie es ist. */
export function insertPageFromBoard(store: WorkspaceStore, tx: Tx, boardID: string, objs: readonly WBObject[], chosen: ReadonlySet<string>, newID: () => string): BoardSelectionPage {
  const ids = withInnerConnectors(objs, chosen);
  const byID = new Map(objs.map((o) => [o.id, o]));
  const tied = new Set(objs.flatMap((o) => (ids.has(o.id) && isConnector(o) ? [o.from.id, o.to.id] : [])));
  const isText = (o: WBObject): o is WBShape => (o.kind === "note" || o.kind === "text") && !tied.has(o.id);
  const picked = readingOrder(objs).filter((id) => ids.has(id)).map((id) => byID.get(id)!);
  const texts = picked.flatMap((o) => (isText(o) && o.text?.trim() ? [o.text.trim()] : []));
  // Die erste Zeile ist der Titel, der Rest der Inhalt. Passt sie nicht ganz hinein oder gehört sie zu einer Liste oder
  // einem Codeblock, steht sie auch im Inhalt.
  const [first = "", ...rest] = texts[0]?.split("\n") ?? [];
  const head = opensBlock(first) ? "" : plainLine(first);
  const fits = head.length <= TITLE_MAX && !isPartOfBlock(first);
  const spare = boardSelectionText(objs, ids).split("\n\n").map((t) => t.split("\n", 1)[0]!).find((line) => !opensBlock(line) && plainLine(line) !== "");
  const other = spare === undefined ? "" : plainLine(spare);
  const title = head === "" ? (other !== "" ? cutTitle(other) : texts.length ? "Notes" : "Drawing") : cutTitle(head);
  const body = [...(texts.length ? [fits && head !== "" ? rest.join("\n") : texts[0]!] : []), ...texts.slice(1)].filter((t) => t.trim() !== "").join("\n\n");
  const pageID = insertPage(store, tx, { parent: boardID, title });
  const blocks = body ? new MarkdownImporter({ lenient: true }).parse(body) : [];
  if (blocks.length) putMarkdownBlocks(store, tx, blocks, "b:" + pageID, sortKeys(store, "b:" + pageID, { kind: "end" }, blocks.length));
  const drawing = duplicateObjects(objs, new Set(picked.filter((o) => !isText(o)).map((o) => o.id)), newID, { x: 0, y: 0 });
  if (drawing.length) {
    const inner = insertBoardPage(store, tx, { parent: pageID, title: "Drawing" });
    const all = new Map(drawing.map((o) => [o.id, o]));
    for (const o of drawing) tx.put({ kind: "block", data: boardObjectToBlock(o, inner, store.now(), undefined, all) });
  }
  return { pageID, title };
}

/**
 * Der Block als JSON ohne das, was das Board selbst über die Karte `card` schreibt: ihre Kennung und an einer Verbindung,
 * die an ihr endet, den Link zwischen den beiden Seiten (`linkSource`, `linkTarget` aus `boardObjectToBlock`).
 * Die Beschriftung bleibt: Dort kann jemand die Seite wirklich erwähnen.
 */
function withoutCard(b: Block, card: string): string {
  const props = b.props as { wb?: { from?: { id?: unknown }; to?: { id?: unknown } }; linkSource?: unknown; linkTarget?: unknown } | undefined;
  const { from, to } = (b.type === BOARD_OBJECT_TYPE ? props?.wb : undefined) ?? {};
  const own = { ...props, ...(from?.id === card ? { linkSource: undefined } : {}), ...(to?.id === card ? { linkTarget: undefined } : {}) };
  return JSON.stringify({ ...b, props: own }).replaceAll(card, "");
}

/**
 * Stand der Seite mit allem darin und allem, was sie anderswo nennt (Kommentar, Erwähnung): Ist er gleich geblieben, hat
 * niemand etwas daran getan. Ihre Karte auf dem Board zählt nicht, auch nicht als Ende einer Verbindung, und nichts, was
 * selbst im Papierkorb liegt (die Seite, in die ihre Karte mit umgezogen war).
 */
function stampOf(store: WorkspaceStore, pageID: string): string {
  const inside = [pageID, ...subtree(store, pageID)], own = new Set(inside), card = boardPageCardID(pageID);
  const pages = inside.filter((id) => isPageLike(store.blocks.get(id)));
  const marks = inside.map((id) => [id, store.blocks.get(id)?.updatedAt]);
  store.scanBlocks(pages, (b) => {
    if (own.has(b.id) || b.id === card) return;
    const json = withoutCard(b, card);
    if (pages.some((id) => json.includes(id)) && !isTrashed(store, b.id)) marks.push([b.id, b.updatedAt]);
  });
  return JSON.stringify(marks.sort());
}

/** Was mit der Seite aus „Turn into page“ geschehen soll: Stand merken, mit ⌘Z wegräumen, mit ⇧⌘Z zurückholen. */
export type BoardPageStep = { do: "stamp" } | { do: "trash"; stamp: string } | { do: "restore"; stamp: string };
/**
 * Den Schritt ausführen, ohne eigenen Undo-Schritt: Der des Boards gilt für beides. Hat seit `stamp` jemand etwas an der
 * Seite getan, bleibt sie („kept“); das gilt auch nach dem Zurückholen, wenn jemand sie inzwischen selbst geholt oder
 * geändert hat. Sonst kommt ihr Stand zurück, oder „gone“, wenn es sie nicht mehr gibt. Braucht den ganzen Store: Die Replik eines Boards sieht nicht, was woanders in die Seite geschrieben wurde.
 */
export function stepBoardPage(store: WorkspaceStore, pageID: string, step: BoardPageStep): string {
  if (!store.blocks.has(pageID)) return "gone";
  if (step.do === "trash") {
    if (isTrashed(store, pageID)) return "gone";
    if (store.isReadOnly || stampOf(store, pageID) !== step.stamp) return "kept";
    store.atomic("Move to Trash", () => trashPages(store, [pageID]), { undoable: false });
  } else if (step.do === "restore") {
    const untouched = isTrashed(store, pageID) && stampOf(store, pageID) === step.stamp;
    store.atomic("Restore", () => restorePages(store, [pageID]), { undoable: false });
    if (!untouched) return "kept";
  }
  return stampOf(store, pageID);
}
