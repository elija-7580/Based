// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine eben angelegte Seite, an der niemand etwas getan hat (shell/untouchedPages.ts räumt sie beim Verlassen in den
// Papierkorb). Streng: jeder Zweifel heißt „berührt“, dann bleibt sie, wo sie ist. Eine Datenbank legt man mit Absicht an
// und wählt sie gleich darauf woanders, etwa in einer Routine; sie bleibt immer liegen.
import type { WorkspaceStore } from "@based/core";

/** Anlegen und Speichern liegen Millisekunden auseinander; alles danach ist eine Änderung. Sekunden. */
const SAME_MOMENT = 0.5;

const fresh = (r: { createdAt: number; updatedAt: number }) => Math.abs(r.updatedAt - r.createdAt) < SAME_MOMENT;

export function isUntouchedPage(store: WorkspaceStore, id: string): boolean {
  const page = store.blocks.get(id);
  return !!page && page.trashedAt === undefined && fresh(page) && isBlankPage(store, id);
}

/** Im Papierkorb und noch so leer, wie `trashUntouched` sie weggeräumt hat? Nur dann holt sie der Weg zurück von selbst. */
export const isClearedPage = (store: WorkspaceStore, id: string): boolean => store.blocks.get(id)?.trashedAt !== undefined && isBlankPage(store, id);

function isBlankPage(store: WorkspaceStore, id: string): boolean {
  const page = store.blocks.get(id);
  if (!page || page.type !== "page" || page.parent.startsWith("d:") || page.text) return false;
  if (store.workspace.favorites.includes(id) || store.children("b:" + id).length) return false;
  // Mit `props` legt „New page“ nur Schrift und Teamspace an; Symbol, Titelbild oder Sperre hat jemand gesetzt.
  if (Object.keys(page.props ?? {}).some((k) => !["format", "teamspace"].includes(k))) return false;
  // Kommentar, Aufgabe, Verknüpfung, Relation oder zweite Ansicht: irgendwo wird sie gebraucht.
  const used = (r: unknown) => JSON.stringify(r).includes(id);
  for (const all of [store.properties, store.databases, store.views]) for (const r of all.values()) if (used(r)) return false;
  let mentioned = false;
  store.scanBlocks([id], (b) => { if (!mentioned && b.id !== id && used(b)) mentioned = true; });
  return !mentioned;
}
