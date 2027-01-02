// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Gemeinsame Hilfen der Datenbank-Operationen (database-ops.ts, database-tasks.ts, database-views.ts), nur für diese Dateien.
import { ZERO_STAMP } from "../hlc.js";
import type { Block, Database, DatabaseView, PropertySchema, PropertyValue } from "../model/records.js";
import { keyBetween } from "../sortkeys.js";
import { enumCase } from "../query/rows.js";
import { newID } from "./conversion.js";
import type { Tx, WorkspaceStore } from "./store.js";

// MARK: Tx-Helfer

export function updDB(tx: Tx, store: WorkspaceStore, id: string, f: (d: Database) => void) {
  const d = store.databases.get(id);
  if (!d) return;
  const c = structuredClone(d);
  f(c);
  tx.put({ kind: "database", data: c });
}
export function updView(tx: Tx, store: WorkspaceStore, id: string, f: (v: DatabaseView) => void) {
  const v = store.views.get(id);
  if (!v) return;
  const c = structuredClone(v);
  f(c);
  tx.put({ kind: "view", data: c });
}
export function updProp(tx: Tx, store: WorkspaceStore, databaseID: string, propertyID: string, f: (p: PropertySchema) => void) {
  updDB(tx, store, databaseID, (d) => {
    const p = d.properties.find((x) => x.id === propertyID);
    if (p) f(p);
  });
}

export function newView(store: WorkspaceStore, databaseID: string, blockID: string, name: string, type: string, sortKey: string): DatabaseView {
  const t = store.now();
  return { id: newID(), databaseID, blockID, name, type, sortKey, createdAt: t, updatedAt: t, stamp: { ...ZERO_STAMP } };
}
export function newBlock(store: WorkspaceStore, init: Pick<Block, "type" | "parent" | "sk"> & Partial<Block>): Block {
  const t = store.now();
  const b: Block = { id: newID(), createdAt: t, updatedAt: t, ...init };
  if (store.userID != null && b.createdBy === undefined) b.createdBy = store.userID;
  return b;
}
export const newProperty = (name: string, type: string): PropertySchema => ({ id: newID(), name, type });

export function statusDefaults(p: PropertySchema) {
  const a = { id: newID(), name: "Not started", color: "default" }, b = { id: newID(), name: "In progress", color: "blue" }, c = { id: newID(), name: "Done", color: "green" };
  p.options = [a, b, c];
  p.statusGroups = [
    { id: newID(), name: "To-do", color: "gray", optionIDs: [a.id] },
    { id: newID(), name: "In progress", color: "blue", optionIDs: [b.id] },
    { id: newID(), name: "Complete", color: "green", optionIDs: [c.id] },
  ];
}
/** Neue Property mit sinnvollen Vorgaben je Typ (Status mit Gruppen, Formel leer). */
export function makeProperty(name: string, type: string): PropertySchema {
  const p = newProperty(name, type);
  if (type === "status") statusDefaults(p);
  if (type === "select" || type === "multiSelect") p.options = [];
  if (type === "formula") p.formula = "";
  return p;
}

/** Position eines neuen Kinds: Ende (Standard), vor oder nach einem Geschwister. */
export type InsertPosition = { before: string } | { after: string } | "end" | "start";
export function sortKeyIn(store: WorkspaceStore, parent: string, pos: InsertPosition = "end"): string {
  const kids = store.children(parent);
  const sk = (id: string | undefined) => (id ? store.blocks.get(id)?.sk : undefined);
  if (pos === "end") return keyBetween(sk(kids[kids.length - 1]), undefined);
  if (pos === "start") return keyBetween(undefined, sk(kids[0]));
  const anchor = "before" in pos ? pos.before : pos.after;
  const i = kids.indexOf(anchor);
  if (i < 0) return keyBetween(sk(kids[kids.length - 1]), undefined);
  return "before" in pos ? keyBetween(sk(kids[i - 1]), sk(anchor)) : keyBetween(sk(anchor), sk(kids[i + 1]));
}

export const relationIDs = (v: PropertyValue | undefined): string[] => {
  const c = enumCase(v);
  return c?.[0] === "relation" && Array.isArray(c[1]) ? (c[1] as string[]) : [];
};

export function setRowValue(b: Block, propertyID: string, value: PropertyValue | null | undefined) {
  const values = { ...(b.values ?? {}) };
  if (value == null) delete values[propertyID];
  else values[propertyID] = value;
  if (Object.keys(values).length === 0) delete b.values;
  else b.values = values;
}

export const allRows = (store: WorkspaceStore, databaseID: string): Block[] =>
  store.children("d:" + databaseID).flatMap((id) => store.blocks.get(id) ?? []);
