// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Team“ → Routines: Datenbanken und ihre Properties für die Auswahl im Formular und für die Zeile
// („When a row changes in “Tasks” and Status becomes “Done”“).
// Titel kommen aus `listDatabases`, die Properties aus dem Store-Worker (`databaseProperties`).
import type { StoreClient } from "../worker/client.js";
import { watchable, type RoutineProperty } from "./routines.js";
import { WORKSPACE_RUNS_DATABASE_ID } from "@based/core";

export interface RoutineDatabase { id: string; title: string }

export async function listRoutineDatabases(client: StoreClient): Promise<RoutineDatabase[]> {
  // ohne „Runs“: ihre Zeilen sind das Abbild der Läufe und lösen keine Routine aus (brain agents/routines.ts)
  return (await client.listDatabases("", 500)).filter((d) => d.id !== WORKSPACE_RUNS_DATABASE_ID).map((d) => ({ id: d.id, title: d.title }));
}

/** Properties, auf deren Änderung eine Routine hören kann. `undefined`: die Datenbank gibt es nicht (mehr). */
export async function loadRoutineProperties(client: StoreClient, databaseID: string): Promise<RoutineProperty[] | undefined> {
  const all = await client.agents<{ id: string; name: string; type: string; options: string[] }[] | undefined>({ op: "databaseProperties", id: databaseID });
  return all?.filter(watchable).map((p) => ({ ...p, name: p.name || "Untitled" }));
}
