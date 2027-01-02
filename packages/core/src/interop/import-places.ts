// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wohin eine Zeile des Importberichts zeigt (#898). Der Import merkt sich nur die Kennung; ob es das Ziel gibt, entscheidet der
// Store beim Anzeigen. So verrät der Bericht nichts über Seiten, die dieser Workspace nicht hat.
import type { Block, RichText } from "../model/records.js";
import type { WorkspaceStore } from "../store/store.js";
import { isTrashed } from "../query/engine.js";

export interface ImportPlace {
  kind: "page" | "block" | "database" | "view" | "column";
  title: string;
  id?: string;
  /** Datenbank einer Spalte. */
  databaseID?: string;
  /** Warum es kein Ziel gibt, wenn das schon beim Import feststand. */
  missing?: string;
}

export type ImportPlaces = Record<string, ImportPlace[]>;

export interface ImportReportLine { text: string; places: ImportPlace[] }

/** Ein Ziel zum Öffnen (`open`: Seite oder Datenbankblock) oder der Grund, warum es keines gibt. */
export interface ResolvedPlace { kind: ImportPlace["kind"]; title: string; open?: string; missing?: string }

const plain = (t: RichText | undefined): string => (typeof t === "string" ? t : (t ?? []).map((r) => r.t ?? "").join(""));
const isDatabaseBlock = (b: Block) => b.type === "databasePage" || b.type === "databaseInline";

/** Seite oder Datenbank, in der ein Block steht. */
function opener(store: WorkspaceStore, id: string | undefined): string | undefined {
  let b = id === undefined ? undefined : store.blocks.get(id);
  while (b && b.type !== "page" && !isDatabaseBlock(b)) b = b.parent.startsWith("b:") ? store.blocks.get(b.parent.slice(2)) : undefined;
  return b?.id;
}

function resolvePlace(store: WorkspaceStore, p: ImportPlace): ResolvedPlace {
  const { kind } = p;
  if (p.missing !== undefined) return { kind, title: p.title, missing: p.missing };
  const gone = (title = p.title): ResolvedPlace => ({ kind, title, missing: "not in this workspace" });
  const at = (title: string, block: string | undefined): ResolvedPlace => {
    const open = opener(store, block);
    if (open === undefined) return gone(title);
    return isTrashed(store, open) ? { kind, title, missing: "in the trash" } : { kind, title, open };
  };
  if (p.id === undefined) return gone();
  if (kind === "view") {
    const v = store.views.get(p.id);
    return v ? at(v.name || p.title, v.blockID) : gone();
  }
  if (kind === "column") {
    const db = p.databaseID === undefined ? undefined : store.databases.get(p.databaseID);
    const column = db?.properties.find((x) => x.id === p.id);
    return db && column ? at(`${plain(db.title) || "Untitled"} / ${column.name}`, db.blockID) : gone();
  }
  const db = store.databases.get(p.id);
  if (db) return at(plain(db.title) || p.title, db.blockID);
  const open = opener(store, p.id), b = open === undefined ? undefined : store.blocks.get(open);
  return at(kind === "block" || p.title === "" ? plain(b?.text) || p.title || "Untitled" : p.title, p.id);
}

/** Ziele einer Berichtszeile, jedes einmal. */
export function resolveImportPlaces(store: WorkspaceStore, places: readonly ImportPlace[]): ResolvedPlace[] {
  const out = new Map<string, ResolvedPlace>();
  for (const p of places) {
    const r = resolvePlace(store, p), key = `${r.kind === "block" ? "page" : r.kind} ${r.title} ${r.open ?? r.missing ?? ""}`;
    if (!out.has(key)) out.set(key, { ...r, kind: r.kind === "block" ? "page" : r.kind });
  }
  return [...out.values()];
}
