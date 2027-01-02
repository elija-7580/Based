// Relationen schreiben (portiert aus BasedCore Store/DatabaseOps.swift `setRelation`) mit „Limit to 1 page“
// im Kern erzwungen (BSD-125): gilt damit für UI, Agenten, Import und MCP gleichermaßen.
import type { Block, PropertySchema, PropertyValue, WireRecord } from "../model/records.js";
import { databaseOfRow, propertyById } from "../query/engine.js";
import type { Tx, WorkspaceStore } from "./store.js";

function relationIDs(v: PropertyValue | undefined): string[] {
  const inner = (v as { relation?: { _0?: unknown } } | undefined)?.relation?._0;
  return Array.isArray(inner) ? (inner as string[]) : [];
}
const relationValue = (ids: string[]): PropertyValue => ({ relation: { _0: ids } }) as PropertyValue;

function setIDs(tx: Tx, rowID: string, propertyID: string, ids: string[]) {
  tx.update(rowID, (b: Block) => {
    const values = { ...(b.values ?? {}) };
    if (ids.length === 0) delete values[propertyID];
    else values[propertyID] = relationValue(ids);
    if (Object.keys(values).length === 0) delete b.values;
    else b.values = values;
  });
}

/**
 * Gegenseite einer two-way-Relation, nur wenn sie wirklich zurückzeigt. Ein übrig gebliebener Verweis (Spalte gelöscht,
 * umgewandelt oder anderswohin gerichtet) darf keine fremde Spalte beschreiben oder mitnehmen.
 */
export function mirrorOf(store: WorkspaceStore, databaseID: string, propertyID: string): PropertySchema | undefined {
  const rel = store.databases.get(databaseID)?.properties.find((p) => p.id === propertyID)?.relation;
  const mirror = rel?.syncedPropertyID;
  if (!rel || !mirror) return undefined;
  const p = store.databases.get(rel.databaseID)?.properties.find((x) => x.id === mirror);
  return p?.type === "relation" && p.relation?.databaseID === databaseID && p.relation.syncedPropertyID === propertyID ? p : undefined;
}

/** Ziele einer Relation setzen; bei two-way wird die Gegenseite mitgeführt. Ein Undo-Schritt. */
export function setRelation(store: WorkspaceStore, rowID: string, propertyID: string, targets: string[]): void {
  const db = databaseOfRow(store, rowID);
  const p = db ? propertyById(db, propertyID) : undefined;
  const rel = p?.relation;
  if (!rel) return;
  let wanted = [...new Set(targets)];
  // Limit to 1 page: das zuletzt gewählte Ziel gewinnt.
  if (rel.limitOne && wanted.length > 1) wanted = [wanted[wanted.length - 1]!];
  const row = store.blocks.get(rowID);
  const old = relationIDs(row?.values?.[propertyID]);
  const added = wanted.filter((t) => !old.includes(t));
  const removed = old.filter((t) => !wanted.includes(t));
  const back = mirrorOf(store, db!.id, propertyID);
  const mirror = back?.id;
  const mirrorLimitOne = back?.relation?.limitOne === true;
  const inTarget = (b: Block | undefined) => b?.parent === "d:" + rel.databaseID;

  store.transact("Edit relation", (tx) => {
    setIDs(tx, rowID, propertyID, wanted);
    if (!mirror) return;
    for (const t of added) {
      const target = tx.block(t);
      if (!target || !inTarget(target)) continue;
      const current = relationIDs(target.values?.[mirror]);
      if (mirrorLimitOne) {
        // Die Gegenseite darf nur auf eine Zeile zeigen: frühere Zeilen verlieren dieses Ziel (beide Seiten konsistent).
        for (const other of current) {
          if (other === rowID || !tx.block(other)) continue;
          setIDs(tx, other, propertyID, relationIDs(tx.block(other)!.values?.[propertyID]).filter((x) => x !== t));
        }
        setIDs(tx, t, mirror, [rowID]);
      } else if (!current.includes(rowID)) setIDs(tx, t, mirror, [...current, rowID]);
    }
    for (const t of removed) {
      const target = tx.block(t);
      if (!target || !inTarget(target)) continue;
      setIDs(tx, t, mirror, relationIDs(target.values?.[mirror]).filter((x) => x !== rowID));
    }
  });
}

/** Relationen dieser Zeile, die nur auf eine Seite zeigen dürfen. */
export function singleRelations(store: WorkspaceStore, rowID: string): (propertyID: string) => boolean {
  const db = databaseOfRow(store, rowID);
  return (id) => (db && propertyById(db, id))?.relation?.limitOne === true;
}

/**
 * Rückgängig: Hat jemand in einer Relation die Wahl `expect` durch eine ganz andere ersetzt (`current`), gilt dessen Wahl.
 * Zusammengeführt stünden sonst beide darin. Wurde nur etwas ergänzt, ist nichts ersetzt.
 */
export function replacedRelation(expect: WireRecord | undefined, restore: WireRecord | undefined, current: WireRecord | undefined): boolean {
  if (expect?.kind !== "block" || restore?.kind !== "block" || current?.kind !== "block") return false;
  return Object.keys(expect.data.values ?? {}).some((p) => {
    const [was, back, now] = [expect, restore, current].map((r) => relationIDs(r.data.values?.[p])) as [string[], string[], string[]];
    const apart = (a: string[], b: string[]) => { const s = new Set(b); return a.length > 0 && b.length > 0 && !a.some((id) => s.has(id)); };
    return apart(was, back) && apart(was, now) && apart(back, now);
  });
}

/** `next`, aber ob eine Relation darin auf `rows` zeigt, bleibt wie in `current`. `undefined`: nichts zu ändern. */
export function keepingLinks(next: WireRecord | undefined, current: WireRecord | undefined, rows: ReadonlySet<string>): WireRecord | undefined {
  if (next?.kind !== "block" || current?.kind !== "block") return undefined;
  const values: Record<string, PropertyValue> = { ...next.data.values };
  let changed = false;
  for (const p of new Set([...Object.keys(values), ...Object.keys(current.data.values ?? {})])) {
    const now = relationIDs(current.data.values?.[p]), want = relationIDs(values[p]), has = new Set(now), wants = new Set(want);
    if (![...now, ...want].some((id) => rows.has(id) && has.has(id) !== wants.has(id))) continue;
    changed = true;
    const ids = [...want.filter((id) => !rows.has(id) || has.has(id)), ...now.filter((id) => rows.has(id) && !wants.has(id))];
    if (ids.length) values[p] = relationValue(ids);
    else delete values[p];
  }
  if (!changed) return undefined;
  const { values: _, ...data } = next.data;
  return { kind: "block", data: Object.keys(values).length ? { ...data, values } : data } as WireRecord;
}

/** Zeilen, deren Verweise sich zwischen diesen Ständen einer Zeile unterscheiden: Nur ihre Gegenseite kann abweichen. */
export function relationsBetween(...states: readonly (WireRecord | undefined)[]): string[] {
  const of = states.map((r) => new Set(r?.kind === "block" ? Object.entries(r.data.values ?? {}).flatMap(([p, v]) => relationIDs(v).map((id) => JSON.stringify([p, id]))) : []));
  // Je Spalte: Dieselbe Zeile steht vielleicht in einer anderen auf beiden Seiten
  const apart = [...new Set(of.flatMap((s) => [...s]))].filter((key) => !of.every((s) => s.has(key)));
  return [...new Set(apart.map((key) => (JSON.parse(key) as [string, string])[1]))];
}

/**
 * Zwei Geräte haben verknüpft, ohne voneinander zu wissen; die beiden Seiten einer two-way-Relation liegen in
 * verschiedenen Zeilen und wurden einzeln zusammengeführt. Wo in `rowIDs` nur eine Seite auf die andere zeigt: Zeigt die
 * Gegenseite auf eine andere Zeile und darf nur eine nennen, fällt der Verweis weg; sonst kommt der fehlende dazu. Eine
 * Änderung wie jede andere, ohne Undo. `settled`: Zeilen, an denen nichts mehr geändert
 * wird. Gibt die geänderten Zeilen zurück.
 */
export function agreeRelations(store: WorkspaceStore, rowIDs: Iterable<string>, settled: ReadonlySet<string> = new Set()): string[] {
  const now = new Map<string, string[]>(), at = (row: string, p: string) => JSON.stringify([row, p]);
  const cell = (row: string, p: string) => now.get(at(row, p)) ?? relationIDs(store.blocks.get(row)?.values?.[p]);
  const changed = new Map<string, [row: string, p: string]>();
  const set = (row: string, p: string, ids: string[]) => { now.set(at(row, p), ids); changed.set(at(row, p), [row, p]); };
  for (const row of [...new Set(rowIDs)].sort()) {
    const db = databaseOfRow(store, row);
    for (const p of db?.properties ?? []) {
      if (p.type !== "relation" || cell(row, p.id).length === 0) continue;
      const back = mirrorOf(store, db!.id, p.id);
      if (!back) continue;
      for (const target of cell(row, p.id)) {
        // Noch nicht da, gelöscht oder woanders: dazu lässt sich nichts sagen
        if (store.blocks.get(target)?.parent !== "d:" + p.relation!.databaseID) continue;
        const there = cell(target, back.id);
        if (there.includes(row) || settled.has(row) || settled.has(target)) continue;
        if (back.relation?.limitOne && there.length > 0) set(row, p.id, cell(row, p.id).filter((x) => x !== target));
        else set(target, back.id, [...there, row]);
      }
    }
  }
  if (changed.size === 0 || store.isReadOnly) return [];
  store.transact("Merge", (tx) => { for (const [key, [row, p]] of changed) setIDs(tx, row, p, now.get(key)!); }, { undoable: false });
  return [...new Set([...changed.values()].map(([row]) => row))];
}

/**
 * Zeilen, die beim Einschalten von „Limit to 1 page“ noch auf mehrere Seiten zeigen. Sie bleiben unverändert
 * (kein Datenverlust); die UI zeigt die Zahl als Hinweis am Schalter („N pages link more than one“).
 */
export function relationLimitViolations(store: WorkspaceStore, databaseID: string, propertyID: string): string[] {
  const out: string[] = [];
  for (const id of store.children("d:" + databaseID)) {
    const b = store.blocks.get(id);
    if (b && b.trashedAt === undefined && relationIDs(b.values?.[propertyID]).length > 1) out.push(id);
  }
  return out;
}
