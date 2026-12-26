// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Geräte bleiben angemeldet, auch wenn sich „zuletzt gesehen“ gerade nicht speichern lässt (Platte voll).
import { openNodeDatabase } from "@based/sync/node";
import { expect, it } from "vitest";
import { OwnerDevices } from "../src/devices.js";

it("meldet ein Gerät an, ohne speichern zu können", () => {
  const db = openNodeDatabase(":memory:");
  const devices = new OwnerDevices(db);
  const { token, device } = devices.add("Phone");
  db.exec("CREATE TRIGGER full BEFORE UPDATE ON owner_devices BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
  expect(devices.check(token)?.id).toBe(device.id);
  expect(devices.touch(device.id)).toBe(true);
  db.close();
});

it("speichert „zuletzt gesehen“ auch, wenn ein Gerät ständig fragt", () => {
  let now = 1_800_000_000_000;
  const db = openNodeDatabase(":memory:"), devices = new OwnerDevices(db, () => now);
  const { token, device } = devices.add("Phone");
  for (let i = 0; i < 20; i++) { now += 30_000; if (i % 2) devices.check(token); else devices.touch(device.id); }
  expect(now - new OwnerDevices(db).list()[0]!.lastSeenAt!).toBeLessThanOrEqual(60_000);
  db.close();
});
