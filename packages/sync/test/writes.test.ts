// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createPage } from "@based/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openWorkspace, recoverWrites } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function setup(message = "database or disk is full") {
  const db = openNodeDatabase();
  const { store } = openWorkspace(db, { node: "a" });
  const real = db.run.bind(db);
  const disk = { full: true, probes: 0 };
  db.run = (sql, params) => {
    if (sql.includes("meta")) disk.probes += 1;
    if (disk.full) throw new Error(message);
    real(sql, params);
  };
  const seen: boolean[] = [];
  const writes = recoverWrites(store, (r) => seen.push(r));
  return { store, disk, seen, writes };
}

it("wird von selbst wieder beschreibbar, sobald Platz da ist", () => {
  const { store, disk, seen } = setup();
  createPage(store, { title: "verloren" });
  expect(store.isReadOnly).toBe(true);
  vi.advanceTimersByTime(3_000);
  expect(store.isReadOnly).toBe(true);
  disk.full = false;
  vi.advanceTimersByTime(5_000);
  expect(store.isReadOnly).toBe(false);
  expect(seen).toEqual([true, false]);
  expect(store.blocks.has(createPage(store, { title: "da" }))).toBe(true);
});

it("fragt immer seltener und hört nach stop() auf", () => {
  const { store, disk, writes } = setup();
  createPage(store, { title: "x" });
  const at = (ms: number) => { disk.probes = 0; vi.advanceTimersByTime(ms); return disk.probes; };
  expect(at(60_000)).toBeLessThanOrEqual(6);
  expect(at(60_000)).toBe(2);
  writes.stop();
  expect(at(600_000)).toBe(0);
});

it("eine beschädigte Datei wird nicht weiter beschrieben", () => {
  const { store, disk, writes } = setup("database disk image is malformed");
  createPage(store, { title: "x" });
  disk.full = false;
  disk.probes = 0;
  vi.advanceTimersByTime(600_000);
  expect(writes.check()).toBe(false);
  expect(disk.probes).toBe(0);
  expect(store.isReadOnly).toBe(true);
});
