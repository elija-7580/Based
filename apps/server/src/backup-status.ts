// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Stand der Sicherungen für die App (docs/server.md „Sicherungen: Stand in der App“). Bisher stand ein Fehlschlag nur im
// Log. Zwei Quellen:
// - `folder`: die Sicherung dieses Servers in einen Ordner (backups.ts). Der letzte Stand steht in einer Tabelle, damit
//   er einen Neustart übersteht.
// - `service`: der Backup-Dienst aus docker-compose (deploy/backup.sh). Er schreibt nach jedem Lauf zwei kleine Dateien
//   in einen eigenen Ordner; der Server liest sie nur.
// Gründe sind feste Wörter: Pfade und Fehlertexte bleiben im Log.
import { open } from "node:fs/promises";
import { join } from "node:path";
import type { SqlDatabase } from "@based/sync";
import type { Logger } from "./log.js";
import { error, type Caller, type Router } from "./router.js";

export const BACKUP_REASONS = ["disk_full", "folder_missing", "not_allowed", "workspace", "text", "files", "setup", "other"] as const;
export type BackupReason = (typeof BACKUP_REASONS)[number];
export type BackupSource = "folder" | "service";
/** `waiting`: es gab noch keine und auch noch keinen Grund zur Sorge. */
export type BackupState = "ok" | "waiting" | "failed" | "overdue";
export interface BackupReport { source: BackupSource; state: BackupState; lastSuccessAt?: number; ageMs?: number; checked?: boolean; lastFailureAt?: number; reason?: BackupReason }

/** Gesichert wird stündlich oder täglich: nach zwei Tagen ohne gute Sicherung stimmt etwas nicht. */
export const BACKUP_OVERDUE_MS = 2 * 86_400_000;

interface Row { since: number; okAt?: number; checked?: boolean; failedAt?: number; reason?: BackupReason }

const isReason = (v: string): v is BackupReason => (BACKUP_REASONS as readonly string[]).includes(v);

export function reasonOf(e: unknown): BackupReason {
  const code = (e as { code?: unknown } | null | undefined)?.code;
  if (code === "ENOSPC" || code === "EDQUOT") return "disk_full";
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return "not_allowed";
  if (code === "ENOENT" || code === "ENOTDIR" || code === "ENODEV" || (e instanceof Error && e.message.startsWith("The backup folder isn't available"))) return "folder_missing";
  return "other";
}

/** Anfang einer kleinen Datei; fehlt sie oder ist sie nicht lesbar: `undefined`. */
async function head(path: string): Promise<string | undefined> {
  try {
    const f = await open(path, "r");
    try {
      const b = Buffer.alloc(64);
      return b.toString("utf8", 0, (await f.read(b, 0, b.length, 0)).bytesRead);
    } finally { await f.close(); }
  } catch { return undefined; }
}

export class BackupStatus {
  private readonly rows = new Map<BackupSource, Row>();

  constructor(private readonly db: SqlDatabase, private readonly o: { folder: boolean; serviceDir?: string | undefined; now?: (() => number) | undefined; log?: Logger | undefined }) {
    const sources: BackupSource[] = [...(o.folder ? ["folder" as const] : []), ...(o.serviceDir ? ["service" as const] : [])];
    if (!sources.length) return;
    try {
      db.exec("CREATE TABLE IF NOT EXISTS backup_status (source TEXT PRIMARY KEY, since REAL NOT NULL, ok_at REAL, checked INTEGER, failed_at REAL, reason TEXT)");
      for (const r of db.all("SELECT * FROM backup_status")) {
        const reason = String(r.reason ?? "");
        this.rows.set(r.source as BackupSource, {
          since: Number(r.since), ...(r.ok_at == null ? {} : { okAt: Number(r.ok_at), checked: r.checked === 1 }),
          ...(r.failed_at == null ? {} : { failedAt: Number(r.failed_at), reason: isReason(reason) ? reason : "other" as const }),
        });
      }
    } catch { /* schreibgeschützte Datei: es gilt, was dieser Lauf sieht */ }
    // Ab hier zählen die zwei Tage, wenn noch nie etwas gesichert wurde.
    for (const s of sources) if (!this.rows.has(s)) this.save(s, { since: this.now() });
  }

  private now() { return (this.o.now ?? Date.now)(); }

  private save(source: BackupSource, row: Row) {
    this.rows.set(source, row);
    try {
      this.db.run("INSERT OR REPLACE INTO backup_status(source, since, ok_at, checked, failed_at, reason) VALUES(?, ?, ?, ?, ?, ?)",
        [source, row.since, row.okAt ?? null, row.checked === undefined ? null : row.checked ? 1 : 0, row.failedAt ?? null, row.reason ?? null]);
    } catch (e) { this.o.log?.warning("backup status not saved", { error: e instanceof Error ? e.name : "unknown" }); }
  }

  /** Nach jedem Lauf der Ordner-Sicherung (backups.ts); „nichts geändert“ zählt als gesichert. */
  readonly folderResult = (failure?: { error: unknown }) => {
    const { since, okAt, checked, failedAt, reason } = this.rows.get("folder") ?? { since: this.now() };
    if (failure) this.save("folder", { since, ...(okAt === undefined ? {} : { okAt, checked: checked === true }), failedAt: this.now(), reason: reasonOf(failure.error) });
    // Der Ordner-Stand wird beim Wiederherstellen geprüft, nicht beim Schreiben.
    else this.save("folder", { since, okAt: this.now(), checked: false, ...(failedAt === undefined ? {} : { failedAt, reason: reason ?? "other" }) });
  };

  /** `ok`: „<Sekunden> checked“, `failed`: „<Sekunden> <Grund>“ (deploy/backup.sh). */
  private async service(dir: string): Promise<Row> {
    const [ok, failed] = await Promise.all([head(join(dir, "ok")), head(join(dir, "failed"))]);
    const o = /^(\d{9,11})(?: (checked))?\s*$/.exec(ok ?? ""), f = /^(\d{9,11}) ([a-z_]+)\s*$/.exec(failed ?? "");
    return {
      since: this.rows.get("service")?.since ?? this.now(),
      ...(o ? { okAt: Number(o[1]) * 1000, checked: o[2] !== undefined } : {}),
      ...(f ? { failedAt: Number(f[1]) * 1000, reason: isReason(f[2]!) ? f[2] : "other" as const } : {}),
    };
  }

  private report(source: BackupSource, r: Row): BackupReport {
    const now = this.now();
    const state = r.failedAt !== undefined && r.failedAt > (r.okAt ?? -Infinity) ? "failed"
      : now - (r.okAt ?? r.since) > BACKUP_OVERDUE_MS ? "overdue" : r.okAt === undefined ? "waiting" : "ok";
    return {
      source, state,
      ...(r.okAt === undefined ? {} : { lastSuccessAt: r.okAt, ageMs: Math.max(0, now - r.okAt), checked: r.checked === true }),
      ...(r.failedAt === undefined ? {} : { lastFailureAt: r.failedAt, reason: r.reason ?? "other" }),
    };
  }

  /** Leer: dieser Server weiß von keiner Sicherung. */
  async reports(): Promise<BackupReport[]> {
    const folder = this.o.folder ? this.rows.get("folder") : undefined;
    return [
      ...(folder ? [this.report("folder", folder)] : []),
      ...(this.o.serviceDir ? [this.report("service", await this.service(this.o.serviceDir))] : []),
    ];
  }
}

export function registerBackupStatus(router: Router, status: BackupStatus, manage: (caller: Caller<unknown> | undefined) => boolean) {
  router.add("GET", "/backup-status/v1", async ({ caller }) => {
    if (!manage(caller)) return error("Only the owner or an admin can see the backup status", 403);
    return { status: 200, json: { backups: await status.reports() }, headers: { "Cache-Control": "no-store" } };
  });
}
