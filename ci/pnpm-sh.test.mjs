// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// scripts/pnpm.sh: richtige Versionen von pnpm und Node, ohne Netz (npm, pnpm und node sind Attrappen).
// Läuft in ci/typecheck/run-ts.sh (node --test).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = new URL("..", import.meta.url).pathname;
const script = join(root, "scripts", "pnpm.sh");
const pinned = /pnpm@([\d.]+)/.exec(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).packageManager)[1];

/** Ordner mit Attrappen: jedes Programm ist ein kleines Shell-Skript. */
function machine(t, programs) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "based-pnpm-sh-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  for (const [name, body] of Object.entries(programs(dir))) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const run = (args, env = {}) => spawnSync("/bin/bash", [script, ...args], {
    encoding: "utf8", env: { HOME: dir, PATH: `${bin}:/usr/bin:/bin`, BASED_TOOLS_CACHE: join(dir, "cache"), ...env },
  });
  return { dir, run };
}
const pnpm = (version, more = "") => `if [ "$1" = --version ]; then echo ${version}; exit 0; fi\n${more}\necho "pnpm ${version}: $*"`;

test("Passt beides schon, wird nichts geholt und pnpm bekommt die Argumente unverändert", (t) => {
  const m = machine(t, () => ({ node: "echo v22.1.0", pnpm: pnpm(pinned), npm: "echo npm darf nicht laufen >&2; exit 9" }));
  const r = m.run(["--filter", "@based/core", "test"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), `pnpm ${pinned}: --filter @based/core test`);
});

test("Ohne pnpm holt npm die Version aus package.json, beim zweiten Mal kommt sie aus dem Cache", (t) => {
  const m = machine(t, (dir) => ({
    node: "echo v22.1.0",
    npm: `echo "$*" >> "${dir}/npm.log"\nmkdir -p "$3/node_modules/.bin"\nprintf '#!/bin/sh\\necho "geholt: $*"\\n' > "$3/node_modules/.bin/pnpm"\nchmod +x "$3/node_modules/.bin/pnpm"`,
  }));
  for (let i = 0; i < 2; i++) assert.equal(m.run(["lint"]).stdout.trim(), "geholt: lint");
  const calls = readFileSync(join(m.dir, "npm.log"), "utf8").trim().split("\n");
  assert.equal(calls.length, 1);
  assert.ok(calls[0].endsWith(`pnpm@${pinned}`), calls[0]);
});

test("Mit einem anderen Node stellt --env das von pnpm geholte Node 22 voran", (t) => {
  const m = machine(t, (dir) => ({
    node: "echo v26.0.0",
    pnpm: pnpm(pinned, `if [ "$1 $2" = "exec node" ]; then case "$npm_config_use_node_version" in 22.*) echo "${dir}/node22/node"; exit 0;; esac; exit 8; fi`),
  }));
  mkdirSync(join(m.dir, "node22"));
  writeFileSync(join(m.dir, "node22", "node"), "#!/bin/sh\necho v22.9.9\n");
  chmodSync(join(m.dir, "node22", "node"), 0o755);
  const env = m.run(["--env"]);
  assert.equal(env.status, 0, env.stderr);
  const seen = spawnSync("/bin/bash", ["-c", `${env.stdout}\nnode --version`], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
  assert.equal(seen.stdout.trim(), "v22.9.9");
});

test("Ohne pnpm und ohne npm endet der Aufruf mit einer klaren Meldung", (t) => {
  if (["/usr/bin/npm", "/bin/npm"].some((file) => existsSync(file))) return t.skip("npm liegt im Systemordner");
  const r = machine(t, () => ({ node: "echo v22.1.0" })).run(["test"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /weder pnpm .* noch npm gefunden/);
});

test("macOS: TMPDIR ist danach der aufgelöste Pfad", { skip: process.platform !== "darwin" }, (t) => {
  const m = machine(t, () => ({ node: "echo v22.1.0", pnpm: pnpm(pinned) }));
  mkdirSync(join(m.dir, "echt"));
  symlinkSync(join(m.dir, "echt"), join(m.dir, "verweis"));
  assert.ok(m.run(["--env"], { TMPDIR: join(m.dir, "verweis") }).stdout.split("\n").includes(`export TMPDIR=${join(m.dir, "echt")}`));
});
