// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Update-Skripte: Web-App tauschen, ohne den Ordner zu ersetzen (Bind-Mount im Webserver), und die nächste
// Versionsnummer der Mac-App. Läuft in ci/typecheck/run-ts.sh (node --test).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";

const root = new URL("..", import.meta.url).pathname;

/** Dateien im Asset-Speicher heißen nach ihrem SHA-256. */
const named = (text) => createHash("sha256").update(text).digest("hex");
const asset = (text) => `based.assets/${named(text).slice(0, 2)}/${named(text)}`;

/** Eine Funktion aus einem Skript holen, das sich beim Laden sonst selbst ausführt. */
function fn(file, name) {
  const found = readFileSync(join(root, file), "utf8").match(new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?^\\}`, "m"));
  assert.ok(found, `${name} fehlt in ${file}`);
  return found[0];
}

const bash = (script, env = {}) => execFileSync("bash", ["-c", `set -euo pipefail\n${script}`], { env: { ...process.env, ...env }, encoding: "utf8" });
const webFns = [readFileSync(join(root, "deploy/update-server.sh"), "utf8").match(/^WEB_PENDING=.*$/m)[0],
  ...["same_kind", "copy_web", "mirror_web", "web_list", "is_previous_web", "web_pending", "return_web", "save_web", "install_web", "swap_web"].map((name) => fn("deploy/update-server.sh", name))].join("\n");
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
  // Der bisherige Rückweg und die Inhaltsliste bleiben daneben, bis das Update gilt.
  assert.deepEqual(readdirSync(dir).sort(), ["web", "web.list", "web.old", "web.older"]);
  assert.equal(readFileSync(join(dir, "web.older", "index.html"), "utf8"), "uralt");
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

/** Alle Dateien eines Ordners mit Inhalt. */
const readAll = (dir) => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => [join(e.parentPath, e.name).slice(dir.length + 1), readFileSync(join(e.parentPath, e.name), "utf8")]));
function put(dir, files) {
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); }
}

// Führt Funktionen aus backup.sh in einem Ordner statt in /data und /backup aus; `sqlite3` ist nachgestellt.
function backupRun(call, setup) {
  const dir = mkdtempSync(join(tmpdir(), "based-backup-"));
  try {
    for (const d of ["bin", "data/based.assets/partial", "backup"]) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, "bin/sqlite3"), '#!/bin/sh\ncase "$*" in *.backup*) for a; do :; done; cp "$2" "${a#.backup }" ;; *) grep -q damaged "$1" && echo "row 1 missing" || echo ok ;; esac\n', { mode: 0o755 });
    setup(dir);
    writeFileSync(join(dir, "bin/age"), '#!/bin/sh\n{ echo "for $2"; cat "$5"; } > "$4"\n', { mode: 0o755 });
    const src = ["db_copy", "workspace_copy", "asset_ok", "plain_assets", "encrypted_assets", "retire"].map((n) => fn("deploy/backup.sh", n)).join("\n").replaceAll("/data/", `${dir}/data/`).replaceAll("/backup/", `${dir}/backup/`).replaceAll("store=/backup", `store=${dir}/backup`);
    const r = spawnSync("dash", ["-c", `set -u\n${src}\n${call.replaceAll("/backup/", `${dir}/backup/`)}`], { encoding: "utf8", env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}` } });
    const read = (f) => existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : undefined;
    return { status: r.status, stderr: r.stderr, day: read("backup/day.sqlite"), read: readAll(join(dir, "backup")), names: readdirSync(join(dir, "backup")).sort(), partial: existsSync(join(dir, "backup/based.assets/partial")) };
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
  const r = backupRun("plain_assets", (d) => put(d, { [`data/${asset("whole file")}`]: "whole file", "data/based.assets/partial/x.part": "unfinished", [`backup/${asset("whole file")}`]: "whol" }));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.read, { [asset("whole file")]: "whole file" });
});

test("Sicherung: eine beschädigte Datei auf dem Server ersetzt keine gute Kopie und hält die übrigen nicht auf", () => {
  const files = (d) => put(d, { [`data/${asset("one")}`]: "o", [`data/${asset("two")}`]: "two", [`backup/${asset("one")}`]: "one" });
  const plain = backupRun("plain_assets", files);
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stderr, /damaged on the server/);
  assert.deepEqual(plain.read, { [asset("one")]: "one", [asset("two")]: "two" });
  const locked = backupRun("RECIPIENT=age1b; encrypted_assets", files).read;
  assert.deepEqual(Object.keys(locked).filter((f) => f.endsWith(".age")), [`${asset("two").replace("assets", "assets.age")}.age`]);
});

test("Sicherung: ein neuer Schlüssel verschlüsselt alle Dateien neu, die alten bleiben bis zu ihrer letzten Sicherung", () => {
  const age = asset("one").replace("based.assets/", "");
  const run = (call, days) => backupRun(call, (d) => put(d, { [`data/${asset("one")}`]: "one", ...Object.fromEntries(days.map((day) => [`backup/based-${day}.tar.age`, "x"])) })).read;
  const twice = "RECIPIENT=age1a; encrypted_assets && encrypted_assets && RECIPIENT=age1b && encrypted_assets && encrypted_assets";
  const both = Object.entries(run(twice, [])).filter(([f]) => f.endsWith(`${age}.age`)).map(([f, text]) => [f.replace(/-[\d-]+(?=\/)/, "-old").replace(age, "one"), text]).sort();
  assert.deepEqual(both, [["based.assets.age-old/one.age", "for age1a\none"], ["based.assets.age/one.age", "for age1b\none"]]);
  const old = (days) => Object.keys(run("mkdir /backup/based.assets.age-2026-12-10-010203 && touch /backup/based.assets.age-2026-12-10-010203/x && retire", days)).some((f) => f.includes("age-2026"));
  assert.equal(old(["2026-12-09", "2026-12-11"]), true);
  assert.equal(old(["2026-12-10", "2026-12-11"]), true);
  assert.equal(old(["2026-12-11", "2026-12-12"]), false);
});

test("Sicherung: ein gescheiterter Versuch lässt die gute Kopie desselben Tages stehen", () => {
  const r = backupRun("workspace_copy /backup/day.sqlite", (d) => {
    writeFileSync(join(d, "backup/day.sqlite"), "earlier");
    writeFileSync(join(d, "data/based.sqlite"), "damaged");
  });
  assert.equal(r.status, 1);
  assert.equal(r.day, "earlier");
  assert.deepEqual(r.names, ["day.sqlite"]);
});

test("Sicherung: nach einer langen Pause bleiben die neuesten sieben, sonst gilt die Woche", () => {
  const day = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const run = (days) => backupRun("retire", (d) => {
    for (const ago of days) for (const f of [`based-${day(ago)}.sqlite`, `collab-${day(ago)}.sqlite`, `based-${day(ago)}.tar.age`]) writeFileSync(join(d, "backup", f), "x");
    writeFileSync(join(d, "backup/based-notes.sqlite"), "mine");
  }).names;
  const names = (days) => [...days.flatMap((ago) => [`based-${day(ago)}.sqlite`, `collab-${day(ago)}.sqlite`, `based-${day(ago)}.tar.age`]), "based-notes.sqlite"].sort();
  assert.deepEqual(run([0, 30, 31, 32, 33, 34, 35, 36, 37]), names([0, 30, 31, 32, 33, 34, 35]));
  assert.deepEqual(run([0, 1, 2, 3, 4, 5, 6, 8, 9]), names([0, 1, 2, 3, 4, 5, 6]));
});

const untouched = { "based.sqlite": "now", "based.sqlite-wal": "now wal", "based.sqlite-journal": "now journal", "based.collab.sqlite": "now text", "based.mail.sqlite": "mail" };

/**
 * restore.sh ganz ausführen: `docker` ist nachgestellt und lässt die Skripte für den Container hier laufen, mit eigenen
 * Ordnern statt /data und /backup. `mv` scheitert, sobald es `failMove` als Ziel bekommt.
 */
function restoreRun(t, { failMove = "", healthy = true, kill = 0 } = {}) {
  const dir = serverDir(t);
  mkdirSync(join(dir, "bin"));
  put(dir, { "deploy/restore.sh": readFileSync(join(root, "deploy/restore.sh"), "utf8") });
  put(join(dir, "data"), { ...untouched, [asset("one")]: "one" });
  put(join(dir, "backup"), { "based-2026-12-20.sqlite": "then", "collab-2026-12-20.sqlite": "then text", "based-2026-12-19.sqlite": "damaged", "based-2026-12-18.sqlite": "empty", [asset("one")]: "one", [asset("two")]: "two" });
  const bin = (name, text) => writeFileSync(join(dir, "bin", name), `#!/bin/bash\n${text}\n`, { mode: 0o755 });
  bin("sqlite3", 'case "$2" in SELECT*) grep -q empty "$1" && echo 0 || echo 1 ;; *) grep -q damaged "$1" && echo "row 1 missing" || echo ok ;; esac');
  // `kill`: beim wievielten mv im Tausch alles stehen bleibt, als wäre der Strom weg.
  bin("age", 'for a; do f=$a; done; [ "$1" = -d ] && grep -q "for $(cat "$3")" "$f" || { echo "no identity matched" >&2; exit 1; }\nif [ "$4" = -o ]; then tail -n +2 "$f" > "$5"; else tail -n +2 "$f"; fi');
  bin("sleep", "exit 0");
  bin("mv", `if [ -n "${failMove}" ]; then for a; do case "$a" in *${failMove}*) if [ ! -e ${dir}/failed ]; then : > ${dir}/failed; echo "mv: no" >&2; exit 1; fi ;; esac; done; fi\nif [ -e ${dir}/swapping ]; then echo x >> ${dir}/moves; if [ "$(wc -l < ${dir}/moves)" = "$(cat ${dir}/kill)" ]; then kill -9 $PPID; exit 1; fi; fi
exec /bin/mv "$@"`);
  writeFileSync(join(dir, "kill"), String(kill));
  bin("docker", `echo "$*" | head -n1 | cut -c1-40 >> ${dir}/calls
case "$1 $2" in
  "compose config") printf '"name": "x_based-data"\\n"name": "x_based-backup"\\n' ;;
  "compose ps") echo id ;;
  "inspect -f") echo ${healthy ? "healthy" : "starting"} ;;
  "run --rm") from=; while [ "$1" != -c ]; do case "$1" in *:/from:ro) from=\${1%:/from:ro} ;; esac; shift; done; s=$2; shift 2; [ $# = 0 ] || shift
    case "$s" in *put_back*) : > ${dir}/swapping ;; *) rm -f ${dir}/swapping ;; esac
    s=\${s//\\/from/\${from:-/nowhere}}
    s=\${s//\\/data/${dir}/data}; s=\${s//\\/backup/${dir}/backup}; s=\${s//\\/run\\/key/${dir}}
    exec bash -c "$s" restore "$@" ;;
esac`);
  const run = (...args) => spawnSync("sh", [join(dir, "deploy/restore.sh"), ...args], { encoding: "utf8", env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, BASED_RESTORE_TRIES: "2" } });
  const data = () => Object.fromEntries(Object.entries(readAll(join(dir, "data"))).map(([f, text]) => [f.replace(/before-restore-[\d-]+/, "before"), text]));
  return { dir, run, data, folders: () => readdirSync(join(dir, "data")).sort(), calls: () => readFileSync(join(dir, "calls"), "utf8") };
}

test("Zurückspielen: Stand und Dateien des Tages, der vorige liegt vollständig daneben", (t) => {
  const r = restoreRun(t);
  const out = r.run("2026-12-20");
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Restored 2026-12-20/);
  assert.deepEqual(r.data(), { "based.sqlite": "then", "based.collab.sqlite": "then text", "based.mail.sqlite": "mail", [asset("one")]: "one", [asset("two")]: "two", "before/based.sqlite": "now", "before/based.sqlite-wal": "now wal", "before/based.sqlite-journal": "now journal", "before/based.collab.sqlite": "now text" });
});

test("Zurückspielen: eine beschädigte Sicherung rührt den Server nicht an und hinterlässt nichts", (t) => {
  const r = restoreRun(t);
  for (const day of ["2026-12-19", "2026-12-18"]) assert.equal(r.run(day).status, 1);
  assert.deepEqual(r.data(), { ...untouched, [asset("one")]: "one" });
  assert.doesNotMatch(r.calls(), /compose stop/);
  assert.ok(!r.folders().some((f) => f.startsWith(".restore")));
});

test("Zurückspielen: scheitert der Tausch, ist der vorige Stand wieder da und der Server läuft", (t) => {
  for (const failMove of ["data/based.collab.sqlite", ".restore-*/based.sqlite"]) {
    const r = restoreRun(t, { failMove });
    const out = r.run("2026-12-20");
    assert.equal(out.status, 1);
    assert.match(out.stderr, /Everything is back as it was/);
    const now = Object.fromEntries(Object.entries(r.data()).filter(([f]) => !f.startsWith(".restore") && !f.startsWith("based.assets")));
    assert.deepEqual(now, untouched);
    assert.match(r.calls(), /compose stop[\s\S]*compose start/);
  }
});

test("Zurückspielen: an jeder Stelle unterbrochen, bringt undo den vorigen Stand vollständig zurück", (t) => {
  const state = (r) => Object.fromEntries(Object.entries(r.data()).filter(([f]) => !f.startsWith("based.assets")));
  let stops = 0;
  for (let kill = 1; kill < 30; kill++) {
    const r = restoreRun(t, { kill });
    const out = r.run("2026-12-20");
    if (out.status === 0) break;
    stops++;
    assert.match(out.stderr, /undo/);
    // Auch der Rückweg selbst wird einmal unterbrochen.
    rmSync(join(r.dir, "moves"));
    writeFileSync(join(r.dir, "kill"), "1");
    r.run("undo");
    writeFileSync(join(r.dir, "kill"), "0");
    r.run("undo");
    assert.deepEqual(state(r), untouched, `mv ${kill}`);
    assert.match(r.calls(), /compose start based\ncompose start backup\n$/);
    assert.equal(r.run("undo").status, 0);
    assert.deepEqual(r.folders().filter((f) => /restor/.test(f)), []);
  }
  assert.ok(stops >= 7, String(stops));
});

test("Zurückspielen: nicht neben einem Update; der Backup-Dienst steht während des Tauschs", (t) => {
  const r = restoreRun(t);
  const busy = spawnSync("flock", [join(r.dir, "deploy"), "sh", join(r.dir, "deploy/restore.sh"), "2026-12-20"], { encoding: "utf8" });
  assert.equal(busy.status, 1);
  assert.match(busy.stderr, /another restore or an update/);
  assert.equal(r.run("2026-12-20").status, 0);
  assert.match(r.calls(), /compose stop -t 30 based\ncompose stop -t 1 backup\nrun [^\n]*\ncompose start based\n[\s\S]*compose start backup/);
});

/** Eine verschlüsselte Sicherung, wie backup.sh sie schreibt; `age` ist nachgestellt (Zeile „for <Schlüssel>“, dann Klartext). */
function sealed(r, day, key, files) {
  put(join(r.dir, "pack", `based-${day}`), files);
  const tar = execFileSync("tar", ["-C", join(r.dir, "pack"), "-cf", "-", `based-${day}`]);
  writeFileSync(join(r.dir, `backup/based-${day}.tar.age`), Buffer.concat([Buffer.from(`for ${key}\n`), tar]));
  writeFileSync(join(r.dir, `${key}.txt`), key);
  return join(r.dir, `${key}.txt`);
}

test("Zurückspielen: Konten, die es an dem Tag nicht gab, gehen mit zur Seite, aber nur bei vollständigen Sicherungen", (t) => {
  for (const complete of [true, false]) {
    const r = restoreRun(t);
    put(join(r.dir, "data"), { "based.caldav.json": "newer", "based.signin.key": "key" });
    const key = sealed(r, "2026-12-21", "k1", { "based.sqlite": "then", "based.contacts.json": "then", ...(complete ? { "based.backup-complete": "" } : {}) });
    const out = r.run("2026-12-21", key);
    assert.equal(out.status, 0, out.stderr);
    const now = r.data();
    assert.deepEqual([now["based.contacts.json"], now["based.signin.key"], now["based.backup-complete"]], ["then", "key", undefined]);
    assert.deepEqual([now["based.caldav.json"], now["based.mail.sqlite"]], complete ? [undefined, undefined] : ["newer", "mail"]);
    if (complete) assert.deepEqual([now["before/based.caldav.json"], now["before/based.mail.sqlite"]], ["newer", "mail"]);
  }
});

test("Zurückspielen: gibt es beide Arten für einen Tag, entscheidet der Schlüssel", (t) => {
  const plain = restoreRun(t);
  sealed(plain, "2026-12-20", "k1", { "based.sqlite": "sealed" });
  assert.equal(plain.run("2026-12-20").status, 0);
  assert.equal(plain.data()["based.sqlite"], "then");
  const locked = restoreRun(t);
  const key = sealed(locked, "2026-12-20", "k1", { "based.sqlite": "sealed" });
  assert.equal(locked.run("2026-12-20", key).status, 0);
  assert.equal(locked.data()["based.sqlite"], "sealed");
});

test("Zurückspielen: eine unlesbare Datei hält den Rest nicht auf, eine beschädigte hier wird ersetzt", (t) => {
  const r = restoreRun(t);
  const age = (text, from = "") => `backup/${asset(text).replace("based.assets", `based.assets.age${from}`)}.age`;
  put(r.dir, { [`data/${asset("one")}`]: "o", [`backup/${asset("two")}`]: "tw", [`data/based.assets/unreferenced.json`]: "{}",
    [age("three")]: "for k1\nthree", [age("four")]: "for k1\nfou", [age("five", "-2026-12-01-000000")]: "for k1\nfive", [age("six", "-2026-12-01-000000")]: "for k0\nsix" });
  const out = r.run("2026-12-20", sealed(r, "2026-12-20", "k1", { "based.sqlite": "then" }));
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stderr, /2 files of the backup are damaged/);
  const files = Object.entries(r.data()).filter(([f]) => f.startsWith("based.assets/"));
  assert.deepEqual(Object.fromEntries(files), { "based.assets/unreferenced.json": "{}", [asset("one")]: "one", [asset("three")]: "three", [asset("five")]: "five" });
});

test("Zurückspielen: auch aus der Sicherung von vor einem Update", (t) => {
  const r = restoreRun(t);
  put(join(r.dir, "pre"), { "based.sqlite": "before update", "based.mail.sqlite": "before update", "based.backup-complete": "", ".env": "x", "files.txt": "x" });
  const out = r.run(join(r.dir, "pre"));
  assert.equal(out.status, 0, out.stderr);
  const now = r.data();
  assert.deepEqual([now["based.sqlite"], now["based.mail.sqlite"], now["based.collab.sqlite"], now[".env"]], ["before update", "before update", undefined, undefined]);
});

test("Zurückspielen: solange es unterbrochen ist, startet der Server nicht", (t) => {
  const dir = serverDir(t);
  const start = () => spawnSync("sh", ["-c", readFileSync(join(root, "deploy/entrypoint.sh"), "utf8").replaceAll("/data/", `${dir}/`)], { cwd: dir, encoding: "utf8", env: { HOME: join(dir, "home"), PATH: `${join(dir, "bin")}:${process.env.PATH}` } });
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin/node"), "#!/bin/sh\necho started\n", { mode: 0o755 });
  assert.equal(start().stdout, "started\n");
  writeFileSync(join(dir, ".restoring"), "");
  assert.deepEqual([start().status, start().stdout], [1, ""]);
});

test("Zurückspielen: antwortet der Server danach nicht, gilt es nicht als fertig", (t) => {
  const r = restoreRun(t, { healthy: false });
  const out = r.run("2026-12-20");
  assert.equal(out.status, 1);
  assert.doesNotMatch(out.stdout, /Restored/);
  assert.match(out.stderr, /does not answer/);
});

// Alles, womit der Tausch der Web-App Dateien ändert.
const counted = (body) => `calls=0\ntry() { calls=$((calls + 1)); ${body}; command "$@"; }\n${["mv", "cp", "rm", "chmod", "mkdir", "touch"].map((name) => `${name}() { try ${name} "$@"; }`).join("\n")}`;
// Der n-te Aufruf scheitert, auf Wunsch auch jeder danach. Was es war, steht in „failed“.
const failAt = (n, on) => counted(`if [ "$calls" ${on ? "-ge" : "="} ${n} ]; then [ -e "$DIR/failed" ] || echo "$*" > "$DIR/failed"; return 1; fi`);
// Direkt nach dem n-ten Aufruf ist Schluss, bei rm mitten im Löschen. Was es war, steht als Zeile in „stopped“.
const stopAt = (n) => counted(`if [ "$calls" = ${n} ]; then echo "$*" >> "$DIR/stopped"; if [ "$1" = rm ]; then shift; for a; do case "$a" in /*) command rm -f "$a/index.html" || : ;; esac; done; else command "$@"; fi; exit 9; fi`);

/** Was unter einem Pfad wirklich liegt: Ordner mit allem darin, Link mit Ziel oder Datei mit Text. undefined: nichts. */
function files(...path) {
  const at = join(...path), is = lstatSync(at, { throwIfNoEntry: false });
  if (!is?.isDirectory()) return is && (is.isSymbolicLink() ? `-> ${readlinkSync(at)}` : readFileSync(at, "utf8"));
  return Object.fromEntries(readdirSync(at).map((name) => [name, files(at, name)]));
}
/** Keine Web-App, aber auch nicht leer. „assets“ und „sw.js“ gibt es in der neuen Web-App ebenfalls, dort als Ordner und als Datei. */
function otherFiles(at) {
  put(at, { "daten/notiz.txt": "bleibt", ".punktdatei": "x", assets: "hier eine Datei" });
  mkdirSync(join(at, "leer"));
  symlinkSync("daten/notiz.txt", join(at, "sw.js"));
  symlinkSync("fehlt", join(at, "ins Leere"));
}
const OTHER_FILES = { daten: { "notiz.txt": "bleibt" }, ".punktdatei": "x", assets: "hier eine Datei", leer: {}, "sw.js": "-> daten/notiz.txt", "ins Leere": "-> fehlt" };
/** Was vor dem Update in web lag und, falls es ihn gab, in web.old. */
const BEFORE = {
  "Web-App": [(at) => app(at, "alt", { "nur alt.txt": "x" }), (at) => app(at, "uralt")],
  "Web-App ohne web.old": [(at) => app(at, "alt", { "nur alt.txt": "x", ".index.html.new": "Rest" })],
  "leerer Ordner": [(at) => mkdirSync(at)],
  "andere Dateien": [otherFiles, (at) => mkdirSync(at)],
};
/** Die neue Web-App liegt bereit, die neue Quelle schon an ihrem Platz. */
function stage(dir) {
  app(join(dir, "web.new"), "neu", { "sw.js": "neu" });
  put(dir, { "src/.deployed-commit": "neu", "src.old-alt/.deployed-commit": "alt", ".update-running": "alt based-server-based\n" });
}
/** Ein Server kurz vor dem Tausch der Web-App: „alt“ läuft, „neu“ liegt bereit, „uralt“ ist der bisherige Rückweg. */
function beforeSwap(t, before = "Web-App") {
  const dir = serverDir(t), [fill, fillOld] = BEFORE[before];
  fill(join(dir, "web"));
  fillOld?.(join(dir, "web.old"));
  stage(dir);
  const [running, old, next] = ["web", "web.old", "web.new"].map((name) => files(dir, name));
  return { dir, running, old, next, inode: statSync(join(dir, "web")).ino };
}
const shown = (dir, file) => existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8").trim().replaceAll(`${dir}/`, "").split("\n") : [];

test("Web-App: scheitert irgendein Schritt beim Tausch, liegen web und web.old wieder wie zuvor (#1036)", (t) => {
  const wrong = [], failed = [];
  for (const before of Object.keys(BEFORE)) for (const on of [false, true]) {
    for (let n = 1; n < 50; n++) {
      const { dir, running, old, next, inode } = beforeSwap(t, before);
      const end = web(dir, `${failAt(n, on)}\nif install_web; then echo installed; elif web_pending; then echo pending; fi`).trim();
      const [step] = shown(dir, "failed");
      if (!step) break;
      failed.push(step);
      // Geht danach gar nichts mehr, gelingt auch das Zurücklegen nicht. Das muss zu sehen sein, und der nächste Versuch holt es nach.
      if (end === "pending" && on) web(dir, "return_web");
      const now = [files(dir, "web"), files(dir, "web.old"), statSync(join(dir, "web")).ino];
      const ok = isDeepStrictEqual(now, [...(end === "installed" ? [next, running] : [running, old]), inode]);
      if (!ok || (end === "pending" && !on)) wrong.push(`${before}: ${step}${on ? " und alles danach" : ""}`);
    }
  }
  assert.deepEqual(wrong, []);
  for (const step of ["mv web.keep web.old", "chmod a+rx web"]) assert.ok(failed.includes(step), step);
});

const recoverFns = `log() { echo "$*" >&2; }\ndie() { log "$*"; exit 7; }\nwait_healthy() { :; }\ndc() { echo "dc $*"; }\ndocker() { echo "docker $*"; }\nBACKUP_ROOT=$DIR\nWEB=web.tar.gz\n${webFns}\n${fn("deploy/update-server.sh", "recover_interrupted")}`;
const recovery = "if recover_interrupted; then echo recovered; else echo nothing; fi";
const recover = (dir) => bash(`${recoverFns}\n${recovery}`, { DIR: dir });

test("Update: nach einer Unterbrechung laufen Quelle und Image von vorher wieder", (t) => {
  const at = (dir, src, commit) => { mkdirSync(join(dir, src)); writeFileSync(join(dir, src, ".deployed-commit"), commit); };
  const commit = (dir) => readFileSync(join(dir, "src/.deployed-commit"), "utf8");

  const idle = serverDir(t);
  at(idle, "src", "neu");
  at(idle, "src.old-alt", "alt");
  assert.equal(recover(idle).trim(), "nothing");
  assert.equal(commit(idle), "neu");

  // Abgebrochen nach dem Tausch, und zwischen den beiden Schritten des Tauschs (src fehlt).
  for (const swapped of [true, false]) {
    const dir = serverDir(t);
    if (swapped) at(dir, "src", "neu");
    at(dir, "src.old-alt", "alt");
    writeFileSync(join(dir, ".update-running"), "alt based-server-based\n");
    const out = recover(dir);
    assert.match(out, /docker tag based-server-based:before-update based-server-based:latest[\s\S]*dc up -d --no-build based backup[\s\S]*recovered/);
    assert.equal(commit(dir), "alt");
    assert.ok(!existsSync(join(dir, ".update-running")));
  }
});

// Was nach dem Zurücklegen noch fehlt oder zu viel ist, leer heißt: alles wie vor dem Update.
function leftover({ dir, running, old, inode }) {
  const names = readdirSync(dir).filter((name) => ["web.keep", "web.older", "web.list", ".update-running"].includes(name));
  const moved = Object.entries({ web: running, "web.old": old }).filter(([name, was]) => !isDeepStrictEqual(files(dir, name), was)).map(([name]) => name);
  return [...names, ...moved, ...(statSync(join(dir, "web")).ino === inode ? [] : ["anderer Ordner"]), ...(shown(dir, "src/.deployed-commit")[0] === "alt" ? [] : ["src"])];
}
// Jeder Teil läuft für sich, als käme er nach einem Abbruch (Ende 9) neu.
const inTurn = (dir, ...parts) => bash(`${recoverFns}\n${parts.map((part) => `(${part}\n) || [ $? = 9 ]`).join("\n")}`, { DIR: dir });

test("Update: bricht der Tausch der Web-App irgendwo ab, liegt danach alles wieder wie zuvor, auch nach einem zweiten Abbruch (#1036)", (t) => {
  const swap = (n) => `${stopAt(n)}\nif install_web; then :; fi`;
  const wrong = [], steps = [];
  for (const before of Object.keys(BEFORE)) {
    for (let n = 1; n < 50; n++) {
      const s = beforeSwap(t, before);
      // Der letzte Durchlauf hat keinen Abbruch mehr im Tausch: Er ist fertig, nur .update-running liegt noch.
      const out = inTurn(s.dir, swap(n), recovery);
      const [step = "nach dem Tausch"] = shown(s.dir, "stopped");
      if (leftover(s).length || !out.includes("recovered")) wrong.push(`${before}: ${step}: ${leftover(s)}`);
      steps.push(step);
      if (step === "nach dem Tausch") break;
      // Der zweite Abbruch trifft jeden Schritt des Zurücklegens: aus halb getauscht, kurz vor und nach dem letzten Umbenennen.
      if (!/^(mv -f|touch|mv web\.old web\.older$|mv web\.keep web\.old$)/.test(step)) continue;
      for (let m = 1; m < 50; m++) {
        const again = beforeSwap(t, before);
        inTurn(again.dir, swap(n), `${stopAt(m)}\n${recovery}`, recovery);
        const second = shown(again.dir, "stopped")[1];
        if (leftover(again).length) wrong.push(`${before}: ${step}, dann ${second}: ${leftover(again)}`);
        if (!second) break;
      }
    }
  }
  assert.deepEqual(wrong, []);
  for (const step of ["mv web.old web.older", "touch web.older", "mv web.keep web.old", "nach dem Tausch"]) assert.ok(steps.includes(step), step);
});

test("Update: lag das Update noch vor dem Tausch der Web-App, bleibt ein älteres web.old, wo es ist (#1036)", (t) => {
  // Auch ohne Web-Paket: Dann gibt es nie einen Tausch, und web.old gehört zu einem früheren Stand.
  for (const call of [":", "WEB=\nif install_web; then :; fi"]) {
    const s = beforeSwap(t);
    bash(`${recoverFns}\n${call}`, { DIR: s.dir });
    assert.match(recover(s.dir), /recovered/);
    assert.deepEqual(leftover(s), []);
  }
});

test("Update: lässt sich die Web-App nicht zurücklegen, bleibt die Sicherung und jeder weitere Versuch holt es nach (#1036)", (t) => {
  const broken = {
    "die Sicherung lässt sich nicht lesen": 'cp() { case "$*" in */web.keep/*|*/web.old/*) return 1 ;; esac; command cp "$@"; }',
    "kein Umbenennen der Ordner": 'mv() { case "$*" in *web.keep*|*web.older*) return 1 ;; esac; command mv "$@"; }',
  };
  for (const [name, fault] of Object.entries(broken)) {
    const s = beforeSwap(t);
    bash(`${recoverFns}\nif install_web; then :; fi`, { DIR: s.dir });
    for (const attempt of [1, 2]) {
      const r = spawnSync("bash", ["-c", `set -euo pipefail\n${recoverFns}\n${fault}\n${recovery}`], { encoding: "utf8", env: { ...process.env, DIR: s.dir } });
      assert.deepEqual([r.status, /recovered|nothing/.test(r.stdout)], [7, false], `${name}, Versuch ${attempt}: ${r.stderr}`);
      assert.match(r.stderr, /vorige Web-App ließ sich nicht/);
      // Der alte Server läuft trotzdem, und nichts von vorher ist verloren.
      assert.match(r.stdout, /dc up -d --no-build based backup/);
      assert.equal(shown(s.dir, "src/.deployed-commit")[0], "alt");
      assert.ok(existsSync(join(s.dir, ".update-running")));
      const saved = ["web.keep", "web.old", "web.older"].map((folder) => files(s.dir, folder));
      for (const was of [s.running, s.old]) assert.ok(saved.some((now) => isDeepStrictEqual(now, was)), name);
    }
    assert.match(recover(s.dir), /recovered/);
    assert.deepEqual(leftover(s), [], name);
  }
});

test("Update: war web vorher leer oder lagen dort andere Dateien, liegt danach wieder genau das da, auch beim nächsten Mal (#1036)", (t) => {
  for (const [before, expected] of [["leerer Ordner", {}], ["andere Dateien", OTHER_FILES]]) {
    const s = beforeSwap(t, before);
    for (const attempt of [1, 2]) {
      if (attempt > 1) stage(s.dir);
      web(s.dir, "install_web");
      assert.deepEqual([files(s.dir, "web"), files(s.dir, "web.old")], [s.next, expected], before);
      assert.match(recover(s.dir), /recovered/);
      assert.deepEqual(files(s.dir, "web"), expected, `${before}, Versuch ${attempt}`);
      assert.deepEqual(leftover(s), [], `${before}, Versuch ${attempt}`);
    }
  }
});

test("Update: eine beschädigte oder unklare Sicherung wird nicht eingesetzt, und nichts geht verloren (#1036)", (t) => {
  const damage = {
    "eine Datei fehlt": ({ file }) => rmSync(file),
    "eine Datei ist anders": ({ file }) => writeFileSync(file, "kaputt"),
    "die Sicherung ist leer": ({ saved }) => { rmSync(saved, { recursive: true }); mkdirSync(saved); },
    "die Sicherung fehlt": ({ saved }) => rmSync(saved, { recursive: true }),
    "die Liste ist leer": ({ list }) => writeFileSync(list, ""),
    // So auch bei einem web.keep aus einem älteren Skript, das noch keine Liste schrieb.
    "die Liste fehlt": ({ list }) => rmSync(list),
  };
  // Vor dem letzten Umbenennen liegt die Sicherung in web.keep, danach in web.old.
  const cut = 'mv() { case "$*" in */web.keep\\ */web.old) exit 9 ;; esac; command mv "$@"; }\n';
  const names = ["web", "web.keep", "web.old", "web.older", "web.list"];
  // Der fehlende Index einer Web-App sieht aus wie ein Ordner, in dem nie eine lag.
  for (const [before, file] of [["Web-App", "index.html"], ["andere Dateien", "daten/notiz.txt"]]) for (const folder of ["web.keep", "web.old"]) {
    for (const [name, harm] of Object.entries(damage)) {
      const s = beforeSwap(t, before), saved = join(s.dir, folder), list = join(s.dir, "web.list"), what = `${before}, ${folder}: ${name}`;
      inTurn(s.dir, `${folder === "web.keep" ? cut : ""}if install_web; then :; fi`);
      assert.deepEqual(files(saved), s.running, what);
      const whole = { saved: join(s.dir, "heil"), list: readFileSync(list, "utf8") };
      execFileSync("cp", ["-Rp", saved, whole.saved]);
      harm({ saved, list, file: join(saved, file) });
      const found = names.map((n) => files(s.dir, n));
      for (const attempt of [1, 2]) {
        const r = spawnSync("bash", ["-c", `set -euo pipefail\n${recoverFns}\n${recovery}`], { encoding: "utf8", env: { ...process.env, DIR: s.dir } });
        assert.deepEqual([r.status, /recovered|nothing/.test(r.stdout)], [7, false], `${what}, Versuch ${attempt}: ${r.stderr}`);
        assert.match(r.stderr, /passt nicht zur Inhaltsliste[\s\S]*vorige Web-App ließ sich nicht/, what);
        // Der alte Server läuft, und jeder Ordner liegt noch da wie gefunden.
        assert.match(r.stdout, /dc up -d --no-build based backup/, what);
        assert.equal(shown(s.dir, "src/.deployed-commit")[0], "alt", what);
        assert.ok(existsSync(join(s.dir, ".update-running")), what);
        assert.deepEqual(names.map((n) => files(s.dir, n)), found, what);
      }
      rmSync(saved, { recursive: true, force: true });
      execFileSync("cp", ["-Rp", whole.saved, saved]);
      writeFileSync(list, whole.list);
      assert.match(recover(s.dir), /recovered/, what);
      assert.deepEqual(leftover(s), [], what);
    }
  }
});

test("Update: liegt in web nachweislich noch alles wie vorher, zählt das auch ohne brauchbare Sicherung (#1036)", (t) => {
  // Abgebrochen, bevor die neue Web-App etwas geändert hat.
  for (const before of Object.keys(BEFORE)) {
    const s = beforeSwap(t, before);
    inTurn(s.dir, "save_web");
    rmSync(join(s.dir, "web.keep"), { recursive: true });
    assert.match(recover(s.dir), /recovered/, before);
    assert.deepEqual(leftover(s), [], before);
  }
});

test("Update: ein neues backup.sh kommt an, und der Sicherungsdienst startet damit neu", (t) => {
  const run = (dir, started) => bash(
    `log() { echo "$*"; }\ndc() { if [ "$1" = ps ]; then echo id; else echo "dc $*"; fi; }\ndocker() { date -u -d "@$STARTED" +%FT%T.123456789Z; }\n${fn("deploy/update-server.sh", "adopt_scripts")}\nadopt_scripts "$DIR/src.old" "$DIR/src"`,
    { DIR: dir, STARTED: String(Math.floor(Date.now() / 1000) + started) },
  );
  const at = (mine) => {
    const dir = serverDir(t);
    put(dir, { "src.old/deploy/backup.sh": "alt", "src.old/deploy/restore.sh": "gleich", "src/deploy/backup.sh": "neu", "src/deploy/restore.sh": "gleich", "backup.sh": mine, "restore.sh": "gleich" });
    return dir;
  };
  const text = (dir) => readFileSync(join(dir, "backup.sh"), "utf8");

  const plain = at("alt");
  assert.match(run(plain, -60), /backup\.sh übernommen[\s\S]*dc restart backup/);
  assert.equal(text(plain), "neu");
  // Der Dienst läuft schon mit dem neuen Skript: kein weiterer Neustart.
  assert.equal(run(plain, 60), "");
  // Von Hand kopiert, aber nie neu gestartet.
  assert.match(run(at("neu"), -60), /^dc restart backup/);
  // Eine eigene Fassung bleibt.
  const own = at("eigen");
  assert.match(run(own, 60), /ist angepasst und bleibt/);
  assert.equal(text(own), "eigen");
});

test("Update: der Vermerk liegt, solange die neue Quelle ungeprüft an ihrem Platz ist", () => {
  const update = fn("deploy/update-server.sh", "cmd_update");
  // Auch die Reste eines früheren Tauschs: vorher weg, und web.older und web.list erst dann, wenn das Update gilt.
  const order = ['recover_interrupted', '"$DIR/web.keep" "$DIR/web.keep.part" "$DIR/web.older" "$DIR/web.list" "$DIR/web.list.part"\n', '> "$DIR/.update-running"', 'mv "$DIR/src" "$DIR/src.old-$old"', 'build_and_start "$repo"', 'rm -f "$DIR/.update-running"\n\n', 'rm -rf "$DIR/web.older" "$DIR/web.list"\n'].map((s) => update.indexOf(s));
  assert.ok(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), String(order));
});

test("Update: eine abgebrochene Sicherung verdrängt keine vollständige", (t) => {
  const dir = serverDir(t);
  for (const d of ["bin", "data", "root", "based-pre-update-x"]) mkdirSync(join(dir, d));
  for (const n of [1, 2, 3]) mkdirSync(join(dir, "root", `based-pre-update-2026-01-0${n}-000000`));
  mkdirSync(join(dir, "root/based-pre-update-2026-01-04-000000.partial"));
  for (const f of [".env", "docker-compose.yml", "data/based.sqlite"]) writeFileSync(join(dir, f), "x");
  const run = (copy) => {
    writeFileSync(join(dir, "bin/sqlite3"), `#!/bin/bash\ncase "$*" in *.backup*) ${copy} ;; *) echo ok ;; esac\n`, { mode: 0o755 });
    return spawnSync("bash", ["-c", `set -euo pipefail\nlog() { :; }\ndie() { exit 7; }\ndata_dir() { echo "$DIR/data"; }\ndeployed_commit() { echo alt; }\nKEEP_BACKUPS=3 BACKUP_ROOT=$DIR/root\n${fn("deploy/update-server.sh", "backup_data")}\nbackup_data; echo "$BK"`], { encoding: "utf8", env: { ...process.env, DIR: dir, PATH: `${join(dir, "bin")}:${process.env.PATH}` } });
  };
  const whole = () => readdirSync(join(dir, "root")).filter((f) => !f.endsWith(".partial"));
  assert.equal(run("exit 1").status, 7);
  assert.equal(whole().length, 3);
  const good = run('for a; do :; done; a=${a#*\\\'}; echo copy > "${a%\\\'}"');
  assert.equal(good.status, 0, good.stderr);
  assert.ok(existsSync(join(good.stdout.trim(), "based.sqlite")));
  assert.equal(whole().length, 3);
  assert.equal(readdirSync(join(dir, "root")).length, 3);
});

test("Web-App: scheitert der Tausch, bleiben die laufende App und ihr Rückweg", (t) => {
  const dir = serverDir(t);
  app(join(dir, "web"), "B");
  app(join(dir, "web.old"), "A");
  app(join(dir, "web.new"), "C");
  // Das Verschieben von index.html ist der letzte Schritt; genau einmal scheitern lassen.
  const once = 'mv() { if [ "$1" = -f ] && [ ! -e "$DIR/failed" ]; then : > "$DIR/failed"; return 1; fi; command mv "$@"; }';
  assert.throws(() => web(dir, `${once}\ninstall_web || exit 7`), { status: 7 });
  const versions = ["web", "web.old"].map((name) => [readFileSync(join(dir, name, "index.html"), "utf8"), ...readdirSync(join(dir, name, "assets"))]);
  assert.deepEqual(versions, [["B", "index-B.js"], ["A", "index-A.js"]]);
  assert.ok(!existsSync(join(dir, "web.keep")));
});

test("Update: ein Protokoll, das sich nicht schreiben lässt, hält das Skript nicht an", () => {
  const log = readFileSync(join(root, "deploy/update-server.sh"), "utf8").match(/^log\(\) .*$/m)[0];
  assert.equal(bash(`LOG=/nicht/da/update.log\n${log}\nlog "zurück" 2>/dev/null\necho weiter`), "weiter\n");
});

test("Rückweg: das Image lässt sich auch ohne laufenden Container bestimmen", () => {
  const fns = ["container_id", "image_repo"].map((n) => readFileSync(join(root, "deploy/update-server.sh"), "utf8").match(new RegExp(`^${n}\\(\\) \\{(?:.*\\}$|\\n[\\s\\S]*?^\\})`, "m"))[0]).join("\n");
  const repo = (ids, inspect) => bash(`die() { exit 7; }\ndc() { case "$1 $2" in "ps -aq") echo "${ids}" ;; "config --images") echo based-server-based ;; esac; }\ndocker() { ${inspect}; }\n${fns}\nimage_repo`).trim();
  assert.equal(repo("abc", 'echo "mine-based:latest"'), "mine-based");
  assert.equal(repo("", "return 1"), "based-server-based");
});

test("Rückweg: scheitert der Bau des alten Stands, bleibt alles für einen zweiten Versuch liegen", (t) => {
  const dir = serverDir(t);
  put(dir, { "src/v": "neu", "src.old-alt/v": "alt", "logs/x": "" });
  const run = (build) => spawnSync("bash", ["-c", `set -euo pipefail\nLOG=x RUN_FREE_MB=1 BACKUP_ROOT=x\nlog() { :; }\ndie() { echo "$*"; exit 7; }\nfree_mb() { echo 9; }\nwait_healthy() { :; }\ndc() { [ "$1" != build ] || ${build}; }\ndocker() { [ "$1 $2" != "image inspect" ]; }\n${webFns}\n${fn("deploy/update-server.sh", "restore_previous")}\nrestore_previous repo alt`], { encoding: "utf8", env: { ...process.env, DIR: dir } });
  const src = () => ["src/v", "src.old-alt/v", "src.failed/v"].map((f) => existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : undefined);
  assert.equal(run("return 1").status, 7);
  assert.deepEqual(src(), ["neu", "alt", undefined]);
  const again = run("return 0");
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(src(), ["alt", undefined, "neu"]);
});

test("Update: die Prüfung verlangt die Liste der gesicherten Dateien und einen Workspace mit Inhalt", (t) => {
  const dir = serverDir(t);
  put(dir, { "data/based.sqlite": "full", "bk/based.sqlite": "full" });
  const check = () => spawnSync("bash", ["-c", `set -euo pipefail\nBK=$DIR/bk\nlog() { :; }\nwait_healthy() { :; }\nhealth_url() { :; }\nhas_claude_token() { return 1; }\ndata_dir() { echo $DIR/data; }\ncurl() { echo 401; }\nhas_records() { if [ -s "$1" ]; then echo 1; else echo 0; fi; }\n${fn("deploy/update-server.sh", "verify_running")}\nif verify_running; then exit 0; else exit 7; fi`], { encoding: "utf8", env: { ...process.env, DIR: dir } }).status;
  assert.equal(check(), 7);
  put(dir, { "bk/files.txt": "based.sqlite\n" });
  assert.equal(check(), 0);
  put(dir, { "data/based.sqlite": "" });
  assert.equal(check(), 7);
});

test("Mac-Skript: lässt sich der neue Stand nicht laden, wird nichts Altes gebaut", (t) => {
  const dir = serverDir(t);
  const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" });
  mkdirSync(join(dir, "from"));
  git("init", "-q", "-b", "main", "from");
  git("-C", "from", "commit", "-q", "--allow-empty", "-m", "one");
  git("clone", "-q", "from", "src");
  const run = (ref) => spawnSync("bash", ["-c", `set -euo pipefail\nsay() { :; }\ndie() { exit 1; }\n${fn("scripts/update.sh", "prepare_source")}\ncommit=$(prepare_source)\necho "build $commit"`], { encoding: "utf8", env: { ...process.env, CACHE: dir, SRC: join(dir, "src"), HERE: dir, REF: ref } });
  assert.match(run("origin/main").stdout, /^build [0-9a-f]{40}\n$/);
  assert.equal(run("origin/fehlt").stdout, "");
  rmSync(join(dir, "from"), { recursive: true });
  assert.equal(run("origin/main").stdout, "");
});

test("Sicherung: der Stand für die App steht in zwei kleinen Dateien, lesbar für den Server", () => {
  const dir = mkdtempSync(join(tmpdir(), "based-status-"));
  try {
    const run = (call) => spawnSync("sh", ["-c", `set -u\numask 077\n${fn("deploy/backup.sh", "report").replaceAll("/status", `${dir}/status`)}\n${call}`], { encoding: "utf8" });
    // Ohne den Ordner (ältere docker-compose.yml): still nichts.
    assert.deepEqual([run("report ok checked").status, existsSync(join(dir, "status"))], [0, false]);
    mkdirSync(join(dir, "status"));
    assert.equal(run("report ok checked; report failed files").status, 0);
    assert.match(readFileSync(join(dir, "status/ok"), "utf8"), /^\d{10} checked\n$/);
    assert.match(readFileSync(join(dir, "status/failed"), "utf8"), /^\d{10} files\n$/);
    assert.equal(statSync(join(dir, "status/ok")).mode & 0o777, 0o644);
    assert.equal(existsSync(join(dir, "status/ok.tmp")), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Sicherung: ein ganzer Durchgang meldet Erfolg und Fehlschlag", () => {
  const dir = mkdtempSync(join(tmpdir(), "based-backup-run-"));
  try {
    for (const d of ["bin", "data/based.assets/ab", "backup", "status"]) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, "bin/sqlite3"), '#!/bin/sh\ncase "$*" in *.backup*) for a; do :; done; cp "$2" "${a#.backup }" ;; *) grep -q damaged "$1" && echo "row 1 missing" || echo ok ;; esac\n', { mode: 0o755 });
    // Statt zu warten, endet das Skript nach dem ersten Durchgang.
    writeFileSync(join(dir, "bin/sleep"), "#!/bin/sh\nkill $PPID\n", { mode: 0o755 });
    const src = readFileSync(join(root, "deploy/backup.sh"), "utf8").replaceAll("/data/", `${dir}/data/`).replaceAll("/backup/", `${dir}/backup/`).replaceAll("/status", `${dir}/status`);
    writeFileSync(join(dir, "backup.sh"), src);
    const once = (text) => {
      rmSync(join(dir, "status"), { recursive: true, force: true });
      mkdirSync(join(dir, "status"));
      writeFileSync(join(dir, "data/based.sqlite"), text);
      spawnSync("bash", [join(dir, "backup.sh")], { encoding: "utf8", timeout: 20_000, env: { PATH: `${join(dir, "bin")}:${process.env.PATH}` } });
      return ["ok", "failed"].map((f) => (existsSync(join(dir, "status", f)) ? readFileSync(join(dir, "status", f), "utf8").split(" ")[1].trim() : undefined));
    };
    assert.deepEqual(once("fine"), ["checked", undefined]);
    assert.deepEqual(once("damaged"), [undefined, "workspace"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
