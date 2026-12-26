// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { afterEach, describe, expect, it, vi } from "vitest";
import { backupText, readBackupStatus } from "./backupStatus.js";

const HOUR = 3_600_000;
const now = new Date(2026, 11, 26, 12).getTime();
const server = { url: "https://based.example.org", token: "t" };
afterEach(() => vi.unstubAllGlobals());

describe("backup status", () => {
  it("is one calm line while backups work", () => {
    expect(backupText({ source: "service", state: "ok", ageMs: 3 * HOUR, checked: true }, now)).toEqual({ text: "Last good backup 3 h ago, copy checked." });
    expect(backupText({ source: "folder", state: "ok", ageMs: 20_000, checked: false }, now)).toEqual({ text: "Last good backup just now." });
    expect(backupText({ source: "folder", state: "ok", ageMs: 24 * HOUR }, now)).toEqual({ text: "Last good backup yesterday." });
    expect(backupText({ source: "service", state: "waiting" }, now)).toEqual({ text: "The first backup has not finished yet." });
  });

  it("says what is wrong and what to do", () => {
    expect(backupText({ source: "service", state: "failed", ageMs: 72 * HOUR, reason: "disk_full" }, now)).toEqual({ problem: "Last backup failed", text: "Last good backup on 23 Dec. The disk is full. Check the backup on the server." });
    expect(backupText({ source: "service", state: "failed", reason: "brand_new" }, now).text).toBe("There is no good backup yet. The server log says why. Check the backup on the server.");
    expect(backupText({ source: "service", state: "overdue", ageMs: 72 * HOUR }, now).problem).toBe("Backup overdue");
    expect(backupText({ source: "service", state: "overdue" }, now).text).toContain("no backup for more than two days");
  });

  it("shows nothing for older servers and other devices, and skips what it does not know", async () => {
    const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
    answer(404, {});
    expect(await readBackupStatus(server)).toBeUndefined();
    answer(200, { backups: [null, { source: "x", state: "new" }, { source: "service", state: "ok", ageMs: 5, checked: true }] });
    expect(await readBackupStatus(server)).toEqual([{ source: "service", state: "ok", ageMs: 5, checked: true }]);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await readBackupStatus(server)).toBeUndefined();
  });
});
