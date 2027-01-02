// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Merkfelder des Imports gehören dem Besitzer des Workspace. Sie nennen auch, was es in Based nicht mehr gibt (Spalten,
// die jemand gelöscht hat, frühere Formelwerte) oder was außerhalb einer geteilten Seite liegt (Notions Elternseite).
// Der Server nimmt sie deshalb aus allem heraus, was ein Gast bekommt, und behält sie, wenn ein Gast etwas ändert.
import type { WireRecord } from "../model/records.js";
import { IMPORT_FINGERPRINT_KEY, IMPORT_GUESS_KEY, IMPORT_SOURCE_KEY } from "./importids.js";
import { FORMULA_VALUES_KEY, HYBRID_EDITED_KEY, HYBRID_PAGE_KEY, HYBRID_PARENT_KEY, IMPORT_TEMPLATES_KEY } from "./import-origin.js";
import { IMPORT_SCHEMA_KEY, IMPORT_VIEWS_KEY } from "./reimport-merge.js";

/** Nicht dabei: `importPending`. Danach sperrt die Oberfläche eine Seite, deren Inhalt noch kommt – auch beim Gast. */
export const IMPORT_MARK_KEYS: readonly string[] = [IMPORT_SCHEMA_KEY, IMPORT_TEMPLATES_KEY, IMPORT_VIEWS_KEY, IMPORT_FINGERPRINT_KEY, IMPORT_SOURCE_KEY, IMPORT_GUESS_KEY, HYBRID_EDITED_KEY, HYBRID_PARENT_KEY, HYBRID_PAGE_KEY, FORMULA_VALUES_KEY];

type Fields = Record<string, unknown>;

/** Der Record ohne Merkfelder; derselbe, wenn er keine trägt. */
export function withoutImportMarks(r: WireRecord): WireRecord {
  const data = r.data as Fields;
  if (!IMPORT_MARK_KEYS.some((k) => k in data)) return r;
  const rest = { ...data };
  for (const k of IMPORT_MARK_KEYS) delete rest[k];
  return { ...r, data: rest } as unknown as WireRecord;
}

/** `r` mit den Merkfeldern von `from`, gleich was `r` selbst darüber sagt. */
export function withImportMarksOf(r: WireRecord, from: WireRecord): WireRecord {
  const bare = withoutImportMarks(r), marks = from.data as Fields;
  const kept = IMPORT_MARK_KEYS.filter((k) => marks[k] !== undefined);
  return kept.length === 0 ? bare : ({ ...bare, data: { ...bare.data, ...Object.fromEntries(kept.map((k) => [k, marks[k]])) } } as unknown as WireRecord);
}
