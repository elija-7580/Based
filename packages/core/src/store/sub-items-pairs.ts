// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Woran ein Unterzeilen-Paar zu erkennen ist. Für sich, weil der Start des Store-Workers es mit dem Zusammenlegen braucht
// (sub-items-unite.ts), Ansichten und Aufgaben-Tracker aber nicht (test/start-parts.test.ts).
import { derivedID } from "../interop/importids.js";
import { propertyRecordID } from "../model/property-records.js";
import type { Database, PropertySchema } from "../model/records.js";
import type { WorkspaceStore } from "./store.js";

/** Die beiden Seiten: `parent` zeigt auf die Oberzeile, `children` auf ihre Unterzeilen. */
export interface SubItemsPair { parent: PropertySchema; children: PropertySchema }

export function pairOf(db: Database, childrenID: string | undefined): SubItemsPair | undefined {
  const self = (id: string | undefined) => db.properties.find((p) => p.id === id && p.type === "relation" && p.relation?.databaseID === db.id);
  const children = self(childrenID), parent = self(children?.relation?.syncedPropertyID);
  return children && parent && parent.id !== children.id && parent.relation?.syncedPropertyID === children.id ? { parent, children } : undefined;
}

/** Die Kennungen eines angelegten Paars. */
export interface PairIDs { parentID: string; childrenID: string }

/** Feste Kennungen je Datenbank: Schalten zwei Geräte gleichzeitig ein, entsteht dasselbe Paar. `n` zählt gelöschte mit. */
export function pairIDs(databaseID: string, n: number): PairIDs {
  const id = (side: string) => derivedID("sub-items-v1", databaseID, side, String(n));
  return { parentID: id("parent"), childrenID: id("children") };
}

/** So viele Paare einer Datenbank werden nach Resten abgesucht; öfter löscht kaum jemand das Paar und schaltet neu ein. */
const GENERATIONS = 8;
export const pairGenerations = (databaseID: string): PairIDs[] => Array.from({ length: GENERATIONS }, (_, n) => pairIDs(databaseID, n));

export function pairAt(db: Database, ids: PairIDs): SubItemsPair | undefined {
  const pair = pairOf(db, ids.childrenID);
  return pair?.parent.id === ids.parentID ? pair : undefined;
}

export const hasColumn = (db: Database, id: string): boolean => db.properties.some((p) => p.id === id);
export const hasTombstone = (store: WorkspaceStore, db: Database, id: string): boolean => store.persistence?.tombstone(`property:${propertyRecordID(db.id, id)}`) !== undefined;
/** Sicher gelöscht, nicht bloß noch unterwegs. Im alten Format stehen alle Spalten in einem Record, da genügt ihr Fehlen. */
export const isPropertyDeleted = (store: WorkspaceStore, db: Database, id: string): boolean => !hasColumn(db, id) && (!store.propertyRecords || hasTombstone(store, db, id));
