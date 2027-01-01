// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268 (Whiteboard 6), „Turn into page“: Aus einer Auswahl auf dem Board wird eine Unterseite des Boards. Text bleibt
// Text: Zettel und Textfelder werden in Leserichtung zu Blöcken. Alles andere (Tinte, Formen, Bilder, Verbindungen samt
// dem, was sie verbinden) liegt danach als Board mitten in der Seite. Handschrift wird nicht gelesen.
import { putMarkdownBlocks } from "../editor/agent.js";
import { MarkdownImporter } from "../interop/markdown.js";
import { insertPage, sortKeys } from "../store/pages.js";
import type { Tx, WorkspaceStore } from "../store/store.js";
import { duplicateObjects, isConnector, readingOrder } from "./geometry.js";
import type { WBObject, WBShape } from "./model.js";
import { boardObjectToBlock, insertBoardPage } from "./records.js";

const TITLE_MAX = 80;

/** Zeichen von Markdown am Zeilenanfang und Hervorhebungen gehören nicht in einen Titel. */
function plainLine(line: string): string {
  return line.replace(/^\s*(?:#{1,6}|>|[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/, "").replace(/\*\*|~~|`/g, "").trim();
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
export function insertPageFromBoard(store: WorkspaceStore, tx: Tx, boardID: string, objs: readonly WBObject[], ids: ReadonlySet<string>, newID: () => string): BoardSelectionPage {
  const byID = new Map(objs.map((o) => [o.id, o]));
  const tied = new Set(objs.flatMap((o) => (ids.has(o.id) && isConnector(o) && ids.has(o.from.id) && ids.has(o.to.id) ? [o.from.id, o.to.id] : [])));
  const isText = (o: WBObject): o is WBShape => (o.kind === "note" || o.kind === "text") && !tied.has(o.id);
  const picked = readingOrder(objs).filter((id) => ids.has(id)).map((id) => byID.get(id)!);
  const texts = picked.flatMap((o) => (isText(o) && o.text?.trim() ? [o.text.trim()] : []));
  // Die erste Zeile ist der Titel, der Rest der Inhalt. Passt sie nicht ganz hinein, steht sie auch im Inhalt.
  const [first = "", ...rest] = texts[0]?.split("\n") ?? [];
  const head = plainLine(first);
  const fits = head.length <= TITLE_MAX;
  const other = plainLine(boardSelectionText(objs, ids).split("\n", 1)[0]!);
  const title = head === "" ? (other !== "" && other.length <= TITLE_MAX ? other : "Drawing") : fits ? head : head.slice(0, TITLE_MAX - 1).trimEnd() + "…";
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
