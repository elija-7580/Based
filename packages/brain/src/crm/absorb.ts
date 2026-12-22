// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zusammenführen ohne Verlust (relations.ts `merge`): was an der zweiten Zeile hängt, zieht an die behaltene um –
// Seiteninhalt, private Notiz, Verbindungen von Hand, Relationen aus anderen Datenbanken und Erwähnungen. Der
// behaltene Record gewinnt weiterhin; abweichende Angaben (zweite E-Mail, andere Nummer) stehen danach als eine Zeile
// in seinen Notizen, sonst wären sie nur noch im Papierkorb. Der Aufrufer hält alles in EINEM Undo-Schritt.
import {
  LINK_HINTS, QueryEngine, blockCommands, cellText, dbops, keyBetween, linkedPages, makeBlock, plainText, rowsOf, setRelation, valueCase,
  type Block, type PropertyValue, type WorkspaceStore,
} from "@based/core";
import { putRecord, removeRecord } from "../agents/records.js";
import { OBJECT_LINK_TYPE, objectLinkID, objectLinks } from "../domain/links.js";
import { privateNote, setPrivateNote } from "./notes.js";

const relationIDs = (v: PropertyValue | undefined): string[] => {
  const c = valueCase(v);
  return c?.[0] === "relation" && Array.isArray(c[1]) ? (c[1] as string[]) : [];
};

/** Werte, die eine Liste sind: beide Seiten zusammen statt einer. */
const LISTS: ReadonlySet<string> = new Set(["multiSelect", "person", "files"]);

const listOf = (v: PropertyValue | undefined): unknown[] | undefined => {
  const c = valueCase(v);
  return c && LISTS.has(c[0]) && Array.isArray(c[1]) ? c[1] : undefined;
};

/**
 * Werte und Inhalt einer Zeile übernehmen: Leeres füllen, Listen vereinen, Abweichendes als Zeile in die Notizen, dann
 * den Seiteninhalt anhängen. `skip`: Spalten, für die der Aufrufer eigene Regeln hat.
 */
export function absorbRow(store: WorkspaceStore, keepID: string, dropID: string, skip: ReadonlySet<string>): void {
  const keep = store.blocks.get(keepID), drop = store.blocks.get(dropID);
  const db = keep?.parent.startsWith("d:") ? store.databases.get(keep.parent.slice(2)) : undefined;
  if (!keep || !drop || !db || keep.parent !== drop.parent) return;
  const engine = new QueryEngine(store);
  const shown = (rowID: string, propertyID: string) => cellText(store, engine.valueById(rowID, propertyID)).trim();
  const other: string[] = [];
  const name = plainText(drop.text ?? "").trim(), mine = plainText(keep.text ?? "").trim();
  if (!mine && name) dbops.setRowTitle(store, keepID, name);
  else if (name && name.toLowerCase() !== mine.toLowerCase()) other.push(`Name: ${name}`);
  for (const p of db.properties) {
    if (p.type === "title" || skip.has(p.id)) continue;
    const has = keep.values?.[p.id], theirs = drop.values?.[p.id];
    if (theirs === undefined) continue;
    if (p.type === "relation") {
      const a = relationIDs(has), b = relationIDs(theirs).filter((id) => id !== keepID && id !== dropID);
      if (!b.length) continue;
      if (!p.relation?.limitOne) { setRelation(store, keepID, p.id, [...a, ...b]); continue; }
      if (!a.length) { setRelation(store, keepID, p.id, b); continue; }
      if (b.every((id) => a.includes(id))) continue;
    } else {
      if (has === undefined) { dbops.setValue(store, keepID, p.id, theirs); continue; }
      const a = listOf(has), b = listOf(theirs);
      if (a && b) {
        const known = new Set(a.map((x) => JSON.stringify(x)));
        const more = b.filter((x) => !known.has(JSON.stringify(x)));
        if (more.length) dbops.setValue(store, keepID, p.id, dbops.pv(valueCase(has)![0], [...a, ...more]));
        continue;
      }
    }
    const x = shown(keepID, p.id), y = shown(dropID, p.id);
    if (y && x.toLowerCase() !== y.toLowerCase()) other.push(`${p.name}: ${y}`);
  }
  blockCommands.moveBlocksToPage(store, store.children("b:" + dropID), keepID);
  if (!other.length) return;
  store.transact("Keep merged details", (tx) => {
    const last = store.children("b:" + keepID).at(-1);
    const sk = keyBetween(last ? store.blocks.get(last)?.sk : undefined, undefined);
    tx.put({ kind: "block", data: makeBlock({ id: crypto.randomUUID().toUpperCase(), type: "text", parent: "b:" + keepID, sk, text: `Also from the merged record: ${other.join(" · ")}`, createdBy: store.userID }, store.now()) });
  });
}

/** Private Notiz anhängen. Agenten dürfen das Ergebnis nur lesen, wenn sie jeden Teil davon lesen durften. */
export function absorbPrivateNote(store: WorkspaceStore, keepID: string, dropID: string): void {
  const a = privateNote(store, keepID), b = privateNote(store, dropID);
  const theirs = b.body.trim(), mine = a.body.trim();
  if (!theirs || theirs === mine) {
    if (theirs && a.agents && !b.agents) setPrivateNote(store, keepID, { agents: false });
    return;
  }
  setPrivateNote(store, keepID, { body: mine ? `${a.body.trimEnd()}\n\n${b.body.trim()}` : b.body, agents: b.agents && (!mine || a.agents) });
}

/** Verbindungen von Hand („Connected“) umhängen; eine doppelte oder eine zwischen den beiden entfällt. */
export function absorbLinks(store: WorkspaceStore, keepID: string, dropID: string): void {
  const all = objectLinks(store);
  const have = new Map(all.map((l) => [l.id, l.data]));
  for (const l of all) {
    if (l.data.a.id !== dropID && l.data.b.id !== dropID) continue;
    const a = l.data.a.id === dropID ? { ...l.data.a, id: keepID } : l.data.a, b = l.data.b.id === dropID ? { ...l.data.b, id: keepID } : l.data.b;
    const id = objectLinkID(a.id, b.id);
    store.transact("Move link", (tx) => {
      removeRecord(tx, l.id);
      if (a.id === b.id) return;
      const cur = have.get(id);
      // Beide waren mit demselben Ding verbunden: die vorhandene Verbindung bleibt und bekommt, was ihr fehlt.
      if (cur) removeRecord(tx, id);
      const data = { ...l.data, a, b, ...cur };
      putRecord(store, tx, OBJECT_LINK_TYPE, id, "", data);
      have.set(id, data);
    });
  }
}

/** Relationen aus anderen Datenbanken, die auf die zweite Zeile zeigen. */
export function absorbIncoming(store: WorkspaceStore, keepID: string, dropID: string): void {
  const home = store.blocks.get(keepID)?.parent.slice(2);
  if (!home) return;
  for (const db of [...store.databases.values()]) {
    const props = db.properties.filter((p) => p.type === "relation" && p.relation?.databaseID === home);
    if (!props.length) continue;
    for (const row of rowsOf(store, db.id)) {
      if (row.id === keepID || row.id === dropID) continue;
      for (const p of props) {
        const ids = relationIDs(row.values?.[p.id]);
        if (!ids.includes(dropID)) continue;
        // Gegenseite „nur eine Seite“ und schon vergeben: die behaltene Zeile gewinnt, nichts wird ihr weggenommen.
        const mirror = p.relation?.syncedPropertyID;
        const back = mirror ? store.databases.get(home)?.properties.find((x) => x.id === mirror) : undefined;
        if (back?.relation?.limitOne && relationIDs(store.blocks.get(keepID)?.values?.[back.id]).some((id) => id !== row.id)) continue;
        setRelation(store, row.id, p.id, ids.map((id) => (id === dropID ? keepID : id)));
      }
    }
  }
}

/** Erwähnungen und Links in Texten zeigen auf die behaltene Zeile. Geschrieben werden nur Blöcke, die sie nennen. */
export function absorbMentions(store: WorkspaceStore, keepID: string, dropID: string): void {
  const hits: string[] = [];
  store.scanBlocks(LINK_HINTS, (b) => { if (linkedPages(b).has(dropID)) hits.push(b.id); });
  if (!hits.length) return;
  const swap = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v).replaceAll(dropID, keepID)) as T);
  store.transact("Move mentions", (tx) => {
    for (const id of hits) {
      tx.update(id, (b) => {
        if (b.text !== undefined) b.text = swap(b.text);
        if (b.props) for (const k of ["linkTarget", "cells", "caption"] as const) if (b.props[k] !== undefined) (b.props as Record<string, unknown>)[k] = swap(b.props[k]);
        for (const [k, v] of Object.entries(b.values ?? {})) if (valueCase(v)?.[0] === "text") (b.values as Block["values"] & object)[k] = swap(v);
      });
    }
  });
}
