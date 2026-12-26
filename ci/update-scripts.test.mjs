// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Update-Skripte: Web-App tauschen, ohne den Ordner zu ersetzen (Bind-Mount im Webserver), und die nächste
// Versionsnummer der Mac-App. Läuft in ci/typecheck/run-ts.sh (node --test).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = new URL("..", import.meta.url).pathname;

/** Eine Funktion aus einem Skript holen, das sich beim Laden sonst selbst ausführt. */
function fn(file, name) {
  const found = readFileSync(join(root, file), "utf8").match(new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?^\\}`, "m"));
  assert.ok(found, `${name} fehlt in ${file}`);
  return found[0];
}

const bash = (script, env = {}) => execFileSync("bash", ["-c", `set -euo pipefail\n${script}`], { env: { ...process.env, ...env }, encoding: "utf8" });
const webFns = ["mirror_web", "install_web", "swap_web"].map((name) => fn("deploy/update-server.sh", name)).join("\n");
const web = (dir, call) => bash(`log() { echo "$*" >&2; }\nWEB=web.tar.gz\n${webFns}\n${call}`, { DIR: dir });

function app(dir, version, extra = {}) {
  mkdirSync(join(dir, "assets"), { recursive: true });
  writeFileSync(join(dir, "index.html"), version);
  writeFileSync(join(dir, "assets", `index-${version}.js`), version);
  for (const [name, text] of Object.entries(extra)) writeFileSync(join(dir, name), text);
}

function serverDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "based-update-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("Web-App: neuer Inhalt im selben Ordner, der alte liegt vollständig in web.old", (t) => {
  const dir = serverDir(t);
  app(join(dir, "web"), "alt", { "nur alt.txt": "x" });
  app(join(dir, "web.old"), "uralt");
  app(join(dir, "web.new"), "neu", { "sw.js": "neu" });
  const inode = statSync(join(dir, "web")).ino;

  web(dir, "install_web");

  assert.equal(statSync(join(dir, "web")).ino, inode);
  assert.deepEqual(readdirSync(join(dir, "web")).sort(), ["assets", "index.html", "sw.js"]);
  assert.deepEqual(readdirSync(join(dir, "web", "assets")), ["index-neu.js"]);
  assert.equal(readFileSync(join(dir, "web", "index.html"), "utf8"), "neu");
  assert.deepEqual(readdirSync(join(dir, "web.old")).sort(), ["assets", "index.html", "nur alt.txt"]);
  assert.deepEqual(readdirSync(dir).sort(), ["web", "web.old"]);
});

test("Web-App: ein unbrauchbares Paket lässt die laufende App stehen", (t) => {
  const dir = serverDir(t);
  app(join(dir, "web"), "alt");
  mkdirSync(join(dir, "web.new"));

  assert.throws(() => web(dir, "install_web || exit 7"), { status: 7 });

  assert.equal(readFileSync(join(dir, "web", "index.html"), "utf8"), "alt");
  assert.ok(existsSync(join(dir, "web", "assets", "index-alt.js")));
});

test("Web-App: rollback tauscht hin und zurück, der Ordner bleibt", (t) => {
  const dir = serverDir(t);
  app(join(dir, "web"), "neu");
  app(join(dir, "web.old"), "alt");
  const inode = statSync(join(dir, "web")).ino;
  const versions = () => ["web", "web.old"].map((name) => readFileSync(join(dir, name, "index.html"), "utf8"));

  web(dir, "swap_web");
  assert.deepEqual(versions(), ["alt", "neu"]);
  web(dir, "swap_web");
  assert.deepEqual(versions(), ["neu", "alt"]);
  assert.equal(statSync(join(dir, "web")).ino, inode);
});

test("Mac-Version: eine über der installierten, auch nach einem eigenen Bau mit Zusatz", () => {
  const next = (version) => bash(`app_version() { echo "${version}"; }\n${fn("scripts/update.sh", "next_version")}\nnext_version`).trim();
  assert.equal(next("0.1.466"), "0.1.467");
  assert.equal(next("0.1.466+login.2"), "0.1.467");
  assert.equal(next("fehlt"), "0.1.1");
});

test("Web-Prüfung: ein alter Stand unter der Adresse fällt auf", (t) => {
  const dir = serverDir(t);
  const page = (name) => `<script type="module" src="/assets/index-${name}.js"></script>`;
  writeFileSync(join(dir, "built.html"), page("neu_1-a"));
  const check = (served) => bash(
    `die() { echo "$*"; exit 7; }\ncurl() { printf '%s' "$SERVED"; }\n${fn("scripts/update.sh", "check_web")}\ncheck_web "$DIR/built.html"`,
    { DIR: dir, WEB_URL: "https://based.example.com", SERVED: served },
  );
  check(page("neu_1-a"));
  assert.throws(() => check(page("alt")), { status: 7 });
});

test("Signatur: Developer ID vor Apple Development, eigene Angabe zuerst, ohne Zertifikat ad hoc", () => {
  const dev = '  1) AAAA "Apple Development: a@example.com (T1)"';
  const id = '  2) BBBB "Developer ID Application: Example (T2)"';
  const pick = (list, own = "") => bash(
    `security() { printf '%s\\n' "$LIST"; }\n${fn("scripts/update.sh", "sign_identity")}\nsign_identity`,
    { LIST: list, BASED_UPDATE_SIGN_IDENTITY: own },
  ).trim();
  assert.equal(pick(`${dev}\n${id}\n     2 valid identities found`), "BBBB");
  assert.equal(pick(`${dev}\n     1 valid identities found`), "AAAA");
  assert.equal(pick("     0 valid identities found"), "-");
  assert.equal(pick(`${dev}\n${id}`, "CCCC"), "CCCC");
});

test("Sicherung: jede Konten- und Schlüsseldatei des Servers steht in der verschlüsselten Tagessicherung", () => {
  const day = fn("deploy/backup.sh", "encrypted_day");
  const before = fn("deploy/update-server.sh", "backup_data");
  for (const file of ["based.collab.sqlite", "based.mail.sqlite", "based.mail.key", "based.caldav.json", "based.caldav.key", "based.contacts.json", "based.contacts.key", "based.connections.json", "based.connections.key", "based.github.json", "based.github.key"]) {
    assert.ok(day.includes(file), `${file} fehlt in deploy/backup.sh`);
    assert.ok(before.includes(file), `${file} fehlt in deploy/update-server.sh`);
  }
  for (const script of ["deploy/backup.sh", "deploy/restore.sh"]) execFileSync("sh", ["-n", join(root, script)]);
});

// Führt Funktionen aus backup.sh in einem Ordner statt in /data und /backup aus; `sqlite3` ist nachgestellt.
function backupRun(call, setup) {
  const dir = mkdtempSync(join(tmpdir(), "based-backup-"));
  try {
    for (const d of ["bin", "data/based.assets/ab", "data/based.assets/partial", "backup"]) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, "bin/sqlite3"), '#!/bin/sh\ncase "$*" in *.backup*) for a; do :; done; cp "$2" "${a#.backup }" ;; *) grep -q damaged "$1" && echo "row 1 missing" || echo ok ;; esac\n', { mode: 0o755 });
    setup(dir);
    const src = ["workspace_copy", "plain_assets"].map((n) => fn("deploy/backup.sh", n)).join("\n").replaceAll("/data/", `${dir}/data/`).replaceAll("/backup/", `${dir}/backup/`);
    const r = spawnSync("sh", ["-c", `set -u\n${src}\n${call.replaceAll("/backup/", `${dir}/backup/`)}`], { encoding: "utf8", env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}` } });
    const read = (f) => existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : undefined;
    return { status: r.status, stderr: r.stderr, day: read("backup/day.sqlite"), asset: read("backup/based.assets/ab/file"), partial: existsSync(join(dir, "backup/based.assets/partial")), tmp: existsSync(join(dir, "backup/based.assets/ab/file.tmp")) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("Sicherung: eine beschädigte Kopie des Workspace zählt nicht", () => {
  const copy = (text) => backupRun("workspace_copy /backup/day.sqlite", (d) => writeFileSync(join(d, "data/based.sqlite"), text));
  const good = copy("fine");
  assert.equal(good.status, 0, good.stderr);
  assert.equal(good.day, "fine");
  const bad = copy("damaged");
  assert.equal(bad.status, 1);
  assert.equal(bad.day, undefined);
  assert.match(bad.stderr, /keeping the earlier backups/);
});

test("Sicherung: eine abgebrochene Kopie einer Datei wird beim nächsten Mal vollständig", () => {
  const r = backupRun("plain_assets", (d) => {
    writeFileSync(join(d, "data/based.assets/ab/file"), "whole file");
    writeFileSync(join(d, "data/based.assets/partial/x.part"), "unfinished");
    mkdirSync(join(d, "backup/based.assets/ab"), { recursive: true });
    writeFileSync(join(d, "backup/based.assets/ab/file"), "whol");
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual([r.asset, r.partial, r.tmp], ["whole file", false, false]);
});
