// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Vollimport in den Test-Workspace: prüfen (Ordner, Platz, Export), Hybrid-Import laufen lassen, Bericht und
// Bestand schreiben. Abbrechen (⌃C) hält sauber an; `resume` macht dort weiter. Mit einer Beschreibung der Datenbanken
// (`describe`) läuft derselbe Import ohne Token und ohne Netz.
import { DEFAULT_MAX_ASSET_BYTES, HybridNotionImport, NotionClient, formatBytes, hybridDiagnosticReport, openNotionExport, storeHybridTarget,
  type HybridImportOptions, type HybridImportReport, type HybridTarget, type NotionTransport } from "@based/core";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { takeInventory, type Inventory } from "./inventory.js";
import { OFFLINE_OPTIONS, offlineReport, offlineSummary, openDescription, openOffline, readDescription, type Offline } from "./offline.js";
import { RefusedError, checkOutput, type Marker, type SafetyContext } from "./safety.js";
import { DiskAssets, FileHybridState, freeBytes, openStore, openTestWorkspace, writeJSON, writeText, type TestWorkspace } from "./test-workspace.js";
import { redactor } from "./token.js";
import { NOTION_API, ReadOnlyViolation, nodeTransport, patientTransport, readOnlyTransport } from "./transport.js";
import { openExportFiles, packedPartBytes } from "./zip-files.js";

/** So viel bleibt auf der Platte immer frei: davor startet kein Lauf, darunter hält ein laufender an. */
export const RESERVE_BYTES = 5 * 1024 ** 3;
export const STOP_BYTES = 2 * 1024 ** 3;
/** Datenbank je Byte HTML (gemessen 3,6 an der erfundenen Welt mit 20 000 Seiten, aufgerundet). */
const DB_PER_HTML = 5;

export interface RunOptions {
  zips: string[];
  out: string;
  resume?: boolean;
  /** Nur prüfen: Ordner, Platz, Export und Token. Es wird nichts angelegt. */
  check?: boolean;
  /** Fehlt nur beim Import mit einer Beschreibung. */
  token?: string;
  /** Beschreibung der Datenbanken statt der API: kein Token, keine Anfrage. Beim Fortsetzen kennt der Ordner sie. */
  describe?: string;
  apiBase?: string;
  requestsPerSecond?: number;
  signal?: AbortSignal;
  log?: (line: string) => void;
  /** Tests: Transport statt `fetch`, freier Platz, Ort der echten Daten. */
  transport?: NotionTransport;
  free?: (dir: string) => number;
  safety?: SafetyContext;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Tests: nach so vielen Schreibschritten aus dem ZIP anhalten. */
  stopAfterBatches?: number;
  zipBatch?: number;
}

export interface RunResult {
  status: "checked" | "done" | "paused";
  dir: string;
  report?: HybridImportReport;
  inventory?: Inventory;
  /** Warum angehalten wurde. */
  reason?: string;
}

const zipFiles = (paths: string[]): Marker["zips"] => paths.map((p) => {
  const path = resolve(p);
  if (!existsSync(path) || !statSync(path).isFile()) throw new RefusedError(`Export file not found: ${path}`);
  return { path, size: statSync(path).size };
});

/** Fortsetzen braucht dieselben Export-Dateien; ein anderer Export mischte zwei Stände. */
function resumeZips(marker: Marker, given: string[]): Marker["zips"] {
  const zips = zipFiles(given.length > 0 ? given : marker.zips.map((z) => z.path));
  const sizes = (l: Marker["zips"]) => l.map((z) => z.size).sort((a, b) => a - b).join();
  if (sizes(zips) !== sizes(marker.zips)) throw new RefusedError("These are not the export files this test import was started with. Use the same files, or a new output folder.");
  return zips;
}

/** Beim Fortsetzen bleibt es bei dem Weg, auf dem der Lauf begann: API und Beschreibung nennen Spalten verschieden. */
function descriptionFor(marker: Marker | undefined, o: RunOptions): Marker["describe"] {
  if (marker && !marker.describe && o.describe !== undefined) throw new RefusedError("This test import was started with a Notion token. Continue it without --describe, or use a new output folder.");
  const path = o.describe ?? marker?.describe?.path;
  if (path === undefined) return undefined;
  const now = readDescription(path);
  if (marker?.describe && marker.describe.sha256 !== now.sha256) throw new RefusedError("This is not the description file this test import was started with. Use the same file, or a new output folder.");
  return now;
}

const existing = (dir: string): string => (existsSync(dir) ? dir : existing(dirname(dir)));
const folderBytes = (dir: string) => (existsSync(dir) ? readdirSync(dir).reduce((n, f) => n + statSync(join(dir, f)).size, 0) : 0);
const fileBytes = (p: string) => (existsSync(p) ? statSync(p).size : 0);
const isText = (p: string) => /\.(html?|csv)$/i.test(p);

export async function runImport(o: RunOptions): Promise<RunResult> {
  const clean = o.token === undefined ? (t: string) => t : redactor(o.token);
  const log = (line: string) => o.log?.(clean(line));
  const free = o.free ?? freeBytes;
  const base = o.apiBase ?? NOTION_API;
  // Alles, was scheitern kann, ohne etwas anzulegen, kommt zuerst.
  const { dir, marker } = checkOutput(o.out, o.resume === true, o.safety);
  const zips = marker ? resumeZips(marker, o.zips) : zipFiles(o.zips);
  if (zips.length === 0) throw new RefusedError("Pass at least one export ZIP.");
  const described = descriptionFor(marker, o);
  const description = described ? openDescription(described.path) : undefined;
  if (!description && o.token === undefined) throw new RefusedError("No Notion token given.");
  const partsDir = join(dir, "parts");
  const room = (need: number, what: string) => {
    const have = free(existing(dir));
    log(`Disk: ${formatBytes(have)} free, about ${formatBytes(need)} needed for ${what}, ${formatBytes(RESERVE_BYTES)} kept free.`);
    if (have < need + RESERVE_BYTES) throw new RefusedError(`Not enough disk space: ${formatBytes(have)} free, ${formatBytes(need + RESERVE_BYTES)} needed. Files from Notion that aren't in the export come on top.`);
  };
  const packed = packedPartBytes(zips.map((z) => z.path), partsDir);
  if (packed > 0) room(packed, "unpacking the parts of the export");

  const guard = readOnlyTransport(patientTransport(o.transport ?? nodeTransport(base, DEFAULT_MAX_ASSET_BYTES), base,
    { ...(o.sleep ? { sleep: o.sleep } : {}), onWait: (s, why) => log(`Notion: ${why}, trying again in ${s} s.`) }), base);
  const abort = new AbortController();
  const stop = () => abort.abort();
  if (o.signal?.aborted) stop(); else o.signal?.addEventListener("abort", stop, { once: true });
  // Mit Beschreibung ist dieser Client nie in Gebrauch: `offline` bringt einen eigenen mit, der nur aus dem Export liest.
  const online = description ? undefined : new NotionClient(o.token!, guard, { baseURL: base, requestsPerSecond: o.requestsPerSecond ?? 3, signal: abort.signal, ...(o.sleep ? { sleep: o.sleep } : {}) });

  if (description) log(`Description: ${description.databases.size} databases, ${description.sources.size} data sources. No token is used and nothing is requested from Notion.`);
  if (o.check) {
    if (online) {
      await online.get("users/me");
      log("Token: accepted by Notion.");
    }
    if (packed > 0) { log("Export: parts are compressed; they are unpacked when the import starts."); return { status: "checked", dir }; }
  }

  // Der Ordner entsteht erst, wenn der Export lesbar ist und passt (außer seine Teile müssen dorthin entpackt werden).
  const create = () => openTestWorkspace(o.out, marker ? undefined : zips, o.safety, described);
  let ws: TestWorkspace | undefined = packed > 0 ? create() : undefined;
  let files: Awaited<ReturnType<typeof openExportFiles>> | undefined;
  try {
    if (packed > 0) log("Export: unpacking the inner ZIP files once…");
    files = await openExportFiles(zips.map((z) => z.path), partsDir);
    const index = openNotionExport(files.sources, { isCancelled: () => abort.signal.aborted });
    let text = 0, attached = 0;
    for (const p of index.files.walk("")) { const n = index.files.size(p) ?? 0; if (isText(p)) text += n; else attached += n; }
    log(`Export: ${index.htmlCount} pages, ${formatBytes(attached)} of files, ${index.skipped.length} entries skipped.`);
    room(Math.max(0, attached + text * DB_PER_HTML - folderBytes(join(dir, "assets")) - fileBytes(join(dir, "workspace.sqlite"))), "the import");
    let offline: Offline | undefined;
    if (description) {
      try { offline = await openOffline(index, description, abort.signal, log); } catch (e) {
        if (!abort.signal.aborted) throw e;
        if (!ws && !marker) throw new Error("Stopped before anything was created.");
        return { status: "paused", dir, reason: "Stopped while reading the export." };
      }
    }
    if (o.check) return { status: "checked", dir };
    ws ??= create();
    const client = offline?.client ?? online!;
    return await importInto(ws, index, { ...o, free }, { client, offline, guard, abort, log, clean, zipName: zips.map((z) => z.path.split("/").pop()).join(", ") });
  } finally {
    files?.close();
    ws?.release();
    o.signal?.removeEventListener("abort", stop);
  }
}

interface Wiring { client: NotionClient; offline: Offline | undefined; guard: { violations: string[] }; abort: AbortController; log: (l: string) => void; clean: (t: string) => string; zipName: string }

async function importInto(ws: TestWorkspace, index: ReturnType<typeof openNotionExport>, o: RunOptions & { free: (dir: string) => number }, w: Wiring): Promise<RunResult> {
  const { client, offline, guard, abort, log, clean } = w;
  const requests = () => (offline ? "" : `, ${client.requestCount} requests`);
  const modeOptions: HybridImportOptions = offline ? OFFLINE_OPTIONS : {};
  let reason: string | undefined;
  const pause = (why: string) => { reason ??= why; abort.abort(); };
  let sinceCheck = 0;
  const watchSpace = (bytes: number) => {
    sinceCheck += bytes;
    if (sinceCheck < 64 * 1024 ** 2) return;
    sinceCheck = 0;
    if (o.free(ws.dir) < STOP_BYTES) pause(`Less than ${formatBytes(STOP_BYTES)} of disk space left.`);
  };
  const disk = new DiskAssets(ws.paths.assets, watchSpace);
  const { store, close } = openStore(ws);
  try {
    const state = new FileHybridState(ws.paths.state);
    const inner = storeHybridTarget(store, state);
    // Nichts übernehmen, was auf eine nicht geschriebene Datei zeigt; ein Schreibfehler des Stores hält den Lauf an.
    const sound = async <T,>(write: () => Promise<T>): Promise<T> => {
      if (disk.error) throw disk.error;
      const r = await write();
      if (store.writeFailure) throw new Error(`The test workspace couldn't be saved: ${store.writeFailure.message}`);
      watchSpace(4 * 1024 ** 2);
      return r;
    };
    const target: HybridTarget = { ...inner, commitStructure: (x) => sound(() => inner.commitStructure(x)), commitContent: (b) => sound(() => inner.commitContent(b)) };
    let batches = 0;
    const job = new HybridNotionImport(client, index, target, disk.limited(DEFAULT_MAX_ASSET_BYTES), {
      ...modeOptions, zipName: w.zipName, apiConcurrency: 6, spill: disk.spill, isCancelled: () => abort.signal.aborted, ...(o.zipBatch !== undefined ? { zipBatch: o.zipBatch } : {}),
      yield: () => {
        batches += 1;
        if (o.stopAfterBatches !== undefined && batches >= o.stopAfterBatches) pause("Stopped by the test.");
        // Dem API-Weg Luft lassen: der ZIP-Weg rechnet sonst ohne Pause.
        return new Promise<void>((done) => setTimeout(done, 0));
      },
    });
    let last = 0, phase = "", started = 0, first = 0;
    job.onProgress = (p) => {
      const now = Date.now();
      if (p.phase !== phase) { phase = p.phase; started = now; first = p.done; last = 0; }
      if (now - last < 5000 && p.fraction < 1) return;
      last = now;
      // Nur Zahlen, keine Seitentitel: diese Ausgabe landet leicht in fremden Protokollen.
      const rate = (p.done - first) / Math.max(1, (now - started) / 1000);
      const left = p.phase === "content" && rate > 0 ? `, about ${Math.ceil((p.total - p.done) / rate / 60)} min left` : "";
      log(p.phase === "content" ? `Content: ${p.done} of ${p.total} pages${left}${requests()}.` : `Structure: ${Math.round(p.fraction * 100)} %${requests()}.`);
    };
    let report: HybridImportReport;
    try {
      report = await job.run(o.resume ? "resume" : "full");
    } catch (e) {
      const s = state.load();
      if (s) writeText(ws.paths.report, clean(`${hybridDiagnosticReport(s)}\nError: ${message(e)}${client.lastFailure ? `\nLast failed request: ${client.lastFailure}` : ""}\n`));
      throw e;
    }
    if (guard.violations.length > 0) throw new ReadOnlyViolation(guard.violations.join(", "));
    writeText(ws.paths.report, clean((offline ? offlineReport(report.state, report.remaining, offline) : hybridDiagnosticReport(report.state, report.remaining)) + "\n"));
    const inventory = takeInventory(store, (id, size) => { const p = join(ws.paths.assets, id); return existsSync(p) && (size === undefined || statSync(p).size === size); });
    writeJSON(ws.paths.inventory, { ...inventory, import: { ...importSummary(report), ...(offline ? offlineSummary(report.state, offline) : {}) } });
    const done = report.state.phase === "done";
    if (done) rmSync(ws.paths.parts, { recursive: true, force: true });
    log(`${done ? "Done" : "Paused"}: ${inventory.pages.total} pages, ${inventory.databases.total} databases, ${inventory.rows.total} rows, ${report.remaining} pages still waiting for content.`);
    log(`Report: ${ws.paths.report}\nInventory: ${ws.paths.inventory}`);
    return { status: done ? "done" : "paused", dir: ws.dir, report, inventory, ...(done ? {} : { reason: reason ?? "Stopped before the end." }) };
  } finally {
    // Der jeweils andere Weg (ZIP oder API) hält an der nächsten Prüfung an, bevor die Datei zugeht.
    abort.abort();
    await new Promise<void>((done) => setTimeout(done, 100));
    close();
  }
}

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Was der Import selbst gemeldet hat, als Zahlen neben dem Bestand. */
function importSummary(r: HybridImportReport) {
  const differences: Record<string, number> = {};
  for (const d of r.state.deviations) differences[d.kind] = (differences[d.kind] ?? 0) + 1;
  return {
    phase: r.state.phase, startedAt: r.state.startedAt, finishedAt: r.state.finishedAt ?? null, requests: r.state.requests,
    /** So viel meldete die Notion-API (ohne Seiten, die nur im Export stehen). */
    notion: { pages: r.state.totals.pages, rows: r.state.totals.rows, databases: r.state.totals.databases },
    content: r.state.done, remaining: r.remaining, differences,
    fileWarnings: r.state.warnings.filter((w) => /^(Missing file|Skipped “|Couldn't copy file|File )/.test(w)).length,
    warnings: r.state.warnings.length,
  };
}
