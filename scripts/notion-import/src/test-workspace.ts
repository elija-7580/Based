// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Test-Workspace: ein Ordner mit eigener SQLite-Datei, Dateien und Import-Stand. Er hat keine Verbindung zu einem
// Server oder Sync-Ordner; geöffnet wird nur, was dieser Import selbst angelegt hat.
import { LimitedAssetSink, mimeFor, renameWorkspace, type AssetSink, type HybridImportState, type HybridStateStore, type LazyAsset, type WorkspaceStore } from "@based/core";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { MARKER, RefusedError, checkOutput, newMarker, type Marker, type SafetyContext } from "./safety.js";

export const WORKSPACE_NAME = "Notion test import";

export interface TestWorkspace {
  dir: string;
  marker: Marker;
  paths: { db: string; assets: string; parts: string; state: string; report: string; inventory: string };
  /** Schloss des Ordners freigeben. */
  release(): void;
}

const write = (path: string, text: string) => { writeFileSync(path + ".tmp", text, { mode: 0o600 }); renameSync(path + ".tmp", path); };
export const writeJSON = (path: string, v: unknown) => write(path, JSON.stringify(v, null, 2) + "\n");
export const writeText = write;

const running = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

/** Ein Lauf je Ordner. Ein Schloss, dessen Prozess nicht mehr lebt, gilt nicht. */
function lock(dir: string): () => void {
  const file = join(dir, "lock");
  for (let attempt = 0; ; attempt++) {
    try { writeFileSync(file, String(process.pid), { flag: "wx", mode: 0o600 }); break; } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || attempt > 0) throw e;
      const pid = Number(readFileSync(file, "utf8"));
      if (Number.isInteger(pid) && pid > 0 && running(pid)) throw new RefusedError(`Another run (process ${pid}) is using ${dir}.`);
      rmSync(file, { force: true });
    }
  }
  return () => rmSync(file, { force: true });
}

/** Neuer Ordner (mit den Export-Dateien) oder ein vorhandener Test-Import. */
export function openTestWorkspace(out: string, zips: Marker["zips"] | undefined, ctx?: SafetyContext, describe?: Marker["describe"]): TestWorkspace {
  const checked = checkOutput(out, zips === undefined, ctx);
  const dir = checked.dir;
  if (zips !== undefined) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700); // private Inhalte, nur für diesen Nutzer
    writeJSON(join(dir, MARKER), newMarker(zips, describe));
  }
  const release = lock(dir);
  const at = (n: string) => join(dir, n);
  const paths = { db: at("workspace.sqlite"), assets: at("assets"), parts: at("parts"), state: at("import-state.json"), report: at("report.txt"), inventory: at("inventory.json") };
  mkdirSync(paths.assets, { recursive: true, mode: 0o700 });
  return { dir, marker: checked.marker ?? newMarker(zips ?? [], describe), paths, release };
}

export function openStore(ws: TestWorkspace): { store: WorkspaceStore; close(): void } {
  const db = openNodeDatabase(ws.paths.db);
  try {
    const { store } = openWorkspace(db);
    renameWorkspace(store, WORKSPACE_NAME);
    return { store, close: () => db.close() };
  } catch (e) { db.close(); throw e; }
}

/** Import-Stand als Datei; geschrieben wird erst daneben, dann getauscht – ein Abbruch hinterlässt nie einen halben Stand. */
export class FileHybridState implements HybridStateStore {
  constructor(private readonly path: string) {}
  load(): HybridImportState | undefined { return existsSync(this.path) ? (JSON.parse(readFileSync(this.path, "utf8")) as HybridImportState) : undefined; }
  save(s: HybridImportState) { writeJSON(this.path, s); }
}

/** Dateien auf der Platte, Name = SHA-256 (wie im Asset-Speicher der App): dieselbe Datei liegt nur einmal da. */
export class DiskAssets implements AssetSink {
  /** Schreibfehler. Der Import darf dann nichts mehr übernehmen, was auf die Datei zeigt. */
  error: Error | undefined;
  files = 0;
  bytes = 0;
  constructor(private readonly dir: string, private readonly onWrite: (bytes: number) => void = () => undefined) {}

  store(data: Uint8Array): string {
    const hash = createHash("sha256").update(data).digest("hex");
    const path = join(this.dir, hash);
    try {
      if (existsSync(path) && statSync(path).size === data.length) return hash;
      writeFileSync(path + ".tmp", data, { mode: 0o600 });
      renameSync(path + ".tmp", path);
    } catch (e) { this.error ??= e instanceof Error ? e : new Error(String(e)); throw e; }
    this.files += 1;
    this.bytes += data.length;
    this.onWrite(data.length);
    return hash;
  }
  importData(data: Uint8Array, name: string, mime: string | undefined) {
    const n = name === "" ? "file" : name;
    const m = mime ?? mimeFor(extname(n).slice(1).toLowerCase());
    return { id: this.store(data), name: n, size: data.length, ...(m !== undefined ? { mime: m } : {}) };
  }
  /** Größe zuerst (der Sammler lehnt zu große Dateien ab, ohne sie zu lesen). */
  importLazy(file: LazyAsset, name: string, mime: string | undefined) {
    const data = file.load();
    if (data === undefined) throw new Error("unreadable");
    return this.importData(data, name, mime);
  }
  /** Heruntergeladene Datei sofort ablegen statt im Speicher halten. */
  readonly spill = (data: Uint8Array): LazyAsset => {
    const path = join(this.dir, this.store(data));
    return { size: data.length, load: () => new Uint8Array(readFileSync(path)) };
  };
  limited(maxBytes: number) { return new LimitedAssetSink(this, maxBytes); }
}

export function freeBytes(dir: string): number {
  const s = statfsSync(dir);
  return s.bavail * s.bsize;
}
