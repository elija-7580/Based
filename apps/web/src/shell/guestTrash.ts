// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Papierkorb eines Gastes (Abnahme Runde 3). Ein Gast holt zurück, was er selbst gelöscht hat – immer an die alte
// Stelle. Der Besitzer bekommt eine Seite, deren Elternseite auch im Papierkorb liegt, oben in „Private“ zurück
// (`restorePages`); ein Gast hat kein „oben“, der Server lehnte das ab und der Knopf täte nichts. Deshalb kommen bei
// ihm die gelöschten Seiten darüber mit zurück.
import type { StoreClient } from "../worker/client.js";
import { isGuest } from "./guest.js";

/**
 * Die Seiten, die „Restore“ für diese Auswahl zurückholt: für Gäste samt gelöschter Seiten darüber. Lassen sich die
 * nicht ermitteln, scheitert es: Ohne sie nähme der Server die Seite nicht an (Astra, E15-015).
 */
export async function restoreTargets(client: Pick<StoreClient, "command">, ids: readonly string[], trash: readonly { id: string }[], guest: boolean = isGuest()): Promise<string[]> {
  if (!guest) return [...ids];
  const inTrash = new Set(trash.map((e) => e.id));
  const out = new Set(ids);
  for (const id of ids) {
    const above = await client.command<string[]>({ op: "pageAncestors", id });
    for (const a of above) if (inTrash.has(a)) out.add(a);
  }
  return [...out];
}
