// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/**
 * Gibt es die IndexedDB-Datenbank `name` sicher noch nicht? Dann ist auch nichts darin, und wer beim Start nur nachsieht
 * (Hänger-Marker, Aufnahmen, Berichte), legt sie nicht an: Anlegen kostet in WebKit rund 20 fsync je Datenbank, und
 * alle Speicherzugriffe des Fensters stehen in derselben Schlange dahinter – auch die, auf die der Start wartet.
 * Im Zweifel `false` (öffnen wie bisher).
 */
export async function idbMissing(name: string, factory: IDBFactory | undefined = globalThis.indexedDB): Promise<boolean> {
  if (typeof factory?.databases !== "function") return false;
  try {
    return !(await factory.databases()).some((d) => d.name === name);
  } catch {
    return false;
  }
}
