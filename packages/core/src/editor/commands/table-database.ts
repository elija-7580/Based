// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #677: Aus einer einfachen Tabelle wird eine Datenbank. Der Block bleibt derselbe (Platz, Link und Kommentare bleiben),
// jede Zeile wird eine Seite: die erste Spalte ihr Titel, jede weitere eine Textspalte mit dem Rich Text der Zelle. Was
// Titel und Spaltenname nicht zeigen können, steht daneben: im Inhalt der Zeile bzw. in der Beschreibung der Spalte.
// Nur vorhandene Record-Formen, eine Transaktion.
import { ZERO_STAMP } from "../../hlc.js";
import { makeBlock } from "../../interop/builder.js";
import type { Block, BlockProps, Database, DatabaseView, PropertySchema, PropertyValue, RichText } from "../../model/records.js";
import { TITLE_PROPERTY_ID } from "../../query/engine.js";
import { keyBetween, keysBetween } from "../../sortkeys.js";
import { newID } from "../../store/conversion.js";
import { defaultViewName, pv, uniquePropertyName } from "../../store/database-ops.js";
import type { WorkspaceStore } from "../../store/store.js";
import type { Focus } from "./blocks.js";
import { tableCellColor, tableModel } from "./table.js";
import { blockText, runsOf, type Run } from "./text.js";

/** Gehört zur einfachen Tabelle und sagt an einer Datenbank nichts mehr. */
const TABLE_PROPS: ReadonlySet<string> = new Set(["tableColumns", "tableHeaderRow", "tableHeaderColumn", "tableColumnWidths", "tableColumnColors", "cells", "color"]);

const oneLine = (text: string): string => text.replace(/\s*[\r\n]+\s*/g, " ");
const textOf = (runs: readonly Run[]): string => runs.map((r) => r.t).join("");

/** Wohin ein Lauf führt: Link oder erwähnte Seite. */
function targetOf(run: Run): string | undefined {
  if (run.m.link) return run.m.link;
  const mention = run.mention as { page?: { _0?: string }; link?: { _0?: string } } | undefined;
  return mention?.page?._0 ? `based://page/${mention.page._0}` : mention?.link?._0;
}

/** Ein Seitentitel zeigt reinen Text in einer Zeile. */
const fitsTitle = (runs: readonly Run[]): boolean => runs.every((r) => !r.m.link && r.mention === undefined && r.eq === undefined && !/[\r\n]/.test(r.t));

/** Spalten aus der Kopfzeile. Vergebene Namen gehen vor, erzeugte weichen ihnen aus. */
function columns(header: readonly (readonly Run[])[] | undefined, count: number): PropertySchema[] {
  const given = Array.from({ length: count }, (_, i) => oneLine(textOf(header?.[i] ?? [])).trim());
  const taken: PropertySchema[] = [];
  const named = (i: number, name: string): PropertySchema => {
    const links = (header?.[i] ?? []).flatMap((r) => { const to = targetOf(r); return to ? [`${oneLine(r.t)}: ${to}`] : []; });
    const p: PropertySchema = {
      id: i === 0 ? TITLE_PROPERTY_ID : newID(), name: uniquePropertyName(name, { properties: taken } as unknown as Database), type: i === 0 ? "title" : "text",
      ...(links.length ? { description: links.join("\n") } : {}),
    };
    taken.push(p);
    return p;
  };
  const own = given.map((name, i) => (name ? named(i, name) : undefined));
  return own.map((p, i) => p ?? named(i, i === 0 ? "Name" : `Column ${i + 1}`));
}

/** Einfache Tabelle in eine Datenbank an derselben Stelle verwandeln; ein Undo-Schritt. */
export function turnTableIntoDatabase(store: WorkspaceStore, tableId: string): Focus | undefined {
  const table = store.blocks.get(tableId), m = tableModel(store, tableId);
  if (!table || !m) return undefined;
  const now = store.now();
  const cells = m.rows.map((row) => {
    const own = row.id ? store.blocks.get(row.id)?.props : undefined;
    return row.cells.map((cell, col): Run[] => {
      const color = tableCellColor(table.props, own, col) ?? (table.props?.color === "default" ? undefined : table.props?.color);
      return runsOf(cell).map((r) => (color && r.m.color === undefined ? { ...r, m: { ...r.m, color } } : r));
    });
  });
  const properties = columns(m.header ? cells[0] : undefined, m.cols);
  const body = m.header ? cells.slice(1) : cells;
  const databaseID = newID(), viewID = newID();
  const database: Database = { id: databaseID, blockID: tableId, title: "", properties, createdAt: now, updatedAt: now, stamp: { ...ZERO_STAMP } };
  const widths = table.props?.tableColumnWidths;
  const view: DatabaseView = {
    id: viewID, databaseID, blockID: tableId, name: defaultViewName("table"), type: "table", sortKey: keyBetween(undefined, undefined),
    // Ausdrücklich sichtbar: als Liste (Telefon) zeigt eine Ansicht nur die Spalten, die sie nennt.
    properties: properties.map((p, i) => ({ id: p.id, visible: true, ...(widths?.length === m.cols ? { width: widths[i]! } : {}) })),
    createdAt: now, updatedAt: now, stamp: { ...ZERO_STAMP },
  };
  const sk = keysBetween(body.length, undefined, undefined);
  const newRow = (row: readonly Run[][], i: number): Block[] => {
    const title = row[0] ?? [], fits = fitsTitle(title), plain: RichText = oneLine(textOf(title));
    const values: Record<string, PropertyValue> = {};
    properties.forEach((p, col) => { const text = col > 0 ? blockText(row[col] ?? []) : undefined; if (text !== undefined) values[p.id] = pv("text", text); });
    const page: Block = { ...makeBlock({ id: newID(), type: "page", parent: "d:" + databaseID, sk: sk[i]!, text: fits ? blockText(title) : plain, createdBy: store.userID }, now), ...(Object.keys(values).length ? { values } : {}) };
    if (fits) return [page];
    return [page, makeBlock({ id: newID(), type: "text", parent: "b:" + page.id, sk: keyBetween(undefined, undefined), text: blockText(title), createdBy: store.userID }, now)];
  };
  const blocks = body.flatMap(newRow);
  const old = store.children("b:" + tableId).filter((id) => store.blocks.get(id)?.type === "tableRow");
  store.transact("Turn into database", (tx) => {
    tx.put({ kind: "database", data: database });
    tx.put({ kind: "view", data: view });
    for (const data of blocks) tx.put({ kind: "block", data });
    store.deleteBlocksIn(tx, old);
    tx.update(tableId, (x) => {
      x.type = "databaseInline";
      const kept = Object.fromEntries(Object.entries(x.props ?? {}).filter(([k]) => !TABLE_PROPS.has(k)));
      x.props = { ...kept, databaseID, viewIDs: [viewID] } as BlockProps;
    });
  });
  return { blockId: tableId, selected: true };
}
