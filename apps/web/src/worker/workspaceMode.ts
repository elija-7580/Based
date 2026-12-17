// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { SqlDatabase } from "@based/sync";

/** BSD-30: Spricht der Server Protokoll 3 (Properties als eigene Records)? Ohne Antwort: unbekannt. */
export async function serverUsesPropertyRecords(url: string): Promise<boolean | undefined> {
  try {
    const r = await fetch(`${url.replace(/\/+$/, "")}/health`, { signal: AbortSignal.timeout(6000), cache: "no-store", redirect: "error", credentials: "omit" });
    if (!r.ok) return undefined;
    return ((await r.json()) as { protocol?: unknown }).protocol === 3;
  } catch {
    return undefined;
  }
}

/** Nur bei leeren Dateien bestimmt die Serverantwort das Format. Ein bestehender
 * Workspace darf beim Öffnen nicht auf das Netzwerk warten (BSD-569). */
export async function workspaceMode(db: Pick<SqlDatabase, "all">, url?: string, explicit?: boolean): Promise<{ propertyRecords?: boolean }> {
  if (explicit !== undefined) return { propertyRecords: explicit };
  if (!url) return {};
  const tables = db.all("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('records', 'changes')");
  if (tables.some(t => t.name === "records") && db.all("SELECT 1 FROM records LIMIT 1").length) return {};
  if (tables.some(t => t.name === "changes") && db.all("SELECT 1 FROM changes LIMIT 1").length) return {};
  return await serverUsesPropertyRecords(url) === false ? { propertyRecords: false } : {};
}
