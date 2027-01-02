// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Unterzeilen: eine Relation einer Datenbank in beide Richtungen auf sich selbst (wie „Parent task“/„Sub-tasks“ im
// Aufgaben-Tracker). Die Werte stehen in gewöhnlichen Spalten; die Ansicht merkt sich nur, welche Spalte sie
// verschachtelt zeigt (`subItemsPropertyID`, optional). Ohne das Feld bleibt sie flach, auch in älteren Apps.
import type { Database, DatabaseView, PropertySchema } from "../model/records.js";
import { derivedID } from "../interop/importids.js";
import { propertyRecordID } from "../model/property-records.js";
import { TASK_SUBTASKS, uniquePropertyName } from "./database-ops.js";
import type { WorkspaceStore } from "./store.js";

export const PARENT_ITEM = "Parent item";
export const SUB_ITEMS = "Sub-items";

/** Die beiden Seiten: `parent` zeigt auf die Oberzeile, `children` auf ihre Unterzeilen. */
export interface SubItemsPair { parent: PropertySchema; children: PropertySchema }

function pairOf(db: Database, childrenID: string | undefined): SubItemsPair | undefined {
  const self = (id: string | undefined) => db.properties.find((p) => p.id === id && p.type === "relation" && p.relation?.databaseID === db.id);
  const children = self(childrenID), parent = self(children?.relation?.syncedPropertyID);
  return children && parent && parent.id !== children.id && parent.relation?.syncedPropertyID === children.id ? { parent, children } : undefined;
}

/** Spaltenpaar, nach dem eine Ansicht verschachtelt; `undefined`: flach. */
export const subItemsOf = (db: Database, view: DatabaseView): SubItemsPair | undefined => pairOf(db, view.subItemsPropertyID);

/** Vorhandenes Paar: was eine andere Ansicht schon zeigt, sonst die Unteraufgaben oder ein früher angelegtes Paar. */
function existingPair(store: WorkspaceStore, db: Database): SubItemsPair | undefined {
  for (const v of store.views.values()) {
    const pair = v.databaseID === db.id ? subItemsOf(db, v) : undefined;
    if (pair) return pair;
  }
  for (const name of [TASK_SUBTASKS, SUB_ITEMS]) for (const p of db.properties) {
    const pair = p.name === name ? pairOf(db, p.id) : undefined;
    if (pair) return pair;
  }
  return undefined;
}

/**
 * Feste Kennungen je Datenbank: Schalten zwei Geräte gleichzeitig ein, entsteht dasselbe Paar. Trägt eine Spalte die
 * Kennung noch oder ist sie gelöscht (Löschmarke), gilt die nächste, damit das alte Löschen das neue Paar nicht mitnimmt.
 */
function freshPairIDs(store: WorkspaceStore, db: Database): { parentID: string; childrenID: string } {
  const used = (id: string) => db.properties.some((p) => p.id === id) || store.persistence?.tombstone(`property:${propertyRecordID(db.id, id)}`) !== undefined;
  for (let n = 0; ; n++) {
    const [parentID, childrenID] = ["parent", "children"].map((side) => derivedID("sub-items-v1", db.id, side, String(n))) as [string, string];
    if (!used(parentID) && !used(childrenID)) return { parentID, childrenID };
  }
}

/**
 * Unterzeilen in einer Ansicht zeigen oder nicht. Spalten und Werte bleiben beim Ausschalten stehen. Ein Undo-Schritt.
 * Geschrieben wird nur diese Ansicht: Eine fremde mitzuschreiben nähme einem anderen Gerät, was es dort gerade ändert.
 */
export function setSubItems(store: WorkspaceStore, viewID: string, on: boolean): void {
  const view = store.views.get(viewID), db = view && store.databases.get(view.databaseID);
  if (!view || !db) return;
  store.transact("Sub-items", (tx) => {
    const show = (childrenID: string | undefined) => {
      const { subItemsPropertyID: _before, ...rest } = structuredClone(view);
      tx.put({ kind: "view", data: childrenID === undefined ? rest : { ...rest, subItemsPropertyID: childrenID } });
    };
    if (!on) return show(undefined);
    const found = existingPair(store, db);
    if (found) return show(found.children.id);
    const { parentID, childrenID } = freshPairIDs(store, db);
    // Die Verschachtelung zeigt die Beziehung schon: Die Spalten selbst stehen in keiner Tabelle, bis jemand sie einblendet.
    const column = (id: string, name: string, relation: PropertySchema["relation"]): PropertySchema => ({ id, name: uniquePropertyName(name, db), type: "relation", relation, hideByDefault: true });
    const parent = column(parentID, PARENT_ITEM, { databaseID: db.id, syncedPropertyID: childrenID, limitOne: true });
    const children = column(childrenID, SUB_ITEMS, { databaseID: db.id, syncedPropertyID: parentID });
    tx.put({ kind: "database", data: { ...structuredClone(db), properties: [...structuredClone(db.properties), parent, children] } });
    show(childrenID);
  });
}
