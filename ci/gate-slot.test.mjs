// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// ci/typecheck/gate-slot.sh: nur ein schwerer Durchgang je Maschine, und nie eine Sperre, die liegen bleibt.
// Läuft in ci/typecheck/run-ts.sh (node --test).
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const slot = new URL("typecheck/gate-slot.sh", import.meta.url).pathname;
const held = (dir) => lstatSync(join(dir, "gate-slot"), { throwIfNoEntry: false }) !== undefined;

function cache(t) {
  const dir = mkdtempSync(join(tmpdir(), "based-slot-"));
  t.after(() => { chmodSync(dir, 0o755); rmSync(dir, { recursive: true, force: true }); });
  return dir;
}
const script = (body) => ["-c", `set -euo pipefail\nsource "${slot}"\ntrap gate_slot_release EXIT\n${body}`];
const env = (dir, more) => ({ ...process.env, BASED_TOOLS_CACHE: dir, BASED_GATE_SLOT: "", ...more });
const run = (dir, body, more = {}) => spawnSync("bash", script(body), { encoding: "utf8", env: env(dir, more) });

test("Der Platz ist während des Durchgangs belegt und danach frei, auch nach einem Fehler", (t) => {
  const dir = cache(t);
  const r = run(dir, `gate_slot_take; readlink "$gate_slot_file"; echo "$$"; exit 3`);
  assert.equal(r.status, 3, r.stderr);
  const [holder, pid] = r.stdout.trim().split("\n");
  assert.equal(holder, pid);
  assert.ok(!held(dir));
});

test("Ein zweiter Durchgang wartet, bis der erste fertig ist", async (t) => {
  const dir = cache(t), log = join(dir, "log");
  const first = spawn("bash", script(`gate_slot_take; echo an1 >> "${log}"; sleep 2; echo aus1 >> "${log}"`), { env: env(dir) });
  while (!existsSync(log)) await new Promise((done) => setTimeout(done, 20));
  const second = run(dir, `gate_slot_take; echo an2 >> "${log}"`);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stderr, /ein anderer Durchgang läuft/);
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["an1", "aus1", "an2"]);
  if (first.exitCode === null) await new Promise((done) => first.once("exit", done));
});

test("Der Platz eines beendeten Prozesses gilt als frei", (t) => {
  const dir = cache(t);
  symlinkSync(String(spawnSync("true").pid), join(dir, "gate-slot"));
  const r = run(dir, "gate_slot_take; echo weiter");
  assert.equal(r.stdout.trim(), "weiter");
  assert.doesNotMatch(r.stderr, /läuft/);
});

test("Nach der Höchstdauer geht es ohne Platz weiter, der fremde Platz bleibt", (t) => {
  const dir = cache(t);
  symlinkSync(String(process.pid), join(dir, "gate-slot"));
  const r = run(dir, "gate_slot_take; echo weiter", { BASED_GATE_WAIT: "1" });
  assert.equal(r.stdout.trim(), "weiter");
  assert.match(r.stderr, /nach 1 s weiter ohne Platz/);
  assert.ok(held(dir));
});

test("BASED_GATE_SLOT=off und ein nicht beschreibbarer Ordner halten niemanden auf", { skip: process.getuid?.() === 0 }, (t) => {
  const dir = cache(t);
  symlinkSync(String(process.pid), join(dir, "gate-slot"));
  assert.equal(run(dir, "gate_slot_take; echo weiter", { BASED_GATE_SLOT: "off" }).stdout.trim(), "weiter");
  const locked = cache(t);
  chmodSync(locked, 0o555);
  const r = run(locked, "gate_slot_take; echo weiter");
  assert.equal(r.stdout.trim(), "weiter");
  assert.match(r.stderr, /kein Platz anlegbar/);
});

test("run-ts.sh lehnt einen Port ab, aus dem die Browser-Tests keinen gültigen Server-Port ableiten können", () => {
  const gate = new URL("typecheck/run-ts.sh", import.meta.url).pathname;
  // Die unbekannte Option beendet das Skript vor der Installation: ein gültiger Port kommt bis dorthin.
  const start = (port) => spawnSync("bash", [gate, "--gibt-es-nicht"], { encoding: "utf8", env: { ...process.env, BASED_E2E_PORT: port } });
  for (const port of ["38001", "47310", "80", "abc"]) assert.match(start(port).stderr, /BASED_E2E_PORT=\S+ geht nicht/, port);
  for (const port of ["", "4173", "38000"]) assert.match(start(port).stderr, /unbekannte Option/, port);
});
