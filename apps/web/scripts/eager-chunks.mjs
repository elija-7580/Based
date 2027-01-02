// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/**
 * Startdateien samt allem, was sie fest importieren, auch über Umwege: Das lädt vor dem ersten Bild mit, egal wie der
 * Teil heißt. `import("…")` zählt nicht.
 * @param {readonly string[]} entries
 * @param {(file: string) => string} read
 * @returns {string[]}
 */
export function withEagerChunks(entries, read) {
  const found = new Set(entries);
  // Ein Set nimmt beim Durchlaufen auf, was dabei dazukommt.
  for (const file of found) for (const m of read(file).matchAll(/(?:\bimport|\bfrom)\s*"\.\/([^"]+\.js)"/g)) found.add(m[1]);
  return [...found];
}
