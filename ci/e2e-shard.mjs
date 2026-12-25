#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verteilt die Playwright-Specs nach gemessener Dauer auf die Browser-Jobs der CI. Playwrights eigenes --shard zählt nur
// Tests: am 25.12.2026 lief ein Job 13, ein anderer 22 Minuten, und der ganze Lauf wartet auf den längsten.
//   node ci/e2e-shard.mjs <browser> <i>/<n>        gibt die Specs dieses Jobs aus (Muster für `playwright test`)
//   node ci/e2e-shard.mjs --measure <log>...       schreibt ci/e2e-durations.json aus Job-Logs voller Läufe neu
// Jede Spec-Datei im Ordner gehört zu genau einem Job, auch eine neue ohne Messwert (ci/e2e-shard.test.mjs). Veraltete
// Messwerte machen die Jobs nur ungleich lang, es fällt nie ein Test weg.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const DURATIONS = join(here, "e2e-durations.json");

/** Alle Spec-Dateien unter apps/web/e2e, wie Playwright sie findet (testDir „e2e“). */
export function specFiles(dir = join(here, "../apps/web/e2e")) {
  return readdirSync(dir, { recursive: true }).map((f) => String(f).replaceAll("\\", "/")).filter((f) => /\.(spec|test)\.[cm]?[jt]sx?$/.test(f)).sort();
}

/** Längste zuerst, jede in den bisher kürzesten Job. `known`: Sekunden je Datei. */
export function plan(files, known, total) {
  const values = files.map((f) => known[f]).filter((v) => v !== undefined).sort((a, b) => a - b);
  const typical = values[values.length >> 1] ?? 30;
  const jobs = Array.from({ length: total }, () => ({ seconds: 0, files: [] }));
  const weighted = files.map((f) => [f, Math.max(1, known[f] ?? typical)]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  for (const [file, seconds] of weighted) {
    const job = jobs.reduce((least, j) => (j.seconds < least.seconds ? j : least));
    job.files.push(file);
    job.seconds += seconds;
  }
  return jobs;
}

/** Playwright liest jedes Argument als regulären Ausdruck auf den ganzen Pfad. */
export const pattern = (file) => `/e2e/${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;

/** Summe der Testzeiten je Browser und Datei aus Logs des Reporters „list“; über mehrere Läufe der Median. */
export function measure(logs) {
  const unit = { ms: 0.001, s: 1, m: 60 };
  const runs = {};
  for (const text of logs) {
    const sums = {};
    for (const m of text.matchAll(/(?:✓|✘)\s+\d+ (?:\(retry #\d+\) )?\[(\w+)\] › (?:e2e\/)?([^:\s]+):\d+:\d+ › .*? \(([\d.]+)(ms|s|m)\)\s*$/gm)) {
      const key = m[1] + " " + m[2];
      sums[key] = (sums[key] ?? 0) + Number(m[3]) * unit[m[4]];
    }
    for (const [key, s] of Object.entries(sums)) (runs[key] ??= []).push(s);
  }
  const out = {};
  for (const key of Object.keys(runs).sort()) {
    const [browser, file] = key.split(" ");
    const s = runs[key].sort((a, b) => a - b);
    (out[browser] ??= {})[file] = Math.round(s[s.length >> 1]);
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [first, ...rest] = process.argv.slice(2);
  if (first === "--measure" && rest.length > 0) {
    writeFileSync(DURATIONS, JSON.stringify(measure(rest.map((f) => readFileSync(f, "utf8"))), null, 1) + "\n");
  } else {
    const [, i, n] = /^(\d+)\/(\d+)$/.exec(rest[0] ?? "") ?? [];
    if (!first || !i || Number(i) < 1 || Number(i) > Number(n)) {
      console.error("usage: node ci/e2e-shard.mjs <browser> <i>/<n>  |  --measure <log>...");
      process.exit(2);
    }
    const job = plan(specFiles(), JSON.parse(readFileSync(DURATIONS, "utf8"))[first] ?? {}, Number(n))[Number(i) - 1];
    console.error(`${first} ${i}/${n}: ${job.files.length} Dateien, zuletzt zusammen ${Math.round(job.seconds)} s Testzeit`);
    console.log(job.files.map(pattern).join("\n"));
  }
}
