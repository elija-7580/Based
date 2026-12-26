// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openNodeDatabase } from "@based/sync/node";
import { BackupStatus, reasonOf } from "../src/backup-status.js";
import { get, post, startApp } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

const HOUR = 3_600_000, DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 20, 3);
const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });
const folder = () => { const d = mkdtempSync(join(tmpdir(), "based-backup-status-")); cleanup.push(() => rmSync(d, { recursive: true, force: true })); return d; };

describe("backup status", () => {
  it("goes from waiting to ok, overdue and failed, and survives a restart", async () => {
    const db = openNodeDatabase(":memory:");
    let now = T0;
    const open = () => new BackupStatus(db, { folder: true, now: () => now });
    let s = open();
    expect(await s.reports()).toEqual([{ source: "folder", state: "waiting" }]);
    s.folderResult();
    now += 3 * HOUR;
    expect(await s.reports()).toEqual([{ source: "folder", state: "ok", lastSuccessAt: T0, ageMs: 3 * HOUR, checked: false }]);
    now = T0 + 2 * DAY + 1;
    s = open();
    expect((await s.reports())[0]).toMatchObject({ state: "overdue", lastSuccessAt: T0 });
    s.folderResult({ error: Object.assign(new Error("ENOSPC: no space left, write '/home/someone/secret'"), { code: "ENOSPC" }) });
    s = open();
    const failed = (await s.reports())[0]!;
    expect(failed).toMatchObject({ state: "failed", lastSuccessAt: T0, lastFailureAt: now, reason: "disk_full" });
    expect(JSON.stringify(failed)).not.toContain("secret");
    // Der nächste gute Lauf beendet die Warnung; der letzte Fehlschlag bleibt nachlesbar.
    now += HOUR;
    s.folderResult();
    expect((await s.reports())[0]).toMatchObject({ state: "ok", lastSuccessAt: now, reason: "disk_full" });
  });

  it("is overdue when nothing was ever backed up for two days, also across restarts", async () => {
    const db = openNodeDatabase(":memory:");
    let now = T0;
    const open = () => new BackupStatus(db, { folder: false, serviceDir: "/nonexistent-status", now: () => now });
    expect(await open().reports()).toEqual([{ source: "service", state: "waiting" }]);
    now += 2 * DAY + 1;
    expect(await open().reports()).toEqual([{ source: "service", state: "overdue" }]);
  });

  it("reads what the backup service reports, and nothing else", async () => {
    const dir = folder();
    const s = new BackupStatus(openNodeDatabase(":memory:"), { folder: false, serviceDir: dir, now: () => T0 + HOUR });
    writeFileSync(join(dir, "ok"), `${T0 / 1000} checked\n`);
    expect(await s.reports()).toEqual([{ source: "service", state: "ok", lastSuccessAt: T0, ageMs: HOUR, checked: true }]);
    writeFileSync(join(dir, "failed"), `${T0 / 1000 + 60} files\n`);
    expect((await s.reports())[0]).toMatchObject({ state: "failed", reason: "files" });
    writeFileSync(join(dir, "failed"), `${T0 / 1000 + 60} something_new\n`);
    expect((await s.reports())[0]).toMatchObject({ state: "failed", reason: "other" });
    writeFileSync(join(dir, "failed"), "/data/based.sqlite: disk I/O error");
    expect((await s.reports())[0]).toMatchObject({ state: "ok" });
    rmSync(join(dir, "failed"));
    mkdirSync(join(dir, "failed"));
    expect((await s.reports())[0]).toMatchObject({ state: "ok" });
  });

  it("names reasons without paths", () => {
    expect([{ code: "EACCES" }, { code: "ENOENT" }, new Error("The backup folder isn't available: /Volumes/X. …"), new Error("anything"), undefined].map(reasonOf))
      .toEqual(["not_allowed", "folder_missing", "folder_missing", "other", "other"]);
  });

  it("follows the server's own backups and answers only the owner and admins", async () => {
    const dir = join(folder(), "gone");
    const app = await startApp({ scheduleEvery: false, backupDir: dir, backupCreate: false, backupDelay: 0 });
    cleanup.push(() => app.close());
    const state = async () => ((await get(`${app.url}/backup-status/v1`)).body!.backups as { state: string; reason?: string }[])[0]!;
    await vi.waitFor(async () => expect(await state()).toMatchObject({ state: "failed", reason: "folder_missing" }));
    mkdirSync(dir);
    expect((await post(`${app.url}/backups`, {})).status).toBe(201);
    expect(await state()).toMatchObject({ state: "ok" });
    const text = JSON.stringify((await get(`${app.url}/backup-status/v1`)).body);
    expect(text).not.toContain(dir);
    // Ein nur gekoppeltes Gerät verwaltet nichts, ohne Anmeldung gibt es gar nichts.
    const paired = (await post(`${app.url}/devices`, { name: "Phone" })).body!.token as string;
    expect((await get(`${app.url}/backup-status/v1`, { Authorization: `Bearer ${paired}` })).status).toBe(403);
    expect((await get(`${app.url}/backup-status/v1`, {})).status).toBe(401);
  });

  it("says that it knows of no backup, and creates nothing for that", async () => {
    const db = openNodeDatabase(":memory:");
    const app = await startApp({ scheduleEvery: false, db });
    cleanup.push(() => app.close());
    expect((await get(`${app.url}/backup-status/v1`)).body).toEqual({ backups: [] });
    expect(db.all("SELECT 1 FROM sqlite_master WHERE name = 'backup_status'")).toEqual([]);
  });
});
