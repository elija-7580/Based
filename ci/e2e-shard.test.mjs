// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verteilung der Playwright-Specs auf die Browser-Jobs: kein Spec fällt weg, keiner läuft doppelt, die Matrix im Workflow
// deckt jeden Teil ab. Läuft in der CI (Job „static“) und in ci/typecheck/run-ts.sh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { measure, pattern, plan, specFiles } from "./e2e-shard.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const yml = readFileSync(join(here, "../.github/workflows/ci.yml"), "utf8");
const matrix = [...yml.matchAll(/\{ browser: (\w+), shard: (\d+), total: (\d+) \}/g)].map(([, browser, shard, total]) => ({ browser, shard: Number(shard), total: Number(total) }));

test("jeder Browser aus der Playwright-Konfiguration steht mit allen Teilen in der Matrix", () => {
  const config = readFileSync(join(here, "../apps/web/playwright.config.ts"), "utf8");
  const browsers = [...config.matchAll(/\{ name: "(\w+)", use: /g)].map((m) => m[1]);
  assert.deepEqual([...new Set(matrix.map((m) => m.browser))].sort(), browsers.sort());
  for (const browser of browsers) {
    const rows = matrix.filter((m) => m.browser === browser);
    assert.ok(rows.every((r) => r.total === rows.length), `${browser}: total passt nicht zur Zahl der Zeilen`);
    assert.deepEqual(rows.map((r) => r.shard).sort((a, b) => a - b), rows.map((_, i) => i + 1));
  }
});

test("die Jobs eines Browsers bekommen zusammen genau alle Specs, jeden einmal", () => {
  const all = specFiles();
  assert.ok(all.length > 250);
  for (const browser of new Set(matrix.map((m) => m.browser))) {
    const lists = matrix.filter((m) => m.browser === browser).map((m) =>
      execFileSync(process.execPath, [join(here, "e2e-shard.mjs"), browser, `${m.shard}/${m.total}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n"));
    assert.ok(lists.every((l) => l.length > 0 && l[0] !== ""));
    assert.deepEqual(lists.flat().sort(), all.map(pattern).sort());
  }
});

test("jedes Muster trifft genau seine Datei", () => {
  const all = specFiles();
  for (const file of all) assert.deepEqual(all.filter((f) => new RegExp(pattern(file), "gi").test(`/repo/apps/web/e2e/${f}`)), [file]);
});

test("ohne Messwert zählt ein Spec wie ein mittlerer und wird verteilt", () => {
  const jobs = plan(["a.spec.ts", "b.spec.ts", "c.spec.ts", "neu.spec.ts"], { "a.spec.ts": 100, "b.spec.ts": 40, "c.spec.ts": 10 }, 2);
  assert.deepEqual(jobs.map((j) => j.files), [["a.spec.ts"], ["b.spec.ts", "neu.spec.ts", "c.spec.ts"]]);
});

test("Messwerte aus dem Log: Summe je Datei, Median über die Läufe", () => {
  const log = (s) => `2026-12-25T16:49:20Z   ✓   12 [webkit] › e2e/home.spec.ts:35:1 › Leerzustand (Senden) @smoke (${s}s)\n2026-12-25T16:49:20Z   ✘   13 (retry #1) [webkit] › e2e/home.spec.ts:60:1 › Zweiter (500ms)\n2026-12-25T16:49:20Z   -   14 [webkit] › e2e/x.spec.ts:1:1 › übersprungen\n`;
  assert.deepEqual(measure([log("4.5"), log("9.5"), log("1.0")]), { webkit: { "home.spec.ts": 5 } });
});
