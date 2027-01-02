// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Unterzeilen: eine Relation einer Datenbank in beide Richtungen auf sich selbst (wie „Parent task“/„Sub-tasks“ im
// Aufgaben-Tracker). Die Werte stehen in gewöhnlichen Spalten; die Ansicht merkt sich nur, welche Spalte sie
// verschachtelt zeigt (`subItemsPropertyID`, optional). Ohne das Feld bleibt sie flach, auch in älteren Apps.
import type { Database, DatabaseView, PropertySchema } from "../model/records.js";
import { TASK_SUBTASKS, uniquePropertyName } from "./database-ops.js";
import { allRows } from "./database-tx.js";
import { hasColumn, hasTombstone, pairGenerations, pairIDs, pairOf, type PairIDs, type SubItemsPair } from "./sub-items-pairs.js";
import type { WorkspaceStore } from "./store.js";

export const PARENT_ITEM = "Parent item";
export const SUB_ITEMS = "Sub-items";
export type { SubItemsPair } from "./sub-items-pairs.js";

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
 * Kennungen für ein neues Paar. Stehen in den Zeilen noch Verknüpfungen eines früheren, gelten dessen Kennungen: Ein anderes
 * Gerät hat nur sein Einschalten zurückgenommen, und die Werte sind wieder da (#959). Wer das Paar löscht, leert sie. Trägt
 * eine Spalte die Kennung noch oder ist sie gelöscht (Löschmarke), gilt sonst die nächste, damit das alte Löschen das neue
 * Paar nicht mitnimmt.
 */
function freshPairIDs(store: WorkspaceStore, db: Database): PairIDs {
  const values = new Set(allRows(store, db.id).flatMap((b) => Object.keys(b.values ?? {})));
  const sides = (ids: PairIDs) => [ids.parentID, ids.childrenID];
  const left = pairGenerations(db.id).findLast((ids) => sides(ids).some((id) => values.has(id)) && !sides(ids).some((id) => hasColumn(db, id)));
  if (left) return left;
  for (let n = 0; ; n++) {
    const ids = pairIDs(db.id, n);
    if (!sides(ids).some((id) => hasColumn(db, id) || hasTombstone(store, db, id))) return ids;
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
