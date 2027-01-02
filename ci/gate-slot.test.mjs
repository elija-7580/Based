// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// ci/typecheck/gate-slot.sh: nur ein schwerer Durchgang je Maschine, und nie eine Sperre, die liegen bleibt.
// Läuft in ci/typecheck/run-ts.sh (node --test).
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const slot = new URL("typecheck/gate-slot.sh", import.meta.url).pathname;
const where = (name) => spawnSync("bash", ["-c", `command -v ${name}`], { encoding: "utf8" }).stdout.trim();
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const ended = (child) => (child.exitCode ?? child.signalCode) !== null ? Promise.resolve() : new Promise((done) => child.once("exit", done));

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), "based-slot-"));
  t.after(() => { chmodSync(dir, 0o755); rmSync(dir, { recursive: true, force: true }); });
  return dir;
}
const script = (body) => ["-c", `set -euo pipefail\nsource "${slot}"\ntrap gate_slot_release EXIT\n${body}`];

/** `tool`: womit gesperrt wird. PATH enthält nur dieses eine Programm und was das Skript sonst braucht. */
function gate(t, tool) {
  const dir = temp(t), bin = join(dir, "bin"), cache = join(dir, "cache");
  mkdirSync(bin);
  for (const name of ["bash", "cat", "dirname", "mkdir", "sleep", "touch", ...(tool ? [tool] : [])]) symlinkSync(where(name), join(bin, name));
  const options = (more) => ({ encoding: "utf8", env: { HOME: dir, PATH: bin, BASED_TOOLS_CACHE: cache, ...more } });
  return {
    dir, cache,
    run: (body, more) => spawnSync(where("bash"), script(body), options(more)),
    start: (body, more) => spawn(where("bash"), script(body), { ...options(more), stdio: ["pipe", "ignore", "ignore"] }),
  };
}
/** Ein Durchgang, der den Platz hält, bis er beendet wird. Er wartet ohne Kindprozess (`read` gehört zu bash). */
async function holder(g, before = "") {
  const ready = join(g.dir, "ready"), child = g.start(`gate_slot_take; ${before} : > "${ready}"; read -r _ || true`);
  while (!existsSync(ready)) await pause(20);
  return child;
}

for (const tool of ["flock", "perl"]) {
  const skip = where(tool) === "" && `${tool} fehlt auf dieser Maschine`;

  test(`${tool}: der Platz ist nach dem Durchgang frei, auch nach einem Fehler`, { skip }, (t) => {
    const g = gate(t, tool);
    assert.equal(g.run("gate_slot_take; exit 3").status, 3);
    const next = g.run("gate_slot_take; echo weiter");
    assert.equal(next.stdout.trim(), "weiter", next.stderr);
    assert.equal(next.stderr, "");
  });

  // Der frühere Verweis mit Prozessnummer hatte hier einen Wettlauf: zwei Wartende sahen denselben toten Halter, und
  // der zweite räumte den frischen Platz des ersten weg.
  test(`${tool}: stirbt der Halter, übernimmt immer nur einer von mehreren Wartenden`, { skip }, async (t) => {
    const g = gate(t, tool), log = join(g.dir, "log"), count = 5;
    const first = await holder(g);
    writeFileSync(log, "");
    const waiting = Array.from({ length: count }, (_, i) => g.start(`echo "wartet ${i}" >> "${log}"; gate_slot_take; echo "an ${i}" >> "${log}"; sleep 0.05; echo "aus ${i}" >> "${log}"`));
    const lines = () => readFileSync(log, "utf8").trim().split("\n");
    while (lines().filter((l) => l.startsWith("wartet")).length < count) await pause(20);
    await pause(300);
    assert.equal(lines().filter((l) => l.startsWith("an")).length, 0, "niemand läuft neben dem Halter");
    first.kill("SIGKILL");
    await Promise.all(waiting.map(ended));
    const runs = lines().filter((l) => !l.startsWith("wartet"));
    assert.equal(runs.length, 2 * count);
    for (let i = 0; i < runs.length; i += 2) assert.equal(runs[i + 1], runs[i].replace("an", "aus"), `überlappt: ${runs.join(", ")}`);
  });

  test(`${tool}: nach der Höchstdauer geht es ohne Platz weiter, und der Halter behält ihn`, { skip }, async (t) => {
    const g = gate(t, tool), first = await holder(g);
    for (let i = 0; i < 2; i++) {
      const r = g.run("gate_slot_take; echo weiter", { BASED_GATE_WAIT: "1" });
      assert.equal(r.stdout.trim(), "weiter");
      assert.match(r.stderr, new RegExp(`Prozess ${first.pid}\\)[^]*nach 1 s weiter ohne Platz`));
    }
    first.stdin.end();
    await ended(first);
  });

  test(`${tool}: ein liegen gebliebener Kindprozess hält den Platz nach dem Ende des Durchgangs nicht fest`, { skip }, async (t) => {
    const g = gate(t, tool), file = join(g.dir, "pid");
    const first = await holder(g, `sleep 30 & echo "$!" > "${file}";`);
    const left = Number(readFileSync(file, "utf8"));
    first.stdin.end();
    await ended(first);
    const next = g.run("gate_slot_take; echo weiter");
    process.kill(left); // läuft noch, sonst wirft der Aufruf
    assert.equal(next.stderr, "");
  });
}

test("Ausgeschaltet, ohne Sperrprogramm und ohne beschreibbaren Ordner hält der Platz niemanden auf", async (t) => {
  const tool = ["flock", "perl"].find(where), g = gate(t, tool), first = await holder(g);
  const off = g.run("gate_slot_take; echo weiter", { BASED_GATE_SLOT: "off" });
  assert.equal(off.stdout.trim(), "weiter");
  assert.equal(off.stderr, "");
  first.stdin.end();
  await ended(first);
  const bare = gate(t).run("gate_slot_take; echo weiter");
  assert.equal(bare.stdout.trim(), "weiter");
  assert.match(bare.stderr, /Sperren geht hier nicht/);
  if (process.getuid?.() === 0) return;
  const locked = temp(t);
  chmodSync(locked, 0o555);
  const r = g.run("gate_slot_take; echo weiter", { BASED_TOOLS_CACHE: locked });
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
