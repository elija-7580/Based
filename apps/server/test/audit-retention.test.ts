// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { afterEach, describe, expect, it, vi } from "vitest";
import { openNodeDatabase } from "@based/sync/node";
import { AuditRetention, RETENTION_PAUSE_MS, RETENTION_SWEEP_MS } from "../src/audit-retention.js";
import { AuditLog } from "../src/audit.js";
import { get, post, startApp } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 10);
const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });

function log(start = T0) {
  const clock = { now: start };
  const db = openNodeDatabase(":memory:");
  const audit = new AuditLog(db, () => clock.now);
  const retention = new AuditRetention(db, audit, () => clock.now);
  const actions = () => audit.all().map((e) => e.action);
  const at = (t: number) => { const back = clock.now; clock.now = t; audit.add("sign_in"); clock.now = back; };
  return { clock, db, audit, retention, actions, at };
}

describe("activity log retention", () => {
  it("keeps everything until the owner chooses otherwise", () => {
    const { clock, retention, at, actions } = log();
    at(T0 - 4000 * DAY);
    clock.now += 4000 * DAY;
    expect([retention.years, retention.sweep()]).toEqual([0, 0]);
    expect(actions()).toEqual(["sign_in"]);
  });

  it("removes expired entries at once, records that, and stays append-only", () => {
    const { db, audit, retention, at, actions } = log();
    at(Date.UTC(2024, 5, 1));
    at(Date.UTC(2025, 0, 9));
    at(Date.UTC(2025, 0, 11));
    expect(retention.expired()).toEqual({ 1: 2, 2: 0, 5: 0 });
    expect(retention.set(1)).toBe(2);
    expect(actions()).toEqual(["sign_in", "log_retention_changed", "log_entries_removed"]);
    expect(audit.all().slice(1).map((e) => e.detail)).toEqual([{ from: 0, to: 1 }, { count: 2, before: "2025-01-10" }]);
    expect(() => db.run("DELETE FROM audit_log")).toThrow(/append-only/);
    expect(() => db.run("UPDATE audit_log SET action = 'x'")).toThrow(/append-only/);
    expect(db.all("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").map((r) => r.name)).toEqual(["audit_log_no_delete", "audit_log_no_update"]);
  });

  it("removes nothing when the entry about it can't be written", () => {
    const { audit, db, retention, at } = log();
    at(Date.UTC(2020, 0, 1));
    db.exec("CREATE TRIGGER full BEFORE INSERT ON audit_log WHEN NEW.action = 'log_entries_removed' BEGIN SELECT RAISE(ABORT, 'full'); END");
    expect(() => retention.set(1)).toThrow();
    expect([retention.years, audit.all().length]).toEqual([0, 1]);
    expect(() => db.run("DELETE FROM audit_log")).toThrow(/append-only/);
  });

  it("looks again once a week, and waits after a jump of the clock", () => {
    const { clock, audit, retention, at } = log();
    retention.set(1);
    at(T0 - 363 * DAY);
    clock.now += RETENTION_SWEEP_MS - 1;
    expect(retention.sweep()).toBe(0);
    clock.now += 1;
    expect(retention.sweep()).toBe(1);
    expect(audit.all().at(-1)).toMatchObject({ action: "log_entries_removed", actor: { kind: "server" } });
    // Die Uhr springt um zehn Jahre: erst eine Woche später zählt sie.
    const kept = audit.all().length;
    clock.now += 3650 * DAY;
    expect(3650 * DAY).toBeGreaterThan(RETENTION_PAUSE_MS);
    expect([retention.sweep(), audit.all().length]).toEqual([0, kept]);
    // Sie springt zurück: nichts ist verloren.
    clock.now -= 3650 * DAY;
    expect([retention.sweep(), audit.all().length]).toEqual([0, kept]);
    clock.now += RETENTION_SWEEP_MS;
    retention.sweep();
    expect(audit.all().length).toBeGreaterThanOrEqual(kept);
  });

  it("can only be changed by the owner, with the password; admins see it", async () => {
    const PASSWORD = "correct horse battery";
    const db = openNodeDatabase(":memory:");
    const app = await startApp({ scheduleEvery: false, db });
    cleanup.push(() => app.close());
    const url = `${app.url}/audit/v1/retention`;
    expect((await get(url)).body).toEqual({ years: 0, canChange: true, hasAccount: false });
    expect((await post(url, { years: 1, current: "x" })).status).toBe(409);
    await post(`${app.url}/account/v1/setup`, { login: "owner@example.org", password: PASSWORD });
    const code = (await post(`${app.url}/members/v1/invites`, { login: "mara@example.org", role: "admin" })).body!.code;
    const mara = { Authorization: `Bearer ${(await post(`${app.url}/members/v1/join`, { code, password: "another long passphrase", device: "Laptop" }, {})).body!.token as string}` };
    db.run("INSERT INTO audit_log(at, action, actor_kind, actor_label) VALUES(?, 'sign_in', 'owner', 'Old')", [Date.UTC(2015, 0, 1)]);

    expect((await get(url, mara)).body).toMatchObject({ years: 0, canChange: false });
    expect((await post(url, { years: 1, current: PASSWORD }, mara)).status).toBe(403);
    expect((await post(url, { years: 1 })).status).toBe(400);
    expect((await post(url, { years: 1, current: "not the password" })).status).toBe(401);
    expect((await post(url, { years: 3, current: PASSWORD })).status).toBe(400);
    expect((await get(`${url}?count=1`)).body).toMatchObject({ years: 0, expired: { 1: 1, 2: 1, 5: 1 } });
    expect((await post(url, { years: 5, current: PASSWORD })).body).toMatchObject({ years: 5, removed: 1 });
    const entries = (await get(`${app.url}/audit/v1?category=log`)).body!.entries as { action: string; actor: { label: string } }[];
    expect(entries.map((e) => e.action)).toEqual(["log_entries_removed", "log_retention_changed"]);
    expect(entries[0]!.actor.label).toBe("Server token");
    const paired = (await post(`${app.url}/devices`, { name: "Phone" })).body!.token as string;
    expect((await get(url, { Authorization: `Bearer ${paired}` })).status).toBe(403);
  });
});
