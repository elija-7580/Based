// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Unterzeilen von zwei Geräten: Kannte nur eines die Löschmarke des früheren Paars, haben beide mit verschiedenen
// Kennungen eingeschaltet (`setSubItems`). Hier wird daraus wieder ein Paar (#959). Der Abgleich lädt diesen Teil erst,
// wenn es Relationen innerhalb einer Datenbank gibt (`@based/core/sub-items-unite`): Der Store-Worker soll schnell starten.
import { isDerivedID } from "../interop/importids.js";
import type { Database, DatabaseView, PropertyValue } from "../model/records.js";
import { allRows, relationIDs, setRowValue } from "./database-tx.js";
import { isPropertyDeleted, pairAt, pairGenerations, type PairIDs, type SubItemsPair } from "./sub-items-pairs.js";
import type { WorkspaceStore } from "./store.js";

const relationValue = (ids: string[]): PropertyValue => ({ relation: { _0: ids } }) as PropertyValue;
const without = (ids: string[], id: string) => ids.filter((x) => x !== id);

/** Verknüpfungen der Zeilen mit den Änderungen, die noch nicht geschrieben sind. */
class Links {
  readonly changed = new Map<string, Map<string, string[]>>();
  constructor(private readonly store: WorkspaceStore, private readonly databaseID: string) {}

  /** Andere Ziele sind gelöscht oder noch nicht da: Dort lässt sich nichts schreiben. */
  knows(row: string): boolean { return this.store.blocks.get(row)?.parent === "d:" + this.databaseID; }
  get(row: string, property: string): string[] { return this.changed.get(row)?.get(property) ?? relationIDs(this.store.blocks.get(row)?.values?.[property]); }
  set(row: string, property: string, ids: string[]) {
    if (this.knows(row)) this.changed.set(row, new Map(this.changed.get(row)).set(property, ids));
  }
}

/** Alle Verknüpfungen von `from` nach `into`. Hat eine Zeile dort schon eine andere Oberzeile, bleibt ihre liegen, außer in `wins`. */
function moveLinks(links: Links, rows: readonly string[], from: PairIDs, into: SubItemsPair, wins: ReadonlySet<string>) {
  const one = into.parent.relation?.limitOne === true;
  const move = (child: string, parent: string) => {
    const now = links.get(child, into.parent.id), others = one ? without(now, parent) : [];
    if (others.length > 0 && !wins.has(child)) return;
    for (const other of others) links.set(other, into.children.id, without(links.get(other, into.children.id), child));
    links.set(child, into.parent.id, [...without(one ? [] : now, parent), parent]);
    links.set(child, from.parentID, without(links.get(child, from.parentID), parent));
    takeChild(child, parent);
  };
  const takeChild = (child: string, parent: string) => {
    const there = links.get(parent, into.children.id);
    if (!there.includes(child)) links.set(parent, into.children.id, [...there, child]);
    links.set(parent, from.childrenID, without(links.get(parent, from.childrenID), child));
  };
  for (const child of rows) for (const parent of links.get(child, from.parentID)) move(child, parent);
  // Nur noch die Oberzeile nennt die Unterzeile
  for (const parent of rows) for (const child of links.get(parent, from.childrenID)) {
    if (links.get(child, from.parentID).includes(parent)) continue;
    if (!links.knows(child)) takeChild(child, parent);
    else if (!one || links.get(child, into.parent.id).length === 0) move(child, parent);
    else links.set(parent, from.childrenID, without(links.get(parent, from.childrenID), child)); // hängt längst woanders
  }
}

/** Dieselben Daten mit den neuen Kennungen; `undefined`: Keine kam vor. */
function renamed<T>(data: T, ids: ReadonlyMap<string, string>): T | undefined {
  const before = JSON.stringify(data), after = [...ids].reduce((text, [from, to]) => text.replaceAll(from, to), before);
  return after === before ? undefined : (JSON.parse(after) as T);
}

function renamedView(view: DatabaseView, ids: ReadonlyMap<string, string>, shown: ReadonlyMap<string, string>): DatabaseView | undefined {
  const next = renamed(view, ids), nested = shown.get(view.subItemsPropertyID ?? "");
  if (!next) return nested === undefined ? undefined : { ...structuredClone(view), subItemsPropertyID: nested };
  const properties = next.properties?.filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i);
  return { ...next, ...(properties && { properties }), ...(nested !== undefined && { subItemsPropertyID: nested }) };
}

/** Was von `from` nach `into` gehört. `twin`: Die Spalten von `from` gibt es noch, sie heißen gleich. */
interface Leftover { from: PairIDs; into: SubItemsPair; twin: boolean }

const sameNames = (a: SubItemsPair, b: SubItemsPair) => a.parent.name === b.parent.name && a.children.name === b.children.name;

/** Gleichnamige Paare gehören zum höchsten dieses Namens; Werte und Ansichten gelöschter Paare zum höchsten, das es noch gibt. */
function leftovers(store: WorkspaceStore, db: Database, rows: () => readonly string[]): Leftover[] {
  const all = pairGenerations(db.id), pairs = all.map((ids) => pairAt(db, ids)), top = pairs.findLast((pair) => pair !== undefined);
  if (!top) return [];
  const byID = new Map(all.flatMap((ids) => [[ids.parentID, ids], [ids.childrenID, ids]] as const));
  const used = new Set<PairIDs | undefined>();
  for (const id of rows()) for (const property in store.blocks.get(id)?.values) used.add(byID.get(property));
  for (const v of store.views.values()) if (v.databaseID === db.id && v.subItemsPropertyID) used.add(byID.get(v.subItemsPropertyID));
  return all.flatMap((from, n): Leftover[] => {
    const pair = pairs[n];
    if (pair) {
      const into = pairs.findLast((other) => other !== undefined && sameNames(other, pair));
      return into && into !== pair ? [{ from, into, twin: true }] : [];
    }
    return used.has(from) && isPropertyDeleted(store, db, from.parentID) && isPropertyDeleted(store, db, from.childrenID) ? [{ from, into: top, twin: false }] : [];
  });
}

function uniteIn(store: WorkspaceStore, db: Database, relinked: ReadonlySet<string>): boolean {
  let read: string[] | undefined;
  const allIDs = () => (read ??= allRows(store, db.id).map((b) => b.id)), found = leftovers(store, db, allIDs);
  if (found.length === 0) return false;
  const rows = allIDs();
  const links = new Links(store, db.id), ids = new Map<string, string>(), shown = new Map<string, string>(), dropped = new Set<string>();
  for (const { from, into, twin } of found) {
    moveLinks(links, rows, from, into, twin ? new Set() : relinked);
    shown.set(from.childrenID, into.children.id);
    // Zwei verschiedene Oberzeilen: Beide Spalten bleiben, bis jemand entscheidet
    if (twin && rows.some((id) => links.get(id, from.parentID).length + links.get(id, from.childrenID).length > 0)) continue;
    ids.set(from.parentID, into.parent.id).set(from.childrenID, into.children.id);
    if (twin) dropped.add(from.parentID).add(from.childrenID);
  }
  const views = [...store.views.values()].flatMap((v) => (v.databaseID === db.id && renamedView(v, ids, shown)) || []);
  const databases = [...store.databases.values()].flatMap((d) => {
    const kept = d.id === db.id && dropped.size > 0 ? { ...d, properties: d.properties.filter((p) => !dropped.has(p.id)) } : undefined;
    return renamed(kept ?? d, ids) ?? kept ?? [];
  });
  if (links.changed.size + views.length + databases.length === 0) return false;
  store.transact("Merge", (tx) => {
    for (const [row, cells] of links.changed) tx.update(row, (b) => { for (const [property, to] of cells) setRowValue(b, property, to.length > 0 ? relationValue(to) : null); });
    for (const data of databases) tx.put({ kind: "database", data: structuredClone(data) });
    for (const data of views) tx.put({ kind: "view", data });
  }, { undoable: false });
  return true;
}

/**
 * Nach einem vollständigen Abgleich: gleichnamige Unterzeilen-Paare einer Datenbank in eines, samt Werten und Ansichten.
 * Auch was später noch unter den alten Kennungen ankommt, zieht um. Es bleibt die höchste Kennung, denn nur die niedrigere
 * trägt irgendwo eine Löschmarke; so kommen alle Geräte zum selben Ergebnis. Ohne Undo. `relinked`: Zeilen, die zwei
 * Geräte eben zugleich verknüpft haben, dort gilt die nachgekommene Oberzeile. `settled`: Datenbanken, an denen nichts
 * mehr geändert wird. Gibt die geänderten Datenbanken zurück.
 */
export function uniteSubItems(store: WorkspaceStore, relinked: ReadonlySet<string> = new Set(), settled: ReadonlySet<string> = new Set()): string[] {
  if (store.isReadOnly) return [];
  const own = (db: Database) => db.properties.some((p) => p.relation?.databaseID === db.id && isDerivedID(p.id));
  return [...store.databases.values()].filter((db) => !settled.has(db.id) && own(db) && uniteIn(store, db, relinked)).map((db) => db.id);
}
