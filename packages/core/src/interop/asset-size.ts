// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigene Datei, weil auch der Start der App sie braucht (assetBridge.ts): aus builder.ts geholt, kamen der Import, die
// Datenbank-Befehle und der Store mit ins Startskript (73 kB gzip, 27.12.2026).

/** Größenlimit je Datei beim Import (100 MB). */
export const DEFAULT_MAX_ASSET_BYTES = 100 * 1024 * 1024;

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
