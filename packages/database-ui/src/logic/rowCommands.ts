// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was sich an einer Zeile ohne Öffnen setzen lässt: dieselbe Auswahl im Zeilenmenü (layouts/shared.tsx) und in der
// iPhone-App (layouts/SystemList.tsx).
import { dependencyProperty, isTaskTracker, repeatProperty, setValue, pv, taskRepeat, valueCase, type Block, type Database, type PropertySchema, type TaskRepeat, type WorkspaceStore } from "@based/core";
import { isAppProperty } from "./appRows.js";

export interface RowCommands {
  /** Status und Auswahl-Felder, höchstens vier, in der Reihenfolge der Datenbank. */
  picks: { prop: PropertySchema; current: string | undefined }[];
  /** Aufgaben wiederholen sich. Das Feld entsteht erst beim ersten Setzen, deshalb steht der Eintrag immer da. */
  repeat: { current: TaskRepeat | undefined } | undefined;
  /** Aufgaben, auf die diese wartet. */
  waits: { prop: PropertySchema; ids: string[] } | undefined;
}

export function rowCommands(store: WorkspaceStore, db: Database, row: Block, locked: boolean): RowCommands {
  if (locked) return { picks: [], repeat: undefined, waits: undefined };
  const repeats = isTaskTracker(store.blocks.get(db.blockID));
  const repeatID = repeats ? repeatProperty(db)?.id : undefined;
  const dep = dependencyProperty(db);
  const waits = dep ? valueCase(row.values?.[dep.id]) : undefined;
  return {
    picks: db.properties.filter((p) => p.id !== repeatID && !isAppProperty(store, db, p.id) && (p.type === "status" || p.type === "select") && (p.options?.length ?? 0) > 0).slice(0, 4).map((prop) => {
      const c = valueCase(row.values?.[prop.id]);
      return { prop, current: c && (c[0] === "select" || c[0] === "status") ? c[1] as string : undefined };
    }),
    repeat: repeats ? { current: taskRepeat(row, db) } : undefined,
    waits: dep ? { prop: dep, ids: waits?.[0] === "relation" && Array.isArray(waits[1]) ? (waits[1] as string[]).filter((id) => store.blocks.has(id)) : [] } : undefined,
  };
}

/** Dieselbe Auswahl noch einmal hebt sie auf. */
export const pickOption = (store: WorkspaceStore, rowID: string, { prop, current }: RowCommands["picks"][number], optionID: string) =>
  setValue(store, rowID, prop.id, optionID === current ? null : pv(prop.type, optionID));

/** Aus der ganzen, aktuellen Liste nehmen: `waits.ids` nennt nur geladene Aufgaben, die übrigen müssen bleiben. */
export function stopWaiting(store: WorkspaceStore, rowID: string, { prop }: NonNullable<RowCommands["waits"]>, id: string) {
  const all = valueCase(store.blocks.get(rowID)?.values?.[prop.id]);
  if (all?.[0] !== "relation" || !Array.isArray(all[1])) return;
  const rest = (all[1] as string[]).filter((x) => x !== id);
  setValue(store, rowID, prop.id, rest.length ? pv("relation", rest) : null);
}
