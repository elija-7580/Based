// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Woran ein Block als importiert gilt. Ohne weitere Abhängigkeiten, damit auch der Store diese Namen kennen darf: Eine Kopie
// (Zeile aus einer Vorlage, Duplikat) stammt nicht aus der Quelle und darf beim nächsten Import nicht als deren Seite gelten.
import type { Block } from "../model/records.js";
import { IMPORT_FINGERPRINT_KEY, IMPORT_SOURCE_KEY } from "./importids.js";

/** Zusatzfelder an importierten Seiten (Blöcke lassen unbekannte Felder zu und syncen sie mit). */
export const HYBRID_PENDING_KEY = "importPending";
export const HYBRID_EDITED_KEY = "notionEdited";
export const HYBRID_PARENT_KEY = "notionParent";
/** An Blöcken aus einer Seite: die Notion-Seite, auf der dieser Block eingesetzt wurde (auch wenn ihn jemand verschiebt). */
export const HYBRID_PAGE_KEY = "notionPage";
export const FORMULA_VALUES_KEY = "notionFormulaValues";

/** An der Datenbank: Vorlagen und Standardvorlage des letzten Imports (docs/data-format.md). */
export const IMPORT_TEMPLATES_KEY = "importedTemplates";
export interface ImportedTemplates {
  /** Je importierte Vorlagen, auch in Based gelöschte. */
  ids: string[];
  /** Standardvorlage in Notion; `null` = keine, fehlt = war nicht festzustellen. */
  default?: string | null;
}

const ORIGIN_KEYS: readonly string[] = [IMPORT_FINGERPRINT_KEY, IMPORT_SOURCE_KEY, HYBRID_PENDING_KEY, HYBRID_EDITED_KEY, HYBRID_PARENT_KEY, HYBRID_PAGE_KEY, FORMULA_VALUES_KEY];

/** Der Block ohne seine Herkunft aus einem Import. */
export function withoutOrigin(b: Block): Block {
  return Object.fromEntries(Object.entries(b).filter(([k]) => !ORIGIN_KEYS.includes(k))) as unknown as Block;
}
