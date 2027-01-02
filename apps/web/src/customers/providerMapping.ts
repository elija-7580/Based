// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vorbelegung der Spalten beim Deal-Import (#735). Hier stehen nur Spaltennamen, die der Anbieter selbst dokumentiert:
// - HubSpot, Standardeigenschaften eines Deals: https://knowledge.hubspot.com/properties/hubspots-default-deal-properties
// - Attio, CSV-Vorlagen „Deals“ und „Deals and Companies“:
//   https://attio.com/help/reference/imports-exports/csv-imports/import-data-into-attio-via-csv
// Alles andere ordnet man in der Vorschau selbst zu (docs/features/deal-import.md).

/** Feld des Imports (`dealHeaders`) → Spaltennamen der Anbieter, klein geschrieben. */
const DOCUMENTED: Readonly<Record<string, readonly string[]>> = {
  "External ID": ["record id"],
  Deal: ["deal name"],
  Customer: ["company domain"],
  Stage: ["deal stage"],
  Amount: ["amount", "deal value"],
  Owner: ["deal owner"],
  Currency: ["currency"],
};

const REQUIRED = ["External ID", "Deal", "Customer", "Stage"] as const;

export interface DealMapping {
  /** Feld → Nummer der Spalte, wie `mappedCSV` sie erwartet. */
  fields: Record<string, string>;
  /** Alle Pflichtfelder sind belegt. */
  complete: boolean;
}

/** Erkennt einen Export am Namen und an der Stage des Deals. Doppelte Spalten bleiben offen, statt zu raten. */
export function suggestDealMapping(header: readonly string[]): DealMapping | undefined {
  const names = header.map((h) => h.replace(/^\uFEFF/, "").trim().toLowerCase());
  const fields = Object.fromEntries(Object.entries(DOCUMENTED).flatMap(([field, known]): [string, string][] => {
    const hits = names.flatMap((name, i) => (known.includes(name) ? [String(i)] : []));
    return hits.length === 1 ? [[field, hits[0]!]] : [];
  }));
  if (!fields.Deal || !fields.Stage) return undefined;
  return { fields, complete: REQUIRED.every((field) => fields[field] !== undefined) };
}
