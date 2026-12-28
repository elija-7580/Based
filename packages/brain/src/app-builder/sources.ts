// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Woher Bausteine ihre Zeilen nehmen: jede Datenbank über ihre Kennung, dazu die Bereiche von Based mit Namen. Die gibt
// es erst nach der ersten Nutzung; wer sie in eine App setzt, legt sie damit an.
import { ensureWorkspaceTasks, type WorkspaceStore } from "@based/core";
import { COMPANIES_DB_ID, PEOPLE_DB_ID, ensureSpace } from "../crm/customers.js";
import { peopleSource } from "../crm/peopleSource.js";
import { liveDatabase } from "./model.js";

export const APP_SOURCES = ["companies", "people", "tasks"] as const;

export function resolveDatabase(store: WorkspaceStore, source: string): string {
  let id = source;
  if (source === "companies") { ensureSpace(store); id = COMPANIES_DB_ID; }
  // Wer seine eigene Personen-Datenbank verknüpft hat, meint mit „people“ diese.
  else if (source === "people") { ensureSpace(store); id = peopleSource(store)?.databaseID ?? PEOPLE_DB_ID; }
  else if (source === "tasks") id = ensureWorkspaceTasks(store)?.databaseID ?? "";
  if (!liveDatabase(store, id)) throw new Error("This database no longer exists.");
  return id;
}
