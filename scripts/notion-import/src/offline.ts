// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Import ohne Token: der HTML-Export und eine Beschreibung der Datenbanken (eine Zeile JSON je Container) ersetzen die
// API. Dazu zwei Befehle für das Sammeln der Beschreibung: welche Datenbanken der Export enthält, und ob die Datei taugt.
// Auf der Konsole stehen nur Zahlen, Kennungen und Schlüsselnamen; Titel stehen allein im privaten Bericht.
import { DESCRIPTION_FINDING, NotionClient, formatBytes, hybridDiagnosticReport, inspectNotionDescription, notionExportDatabases, offlineNotionSource, openNotionExport, parseNotionDescription,
  type HybridImportOptions, type HybridImportState, type NotionDescription, type NotionExportIndex, type OfflineNotionSource } from "@based/core";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { RefusedError, type Marker } from "./safety.js";
import { freeBytes } from "./test-workspace.js";
import { openExportFiles, packedPartBytes } from "./zip-files.js";

export interface Offline { client: NotionClient; source: OfflineNotionSource }

/** Der Export ist die einzige Quelle für Inhalt: nichts gilt als „danach bearbeitet“, nichts als „nur im Export“. */
export const OFFLINE_OPTIONS: HybridImportOptions = { exportOnly: false, exportSkewHours: -1e6, templates: false };

export function readDescription(p: string): NonNullable<Marker["describe"]> {
  const path = resolve(p);
  if (!existsSync(path) || !statSync(path).isFile()) throw new RefusedError(`Description file not found: ${path}`);
  const data = readFileSync(path);
  return { path, size: data.length, sha256: createHash("sha256").update(data).digest("hex") };
}

const some = (list: readonly string[], n = 20) => [...list.slice(0, n), ...(list.length > n ? [`… and ${list.length - n} more`] : [])].map((x) => "  " + x).join("\n");

/** Eine unvollständige Datei wird abgelehnt, bevor etwas entsteht; sonst fehlte später still eine Datenbank. */
export function openDescription(path: string): NotionDescription {
  const d = parseNotionDescription(readFileSync(path, "utf8"));
  if (d.errors.length > 0) throw new RefusedError(`The description file has ${d.errors.length} problem(s):\n${some(d.errors)}`);
  return d;
}

export async function openOffline(index: NotionExportIndex, description: NotionDescription, signal: AbortSignal, log: (l: string) => void): Promise<Offline> {
  let last = Date.now();
  const source = await offlineNotionSource(index, description, {
    isCancelled: () => signal.aborted,
    onProgress: (done, total) => { if (Date.now() - last > 5000) { last = Date.now(); log(`Export: read ${done} of ${total} pages.`); } },
  });
  const { stats, findings } = source;
  log(`Export: ${stats.pages} pages, ${stats.rows} rows, ${stats.databases} databases, ${stats.linkedDatabases} linked databases.`);
  if (stats.undescribed.length > 0) log(`${stats.undescribed.length} databases in the export have no line in the description; their column types are taken from the export and they get a plain table.`);
  if (stats.notExported.length > 0) log(`${stats.notExported.length} described databases are not in the export and are left out.`);
  log(`${findings.kinds.reduce((n, k) => n + k.count, 0)} notes about missing or simplified things; the report lists each one.`);
  // Der Transport beantwortet alles aus dem Speicher und dem ZIP; das Token ist nur ein Platzhalter für den Client.
  return { client: new NotionClient("offline", source.transport, { requestsPerSecond: 0, signal }), source };
}

/** `missingInZip` heißt hier nicht „über die API gelesen“, sondern: diese Zeile hat im Export keine eigene Datei. */
const withoutAPI = (s: HybridImportState): HybridImportState => ({
  ...s, deviations: s.deviations.filter((d) => d.kind !== "missingInZip"), warnings: s.warnings.filter((w) => !/ in Notion but not in the export — /.test(w)),
});

export function offlineReport(state: HybridImportState, remaining: number, o: Offline): string {
  const { stats, findings } = o.source;
  const lines = hybridDiagnosticReport(withoutAPI(state), remaining).split("\n").map((l) => (l.startsWith("Requests: ") ? "Requests: none (imported from the export and a description file, without a Notion token)"
    : l.startsWith("Next update from: ") ? "Next update from: — (needs a Notion token)" : l.startsWith("Content: ") ? l.replace(/(\d+) through the API/, "$1 rows without a file of their own") : l));
  lines.push("", `Export and description: ${stats.pages} pages, ${stats.rows} rows, ${stats.databases} databases, ${stats.linkedDatabases} linked databases, ${stats.sources} data sources`);
  const list = (title: string, items: readonly string[]) => { if (items.length > 0) lines.push("", `${title} (${items.length}):`, ...items.map((x) => "  • " + x)); };
  list("Databases in the export without a line in the description", stats.undescribed);
  list("Described databases that are not in the export", stats.notExported);
  for (const k of findings.kinds) lines.push("", `${k.kind}: ${k.count}`, ...k.details.map((d) => "  • " + d));
  return lines.join("\n");
}

/** Zahlen für `inventory.json`; ersetzt die Angaben über Anfragen, die es hier nicht gab. */
export function offlineSummary(state: HybridImportState, o: Offline) {
  const differences: Record<string, number> = {};
  for (const d of withoutAPI(state).deviations) differences[d.kind] = (differences[d.kind] ?? 0) + 1;
  const { stats, findings } = o.source;
  return { source: "export and description", requests: 0, differences,
    description: { ...stats, undescribed: stats.undescribed.length, notExported: stats.notExported.length, rowsWithoutFile: o.source.rowsWithoutFile.size, notes: Object.fromEntries(findings.kinds.map((k) => [k.kind, k.count])) } };
}

// MARK: Befehle für das Sammeln

/** Export öffnen, ohne einen Ausgabeordner anzulegen; gepackte Teile liegen so lange in einem Wegwerf-Ordner. */
async function withExport<T>(zips: readonly string[], use: (index: NotionExportIndex) => Promise<T>): Promise<T> {
  const paths = zips.map((z) => { const p = resolve(z); if (!existsSync(p) || !statSync(p).isFile()) throw new RefusedError(`Export file not found: ${p}`); return p; });
  const dir = mkdtempSync(join(tmpdir(), "based-notion-export-"));
  let files: Awaited<ReturnType<typeof openExportFiles>> | undefined;
  try {
    const packed = packedPartBytes(paths, dir), free = freeBytes(dir);
    if (packed + 1024 ** 3 > free) throw new RefusedError(`Not enough disk space to unpack the export: ${formatBytes(packed)} needed, ${formatBytes(free)} free.`);
    files = await openExportFiles(paths, dir);
    return await use(openNotionExport(files.sources));
  } finally {
    files?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Kennungen auf die Standardausgabe (eine je Zeile, zum Weiterreichen), Zahlen daneben. */
export async function listDatabases(zips: readonly string[], out: (l: string) => void, note: (l: string) => void): Promise<void> {
  const { own, linked, blocks } = await withExport(zips, (index) => notionExportDatabases(index));
  const ids = [...new Set([...own, ...linked, ...blocks])].sort();
  for (const id of ids) out(id);
  note(`${ids.length} database containers in the export: ${own.length} look like databases of their own, ${linked.length} like linked databases${blocks.length > 0 ? `, ${blocks.length} are blocks of such a database` : ""} (judged by folders; the description decides).`);
}

/** `true`: die Datei ist vollständig genug für einen Import. Unbekannte Schlüssel sind ein Hinweis, kein Fehler. */
export async function checkDescribe(path: string, zips: readonly string[], out: (l: string) => void): Promise<boolean> {
  const text = readFileSync(readDescription(path).path, "utf8");
  const d = parseNotionDescription(text);
  const seen = inspectNotionDescription(d);
  out(`${d.databases.size} databases, ${d.sources.size} data sources, ${seen.views} views.`);
  const list = (title: string, items: readonly string[]) => { if (items.length > 0) out(`${title} (${items.length}):\n${some(items, 200)}`); };
  list("Problems", d.errors);
  list("Data sources that a relation or view points to, without a schema here", seen.missingSources);
  list("Databases that own a data source here, without a line of their own", seen.missingDatabases);
  list("Data sources with columns that have no line of their own (IDs made from names, formulas as fixed values)", seen.missingColumns.map((x) => `${x.source}: ${x.columns} column(s)${x.formulas > 0 ? `, ${x.formulas} of them formulas` : ""}`));
  // Diese Art nennt nur Schlüssel; Einzelheiten der übrigen können Titel enthalten.
  for (const k of seen.findings.kinds) if (k.kind === DESCRIPTION_FINDING.unknownKey) list(k.kind, k.details); else out(`${k.kind}: ${k.count}`);
  let complete = true;
  if (zips.length > 0 && d.errors.length === 0) {
    const { stats } = await withExport(zips, (index) => offlineNotionSource(index, parseNotionDescription(text)));
    list("Databases in the export without a line here", stats.undescribed);
    list("Databases here that are not in the export", stats.notExported);
    complete = stats.undescribed.length === 0;
  }
  const good = d.errors.length === 0 && complete;
  out(good ? "The description can be used." : d.errors.length > 0 ? "Fix the problems above first." : "The description is incomplete: add the missing databases, or import without them on purpose.");
  return good;
}
