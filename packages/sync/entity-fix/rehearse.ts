// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Generalprobe an einer Kopie: lädt die Kopie einer Based-Datenbank in einen Server im Speicher und spielt
// plan → apply (3 Seiten) → apply → undo durch. Kein Netz. Vergleicht danach jeden Record.
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordKey, type WireRecord } from "@based/core";
import { openWorkspace } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "../test/fake-server.js";
import { run } from "./run.js";

const file = process.argv[2]!;
const tmp = mkdtempSync(join(tmpdir(), "entity-rehearsal-"));
try {
  const copy = join(tmp, "copy.sqlite");
  copyFileSync(file, copy);
  const src = openWorkspace(openNodeDatabase(copy), { lazy: false }).store;
  const s = new FakeServer({ propertyRecords: true });
  const recs = src.exportRecords();
  s.store.applyRemote(recs);
  const snap = () => new Map(s.store.exportRecords().map((r: WireRecord) => { const { stamp: _s, ...d } = r.data as { stamp?: unknown }; return [recordKey(r), JSON.stringify(d)] as const; }));
  const diff = (a: Map<string, string>, b: Map<string, string>) => [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k));
  const before = snap();
  console.log(`rehearsal with ${before.size} records`);
  const o = { dir: process.argv[3] ?? join(tmp, "plan"), url: "https://rehearsal.test", token: s.token, fetch: s.fetch };
  const plan = await run({ ...o, mode: "plan" });
  await run({ ...o, mode: "apply", pages: 3 });
  await run({ ...o, mode: "apply" });
  const changed = diff(before, snap()).length;
  console.log(`changed records ${changed} of ${plan.planned} planned: ${changed === plan.planned ? "OK" : "WRONG"}`);
  await run({ ...o, mode: "undo" });
  const left = diff(before, snap()).length;
  console.log(`different after undo: ${left} ${left === 0 ? "OK" : "WRONG"}`);
} finally { rmSync(tmp, { recursive: true, force: true }); }
