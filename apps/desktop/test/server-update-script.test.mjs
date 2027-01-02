// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der ganze Weg mit dem echten deploy/update-server.sh: von der Mac-App bis zum neuen oder wieder alten Stand.
// Nachgestellt sind nur ssh, docker, curl und sqlite3. Braucht die Werkzeuge des Servers (GNU, flock).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { confirmed, gzipTar, NEW, OLD, rig } from "./server-update-rig.mjs";

const repo = new URL("../../..", import.meta.url).pathname;
// Auf dem Mac aus Homebrew, falls da.
const PATH = ["/opt/homebrew/opt/coreutils/libexec/gnubin", "/opt/homebrew/opt/flock/bin", process.env.PATH].join(":");
const skip = spawnSync("bash", ["-c", "command -v flock && stat -c %Y . && date -Iseconds"], { env: { ...process.env, PATH } }).status === 0 ? false : "ohne GNU-Werkzeuge und flock";

const DOCKER = `
S="$FAKE/docker"; mkdir -p "$S"; img() { echo "$S/\${1//[:\\/]/_}"; }
case "$1" in
  info) echo / ;;
  tag) src=$2; [ -f "$(img "$src")" ] && src=$(cat "$(img "$src")"); echo "$src" > "$(img "$3")" ;;
  rmi) rm "$(img "$2")" ;;
  image) [ "$2" = inspect ] || exit 0; n=\${!#}; cat "$(img "$n")" ;;
  inspect) case "$3" in
      *Health*) if [ "$(cat "$S/running")" = "$(cat "$FAKE/broken" 2>/dev/null)" ]; then echo unhealthy; else echo healthy; fi ;;
      *Mounts*) echo "$FAKE/server/data" ;;
      *Config.Image*) echo app-based ;;
      *) cat "$S/running" ;;
    esac ;;
  compose) shift 5; case "$1" in
      ps) [ "\${!#}" = based ] && echo cid; exit 0 ;;
      port) echo 127.0.0.1:1 ;;
      build) [ ! -e "$FAKE/fail-build" ] && cat "$FAKE/server/src/.deployed-commit" > "$(img app-based:latest)" ;;
      up) cat "$(img app-based:latest)" > "$S/running" ;;
    esac ;;
esac`;

async function server(t, env = {}) {
  const files = [["deploy/update-server.sh", readFileSync(join(repo, "deploy/update-server.sh"))], ["VERSION", Buffer.from("new")]];
  const r = await rig(t, { files, webApp: gzipTar([["index.html", Buffer.from("new web")]]), env: { BASED_UPDATE_MIN_FREE_GB: "0", BASED_UPDATE_RUN_FREE_MB: "0", ...env } });
  // rig setzt PATH mit den Attrappen zuerst; die GNU-Werkzeuge kommen gleich danach.
  const run = (action, more) => r.run(action, more, { PATH: `${r.bin}:${PATH}`, FAKE: r.dir, BASED_UPDATE_BACKUP_ROOT: join(r.dir, "backups") });
  for (const d of ["backups", "docker", "server/data", "server/web"]) mkdirSync(join(r.dir, d));
  const put = (f, text) => writeFileSync(join(r.dir, f), text);
  put("server/data/based.sqlite", "records");
  put("server/web/index.html", "old web");
  put("docker/running", OLD);
  put("docker/app-based_latest", OLD);
  r.script("docker", DOCKER);
  rmSync(join(r.bin, "flock")); // hier zählt die echte Sperre
  r.script("sleep", "exit 0");
  r.script("chown", "exit 0");
  r.script("curl", `case "$*" in */mcp*) printf 401 ;; *) echo '{"ok":true}' ;; esac`);
  r.script("sqlite3", `case "$*" in *.backup*) to=\${!#}; cp "$2" "$(echo "$to" | cut -d\\' -f2)" ;; *quick_check*) echo ok ;; *server_boots*) echo 11111111-2222-4333-8444-555555555555 ;; *) echo 1 ;; esac`);
  const finish = async () => {
    for (let i = 0; i < 150; i++) {
      const { server: s } = await run("server-update-status");
      if (!s.active) return s;
      await new Promise((f) => setTimeout(f, 100));
    }
    return assert.fail("nicht fertig geworden");
  };
  const text = (f) => readFileSync(join(r.dir, f), "utf8").trim();
  return { ...r, run, put, text, finish };
}

test("Echtes Skript: sichert, baut, startet neu und meldet den neuen Stand", { skip }, async (t) => {
  const s = await server(t);
  assert.deepEqual(await s.run("server-update-start", confirmed), { ok: true, started: true });
  const end = await s.finish();
  assert.deepEqual([end.commit, end.last.state, end.last.outcome, end.last.from, end.last.to], [NEW, "done", "updated", OLD, NEW], s.text("server/update.log"));
  assert.deepEqual([s.text("docker/running"), s.text("server/web/index.html"), s.text("server/src/VERSION")], [NEW, "new web", "new"]);
  assert.match(s.text("server/update.log"), /Daten gesichert/);
  // Noch einmal derselbe Wechsel: dafür gibt es keine Bestätigung mehr.
  assert.equal((await s.run("server-update-start", confirmed)).problem, "changed");
});

test("Echtes Skript: scheitert der Bau, lief der alte Server durch", { skip }, async (t) => {
  const s = await server(t);
  s.put("fail-build", "");
  await s.run("server-update-start", confirmed);
  const end = await s.finish();
  assert.deepEqual([end.commit, end.last.state, end.step, end.last.outcome, end.interrupted], [OLD, "failed", "build", "unchanged", false]);
  assert.equal(s.text("docker/running"), OLD);
});

test("Echtes Skript: startet die neue Version nicht, läuft danach die alte mit ihrer Web-App", { skip }, async (t) => {
  const s = await server(t);
  s.put("broken", NEW);
  await s.run("server-update-start", confirmed);
  const end = await s.finish();
  assert.deepEqual([end.commit, end.last.state, end.step, end.last.outcome], [OLD, "failed", "restart", "returned"], s.text("server/update.log"));
  assert.deepEqual([s.text("docker/running"), s.text("server/web/index.html")], [OLD, "old web"]);
});

for (const [program, call] of [["mv", "*/web.keep\\ */web.old"], ["chmod", "a+rx\\ */web"]]) {
  test(`Echtes Skript: scheitert ${program} direkt nach dem Tausch der Web-App, läuft der alte Server mit seiner alten (#1036)`, { skip }, async (t) => {
    const s = await server(t);
    mkdirSync(join(s.dir, "server/web.old"));
    s.put("server/web.old/index.html", "older web");
    // Nur dieser Aufruf scheitert, alle anderen gehen an das echte Programm.
    s.script(program, `case "$*" in ${call}) echo "${program}: no" >&2; : > "$FAKE/failed"; exit 1 ;; esac\nPATH=\${PATH#*:}; exec ${program} "$@"`);
    await s.run("server-update-start", confirmed);
    const end = await s.finish();
    assert.ok(existsSync(join(s.dir, "failed")), s.text("server/update.log"));
    assert.deepEqual([end.commit, end.last.state, end.step, end.last.outcome, end.interrupted], [OLD, "failed", "restart", "returned", false], s.text("server/update.log"));
    assert.deepEqual([s.text("docker/running"), s.text("server/web/index.html"), s.text("server/web.old/index.html")], [OLD, "old web", "older web"]);
  });
}

const webFolders = (s) => ["web", "web.old", "web.older", "web.keep"].map((name) => existsSync(join(s.dir, "server", name)) ? s.text(`server/${name}/index.html`) : undefined);

test("Echtes Skript: bricht es direkt nach dem letzten Umbenennen der Web-App ab, kommen Server und Web-App von vorher zurück (#1036)", { skip }, async (t) => {
  const s = await server(t);
  mkdirSync(join(s.dir, "server/web.old"));
  s.put("server/web.old/index.html", "older web");
  // Einmal: umbenennen, dann ist das Skript weg, wie bei einem Neustart des Rechners.
  s.script("mv", `PATH=\${PATH#*:}\ncase "$*" in */web.keep\\ */web.old) if [ ! -e "$FAKE/killed" ]; then : > "$FAKE/killed"; mv "$@"; kill -9 $PPID; exit 0; fi ;; esac\nexec mv "$@"`);
  await s.run("server-update-start", confirmed);
  const cut = await s.finish();
  assert.deepEqual([cut.commit, cut.interrupted, s.text("docker/running")], [OLD, true, NEW], s.text("server/update.log"));
  assert.deepEqual(webFolders(s), ["new web", "old web", "older web", undefined]);

  // Der nächste Versuch legt zuerst alles zurück. Dass sein Bau scheitert, zeigt genau diesen Stand.
  s.put("fail-build", "");
  await s.run("server-update-start", confirmed);
  const back = await s.finish();
  assert.deepEqual([back.commit, back.step, back.last.outcome, back.interrupted, s.text("docker/running")], [OLD, "build", "unchanged", false, OLD], s.text("server/update.log"));
  assert.deepEqual(webFolders(s), ["old web", "older web", undefined, undefined]);

  rmSync(join(s.dir, "fail-build"));
  await s.run("server-update-start", confirmed);
  const end = await s.finish();
  assert.deepEqual([end.commit, end.last.outcome, end.interrupted, s.text("docker/running")], [NEW, "updated", false, NEW], s.text("server/update.log"));
  assert.deepEqual(webFolders(s), ["new web", "old web", undefined, undefined]);
});

test("Echtes Skript: lässt sich die Web-App nicht zurücklegen, meldet es das, und ein späterer Versuch holt es nach (#1036)", { skip }, async (t) => {
  const s = await server(t);
  mkdirSync(join(s.dir, "server/web.old"));
  s.put("server/web.old/index.html", "older web");
  // Solange „stuck“ liegt, scheitern der letzte Schritt des Tauschs und jedes Kopieren aus der Sicherung.
  s.put("stuck", "");
  for (const [program, call] of [["mv", "*/web.keep\\ */web.old"], ["cp", "*/web.keep/*"]]) {
    s.script(program, `case "$*" in ${call}) [ ! -e "$FAKE/stuck" ] || { echo "${program}: no" >&2; exit 1; } ;; esac\nPATH=\${PATH#*:}; exec ${program} "$@"`);
  }
  // Erst im Update selbst, dann beim Zurücklegen vor dem nächsten: nie „returned“, und die Sicherung bleibt.
  for (const step of ["restart", "start"]) {
    await s.run("server-update-start", confirmed);
    const end = await s.finish();
    assert.deepEqual([end.commit, end.last.state, end.step, end.last.outcome, end.interrupted], [OLD, "failed", step, "down", true], s.text("server/update.log"));
    assert.equal(s.text("docker/running"), OLD);
    assert.deepEqual(webFolders(s), ["new web", undefined, "older web", "old web"]);
  }
  assert.match(s.text("server/update.log"), /vorige Web-App ließ sich nicht/);

  rmSync(join(s.dir, "stuck"));
  await s.run("server-update-start", confirmed);
  const end = await s.finish();
  assert.deepEqual([end.commit, end.last.outcome, end.interrupted, s.text("docker/running")], [NEW, "updated", false, NEW], s.text("server/update.log"));
  assert.deepEqual(webFolders(s), ["new web", "old web", undefined, undefined]);
});

test("Echtes Skript: zu wenig Platz wird als solcher gemeldet, bevor etwas geschieht", { skip }, async (t) => {
  const s = await server(t, { BASED_UPDATE_MIN_FREE_GB: "99999999" });
  await s.run("server-update-start", confirmed);
  const end = await s.finish();
  assert.deepEqual([end.commit, end.last.outcome, end.last.reason], [OLD, "unchanged", "space"]);
  assert.ok(!existsSync(join(s.dir, "server/src.old-" + OLD)));
});

test("Echtes Skript: nach einem Abbruch mitten im Update stellt der neue Versuch erst den alten Stand her", { skip }, async (t) => {
  const s = await server(t);
  mkdirSync(join(s.dir, `server/src.old-${OLD}`));
  s.put(`server/src.old-${OLD}/.deployed-commit`, OLD);
  s.put("server/src/.deployed-commit", NEW);
  s.put("server/.update-running", `${OLD} app-based`);
  s.put("docker/app-based_before-update", OLD);
  const before = await s.run("server-update-check");
  assert.deepEqual([before.server.commit, before.server.interrupted, before.relation], [OLD, true, "older"]);
  await s.run("server-update-start", confirmed);
  const end = await s.finish();
  assert.deepEqual([end.commit, end.last.state, end.interrupted], [NEW, "done", false], s.text("server/update.log"));
  assert.match(s.text("server/update.log"), /unterbrochen – zurück auf/);
});
