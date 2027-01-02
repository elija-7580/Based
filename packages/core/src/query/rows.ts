// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Titel, Zeilen und Felder lesen, ohne zu rechnen. Eigene Datei, weil der Store-Worker sie vor dem ersten Bild braucht und
// die Abfragen mit ihren Formeln (engine.ts) nicht.
import type { Block, Database, PropertySchema, RichText } from "../model/records.js";
import type { WorkspaceStore } from "../store/store.js";
import { isTrashed } from "../store/trashed.js";

export const TITLE_PROPERTY_ID = "title";

/** Ein-Schlüssel-Enum `{"fall":{"_0":wert}}` → [fall, wert]. */
export function enumCase(v: unknown): [string, unknown] | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const keys = Object.keys(v);
  if (keys.length !== 1) return undefined;
  const inner = (v as Record<string, unknown>)[keys[0]!];
  return [keys[0]!, inner && typeof inner === "object" && "_0" in inner ? (inner as { _0: unknown })._0 : undefined];
}

export const richPlain = (t: RichText | undefined) => (t === undefined ? "" : typeof t === "string" ? t : t.map((r) => r.t ?? "").join(""));

// MARK: Store-Helfer (Swift: PageOps, DatabaseOps, RelationIntegrity)

export function titleOf(store: WorkspaceStore, id: string): string {
  const b = store.blocks.get(id);
  if (!b) return "Untitled";
  if ((b.type === "databasePage" || b.type === "databaseInline") && b.props?.databaseID) {
    const db = store.databases.get(b.props.databaseID);
    if (db) {
      const t = richPlain(db.title);
      return t ? t : "Untitled";
    }
  }
  const t = richPlain(b.text).replace(/^[ \t]+|[ \t]+$/g, "");
  return t ? t : "Untitled";
}

/** Text mit aktuellen Seitentiteln für Seiten-Erwähnungen. */
export function plainTextResolvingMentions(store: WorkspaceStore, t: RichText | undefined): string {
  if (t === undefined || typeof t === "string") return t ?? "";
  return t.map((r) => {
    const m = enumCase(r.mention);
    if (m && m[0] === "page" && typeof m[1] === "string" && store.blocks.has(m[1])) return titleOf(store, m[1]);
    return r.t ?? "";
  }).join("");
}

export const liveRelationTargets = (store: WorkspaceStore, ids: string[]) => ids.filter((id) => store.blocks.has(id) && !isTrashed(store, id));

/** Direkte Kinder in Dokumentreihenfolge, ohne Einträge im Papierkorb. */
export function contentBlocks(store: WorkspaceStore, id: string): Block[] {
  return store.children("b:" + id).map((k) => store.blocks.get(k)).filter((b): b is Block => b !== undefined && b.trashedAt === undefined);
}

/** Sichtbare Zeilen einer Datenbank (ohne Papierkorb). */
export function rowsOf(store: WorkspaceStore, databaseID: string): Block[] {
  const out: Block[] = [];
  for (const id of store.children("d:" + databaseID)) {
    const b = store.blocks.get(id);
    if (b && b.trashedAt === undefined) out.push(b);
  }
  return out;
}

export function databaseOfRow(store: WorkspaceStore, id: string): Database | undefined {
  const b = store.blocks.get(id);
  return b?.parent.startsWith("d:") ? store.databases.get(b.parent.slice(2)) : undefined;
}

export const propertyById = (db: Database, id: string) => db.properties.find((p) => p.id === id);
export const propertyByName = (db: Database, name: string) => {
  const l = name.toLocaleLowerCase();
  return db.properties.find((p) => p.name.toLocaleLowerCase() === l);
};
export function titleProperty(db: Database): PropertySchema {
  return db.properties.find((p) => p.type === "title") ?? { id: TITLE_PROPERTY_ID, name: "Name", type: "title" };
}
