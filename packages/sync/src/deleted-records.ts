// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Löschen gilt auch gegen eine Änderung, von der das löschende Gerät nichts wusste. Holt es den Record mit ⌘Z
// zurück, käme nur der eigene Stand wieder, und die Änderung des anderen Geräts wäre ohne Hinweis weg (Issue 999).
// Darum merkt sich die Datei eine Zeit lang, was zu einem gelöschten Record gehört (docs/data-format.md, „Gelöschte
// Records“). Nichts davon geht an den Server.
import type { WireRecord } from "@based/core";
import { decodeBaseRecord, decodeBaseList, encodeBaseList, needsProof, type BlockBase } from "./bases.js";
import { setMeta } from "./migrations.js";
import { asText, first, type SqlDatabase } from "./sql.js";

/** `meta`-Schlüssel je Record (`baseID`). Ältere Versionen lesen ihn nicht. */
const DELETED_PREFIX = "sync.deleted.";
const DELETED_END = "sync.deleted/"; // „/“ folgt im Zeichensatz auf „.“

/** So lange bleibt Gelöschtes zum Zurückholen gemerkt. ⌘Z reicht ohnehin nur bis zum Schließen des Fensters. */
export const DELETED_KEEP_MS = 24 * 3600_000;

/** Die Änderung eines anderen Geräts und der Stand, auf dem sie beruht. */
export interface LostEdit {
  base: WireRecord;
  edit: WireRecord;
}

export interface DeletedRecord {
  /** Wann er hier wegfiel (`Date.now()`). */
  at: number;
  /** Ausgangsstände beim Löschen, wie unter `sync.base.`. Leer: Der Record ist zurück, und sie stehen wieder dort. */
  bases: readonly BlockBase[];
  /** Hier gelöscht: Diese Änderung eines anderen Geräts war älter als das Löschen. */
  lost?: LostEdit;
  /** Der hiesige Stand mit einer Änderung, die beim Löschen (von hier oder anderswo) noch nicht beim Server war. */
  own?: WireRecord;
}

/**
 * `own` ohne das, was nur am Löschen daneben liegt: Fällt eine Spalte weg, verliert ihre Gegenspalte den Verweis und ein
 * Rollup darüber seine Angaben. Kommen alle zurück, wäre das Paar sonst keines mehr, und zwar auf jedem Gerät.
 */
export function withReferences(own: WireRecord, base: WireRecord | undefined): WireRecord {
  if (own.kind !== "property" || base?.kind !== "property" || own.data.schema.type !== base.data.schema.type) return own;
  const { schema } = own.data, { relation, rollup, hideByDefault } = base.data.schema;
  const unlinked = relation?.syncedPropertyID !== undefined && schema.relation?.databaseID === relation.databaseID && schema.relation.syncedPropertyID === undefined;
  const back = { ...(unlinked ? { relation: { ...schema.relation, ...relation }, ...(hideByDefault ? { hideByDefault } : {}) } : {}), ...(rollup && !schema.rollup ? { rollup } : {}) };
  return { kind: "property", data: { ...own.data, schema: { ...schema, ...back } } };
}

function encode(d: DeletedRecord | undefined): string | undefined {
  if (!d || (d.bases.length === 0 && !d.lost && !d.own)) return undefined;
  return JSON.stringify({
    at: d.at,
    ...(d.bases.length > 0 ? { bases: encodeBaseList(d.bases) } : {}),
    ...(d.lost ? { lost: { base: d.lost.base.data, edit: d.lost.edit.data } } : {}),
    ...(d.own ? { own: d.own.data } : {}),
  });
}

/** Was diese Version nicht lesen kann, fehlt: Dann gilt wie ohne den Eintrag der Stand, mit dem zurückgeholt wurde. */
function decode(id: string, text: string | undefined): DeletedRecord | undefined {
  try {
    const d = JSON.parse(text ?? "null") as { at?: unknown; bases?: unknown; lost?: { base?: unknown; edit?: unknown }; own?: unknown } | null;
    if (typeof d?.at !== "number") return undefined;
    const base = d.lost && decodeBaseRecord(id, d.lost.base), edit = d.lost && decodeBaseRecord(id, d.lost.edit);
    const own = d.own === undefined ? undefined : decodeBaseRecord(id, d.own);
    return { at: d.at, bases: decodeBaseList(id, d.bases), ...(base && edit ? { lost: { base, edit } } : {}), ...(own ? { own } : {}) };
  } catch {
    return undefined;
  }
}

/** Gemerktes zu gelöschten Records. Geschrieben wird immer in der Transaktion des Aufrufers. */
export class DeletedRecords {
  /** `undefined`: noch nicht gelesen. Meist leer, dann kostet jede Frage nur einen Blick in den Speicher. */
  private loaded: Set<string> | undefined;

  constructor(private readonly db: SqlDatabase) {}

  get ids(): ReadonlySet<string> {
    return this.load();
  }

  private load(): Set<string> {
    return (this.loaded ??= new Set(this.db.all("SELECT key FROM meta WHERE key >= ? AND key < ?", [DELETED_PREFIX, DELETED_END]).map((r) => (asText(r.key) ?? "").slice(DELETED_PREFIX.length))));
  }

  get(id: string): DeletedRecord | undefined {
    if (!this.load().has(id)) return undefined;
    return decode(id, asText(first(this.db, "SELECT value FROM meta WHERE key = ?", [DELETED_PREFIX + id])?.value));
  }

  /**
   * Kann ein anderes Gerät ihn geändert haben? Bei einem Stand, der vielleicht nie hinausging (`needsProof`), ist nichts
   * zu erwarten: Sonst läse das erste Verbinden den ganzen Workspace, nur weil die unberührte Startseite weicht.
   */
  knownElsewhere(id: string): boolean {
    const d = this.get(id);
    return d !== undefined && (d.lost !== undefined || !d.bases.every(needsProof));
  }

  put(id: string, value: DeletedRecord | undefined): void {
    const text = encode(value), ids = this.load();
    if (text === undefined && !ids.has(id)) return;
    setMeta(this.db, DELETED_PREFIX + id, text);
    if (text === undefined) ids.delete(id);
    else ids.add(id);
  }

  /** Dieselben Werte für ein `setMetas` des Aufrufers; danach `reload`. */
  values(all: Iterable<readonly [string, DeletedRecord | undefined]>): Record<string, string | undefined> {
    return Object.fromEntries([...all].map(([id, value]) => [DELETED_PREFIX + id, encode(value)]));
  }

  /** Vergisst, was länger als `DELETED_KEEP_MS` zurückliegt (oder nach einer verstellten Uhr so weit voraus). */
  tidy(now: number): void {
    if (this.load().size === 0) return;
    this.db.run(
      "DELETE FROM meta WHERE key >= ? AND key < ? AND (NOT json_valid(value) OR COALESCE(ABS(? - json_extract(value, '$.at')), ?) >= ?)",
      [DELETED_PREFIX, DELETED_END, now, DELETED_KEEP_MS, DELETED_KEEP_MS],
    );
    this.reload();
  }

  /** Zurückgedreht oder an dieser Klasse vorbei geschrieben: beim nächsten Mal neu lesen. */
  reload(): void {
    this.loaded = undefined;
  }
}
