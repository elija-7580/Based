// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Versionen für alle: was hinausdarf (ci/release-check.mjs), das Server-Paket (deploy/release-bundle.mjs), sein
// upgrade.sh und der Ablauf .github/workflows/release.yml. Das echte Image prüft deploy/smoke-test.sh in der CI.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { IMAGE, releaseCompose, releaseEnv, writeBundle } from "../deploy/release-bundle.mjs";
import { verifyDay } from "./automation-day.mjs";
import { compare, notesVersion, problems } from "./release-check.mjs";
import * as next from "./next-check.mjs";

const root = new URL("..", import.meta.url).pathname;
const read = (file) => readFileSync(join(root, file), "utf8");
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), "based-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Synthetic records exercise the verifier only. They are never used as release evidence.
function dayFixture(mode = "") {
  const revision = "a".repeat(40), begin = Date.UTC(2026, 11, 1);
  const pilot = mode === "--pilot", simulated = mode === "--simulate";
  const rounds = pilot ? 1 : 24, interval = pilot ? 300_000 : 3_600_000;
  const at = n => new Date(begin + (simulated ? n : n * interval)).toISOString();
  const progress = n => ({ expected: n, done: n, calls: n, mcp: n, sent: 0 });
  const rows = [{ at: at(0), phase: "start", revision, begin, rounds, interval }];
  for (let number = 1; number <= rounds; number++) {
    rows.push({ at: at(number - 1), phase: "events", number, ...progress(7 * number - 1) });
    rows.push({ at: at(number), phase: "hour", number, ...progress(7 * number) });
  }
  rows.push({ at: at(rounds), phase: simulated ? "simulation-complete" : "complete",
    elapsedMs: simulated ? rounds : rounds * interval, ...progress(rounds * 7),
    counts: { "page.created": rounds, "row.created": rounds, "mail.received": rounds,
      "calendar.event": rounds, "capture.received": rounds, "github.issue": rounds, time: rounds } });
  const evidence = () => ({ exitCode: 0, restarts: 0, startedAt: at(0), finishedAt: at(rounds),
    log: rows.map(row => JSON.stringify({ pilot, simulated, ...row })).join("\n") + "\n" });
  return { rows, revision, evidence };
}

test("Dauertest: Vorläufe und echter Tag bleiben getrennt, auch bei gleichem Commit", () => {
  for (const mode of ["", "--pilot", "--simulate"]) {
    const { revision, evidence } = dayFixture(mode);
    verifyDay(revision, mode, evidence());
    for (const other of ["", "--pilot", "--simulate"]) if (other !== mode)
      assert.throws(() => verifyDay(revision, other, evidence()));
    assert.throws(() => verifyDay("b".repeat(40), mode, evidence()));
    assert.throws(() => verifyDay(revision, mode, { ...evidence(), exitCode: 1 }));
    assert.throws(() => verifyDay(revision, mode, { ...evidence(), restarts: 1 }));
  }
});

test("Dauertest: der Exitcode nach complete zählt, auch wenn docker wait selbst erfolgreich ist", t => {
  const dir = folder(t), id = "b".repeat(64);
  const { revision, evidence } = dayFixture();
  const { startedAt, finishedAt, log } = evidence();
  writeFileSync(join(dir, "docker"), `#!/bin/bash
case "$1" in
  inspect) case "$5" in
    *StartedAt*) echo "${startedAt} ${finishedAt} 0" ;;
    *) echo "/based-day-aaaaaaaa none true false" ;;
  esac ;;
  wait) echo "$CONTAINER_EXIT" ;;
  logs) cat "$FIXTURE" ;;
  *) exit 2 ;;
esac`, { mode: 0o755 });
  const fixture = join(dir, "checkpoints");
  writeFileSync(fixture, log);
  for (const exit of [0, 137]) {
    const r = spawnSync(process.execPath, [join(root, "ci/automation-day.mjs"), revision, id], {
      encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, CONTAINER_EXIT: String(exit), FIXTURE: fixture },
    });
    assert.equal(r.status, exit === 0 ? 0 : 1, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { id, revision, mode: "day", ...evidence(), exitCode: exit });
  }
});

test("Dauertest: keine Lücken, Wiederholungen, verkürzte Zeit, fehlenden Quellen oder versandten Mails", () => {
  for (const change of [
    rows => rows.pop(), rows => rows.splice(7, 1), rows => { rows[14] = rows[12]; },
    rows => { rows[11].simulated = true; }, rows => { rows[12].calls++; },
    rows => { rows[13].sent++; }, rows => { rows[14].at = rows[1].at; },
    rows => { rows.at(-1).elapsedMs--; }, rows => { rows[0].begin++; },
    rows => { rows.at(-1).mcp--; }, rows => { rows.at(-1).done--; },
    rows => { rows.at(-1).counts.time--; rows.at(-1).counts["mail.received"]++; },
    rows => { delete rows.at(-1).counts["row.created"]; rows.at(-1).counts.extra = 24; },
  ]) {
    const { rows, revision, evidence } = dayFixture();
    change(rows);
    assert.throws(() => verifyDay(revision, "", evidence()), String(change));
  }
});

test("Prüfung: nur höhere Versionen mit eigenen Notizen, von main, mit grünem Merge-Check", () => {
  const good = { version: "1.0.10", tags: ["stable-v1.0.9", "stable-v1.0.2", "stable-latest", "next-0.1.900", "beta-v2.0.0", ""], notes: "# x\n\n## 1.0.10\n\n- a\n\n## 1.0.9\n", onMain: true, check: "success" };
  assert.deepEqual(problems(good), []);
  assert.deepEqual(problems({ ...good, tags: [] }), []);
  assert.match(problems({ ...good, version: "1.0.9" })[0], /not newer/);
  assert.match(problems({ ...good, version: "1.0.11" })[0], /for 1\.0\.10, not 1\.0\.11/);
  assert.match(problems({ ...good, onMain: false })[0], /not on main/);
  for (const check of [undefined, "failure", "cancelled", "skipped"]) assert.match(problems({ ...good, check })[0], /not success/);
  for (const version of ["", "v1.0.0", "1.0", "01.0.0", "1.0.0-rc1", "$(id)"]) assert.equal(problems({ ...good, version }).length, 1);
  assert.ok(compare("1.10.0", "1.9.9") > 0 && compare("2.0.0", "10.0.0") < 0);
});

test("Prüfung: der Name des Merge-Checks stimmt mit ci.yml überein", async () => {
  const { CHECK_NAME } = await import("./release-check.mjs");
  assert.ok(read(".github/workflows/ci.yml").includes(`name: ${CHECK_NAME}\n`));
});

test("Based Next: nur ein neuerer Stand von main mit grünem vollem Lauf", () => {
  const good = { onMain: true, full: "success", last: "next-0.1.9", relation: "newer", changed: true, manual: false };
  assert.deepEqual(next.problems(good), []);
  assert.deepEqual(next.problems({ ...good, last: undefined, changed: false }), []);
  assert.match(next.problems({ ...good, onMain: false })[0], /not on main/);
  for (const full of [undefined, "failure"]) assert.match(next.problems({ ...good, full })[0], /not success/);
  for (const manual of [true, false]) assert.match(next.problems({ ...good, relation: "older", manual })[0], /not newer/);
  // Nichts an der App geändert: von selbst kein Bau, von Hand schon.
  assert.match(next.problems({ ...good, changed: false })[0], /nothing in the app/);
  assert.deepEqual(next.problems({ ...good, changed: false, manual: true }), []);

  // Pull Requests, abgebrochene Läufe und Läufe mit „only“ (ohne den Job) sind kein voller Lauf; der neueste zählt.
  const run = (id, full, event = "push", conclusion = full) => ({ id, event, conclusion, full });
  assert.equal(next.fullResult([]), undefined);
  assert.equal(next.fullResult([run(3, "success", "pull_request"), run(4, undefined, "workflow_dispatch", "success"), run(5, "failure", "push", "cancelled")]), undefined);
  assert.equal(next.fullResult([run(2, "success"), run(1, "failure")]), "success");
  assert.equal(next.fullResult([run(1, "success"), run(2, "failure", "workflow_dispatch")]), "failure");

  assert.equal(next.newestTag(["next-latest", "next-0.1.99", "next-0.1.735", "v9.0.0", "next-0.1.8-x", ""]), "next-0.1.735");
  assert.equal(next.newestTag(["", "next-latest"]), undefined);
  for (const f of ["apps/web/src/a.ts", "apps/server/src/main.ts", "packages/core/x.ts", "pnpm-lock.yaml"]) assert.ok(next.inApp(["docs/a.md", f]), f);
  assert.ok(!next.inApp(["", "docs/a.md", "apps/server/test/a.ts", "ci/next-check.mjs", ".github/workflows/ci.yml"]));
});

test("Based Next: der Ablauf baut erst nach dem Testlauf und genau den geprüften Commit", () => {
  const wf = read(".github/workflows/desktop.yml"), ci = read(".github/workflows/ci.yml");
  const on = wf.slice(wf.indexOf("\non:"), wf.indexOf("\npermissions:"));
  assert.match(on, /workflow_run:\n {4}workflows: \[CI\]\n {4}types: \[completed\]\n {4}branches: \[main\]/);
  assert.doesNotMatch(on, /^ {2}(push|schedule|pull_request)/m);
  assert.match(ci, /^name: CI$/m);
  assert.ok(ci.includes(`name: ${next.FULL_RUN}\n`));
  const [check, mac] = wf.split("\n  mac:\n");
  assert.match(check, /workflow_run\.conclusion == 'success'/);
  assert.match(mac, /needs: check\n {4}if: needs\.check\.outputs\.build == 'true'/);
  assert.match(mac, /ref: \$\{\{ needs\.check\.outputs\.commit \}\}/);
  // GITHUB_SHA wäre der neueste Commit von main; nur für den Bau wird es auf den geprüften gesetzt.
  assert.deepEqual(mac.match(/^.*GITHUB_SHA.*$/gm).filter((l) => !l.trim().startsWith("#")).map((l) => l.trim()), ['export GITHUB_SHA="$COMMIT"']);
  assert.doesNotMatch(wf, /run:[^\n]*\$\{\{ *(inputs|github\.event)/);
});

test("Ablauf: nur von Hand, ohne Haken wird nichts veröffentlicht, latest.json kommt zuletzt", () => {
  const wf = read(".github/workflows/release.yml");
  const on = wf.slice(wf.indexOf("\non:"), wf.indexOf("\nconcurrency:"));
  assert.match(on, /workflow_dispatch:/);
  assert.doesNotMatch(on, /push:|schedule:|pull_request/);
  assert.match(on, /publish: \{[^}]*default: false/);
  // Jeder Schritt, der etwas nach außen gibt, hängt an „publish“.
  const [before, publish] = wf.split("\n  publish:\n");
  assert.match(publish, /^ {4}if: inputs\.publish$/m);
  assert.match(publish, /needs: \[check, mac, server\]/);
  assert.doesNotMatch(before, /gh release|imagetools/);
  assert.match(before, /if: inputs\.publish\n[\s\S]{0,200}docker login[\s\S]{0,200}docker push/);
  assert.equal(before.split("docker push").length, 2);
  assert.ok(publish.lastIndexOf("dist/latest.json") > publish.lastIndexOf("gh release create"));
  // Eingaben gehen als Umgebung hinein, nie als Text in ein Skript.
  assert.doesNotMatch(wf, /run:[^\n]*\$\{\{ *inputs/);
});

test("Server-Paket: dieselbe Compose-Datei mit fertigem Image, ohne Bau", () => {
  const source = read("deploy/docker-compose.yml"), out = releaseCompose(source);
  assert.doesNotMatch(out, /build:|dockerfile|BASED_BUILD/);
  assert.ok(out.includes(`    image: ${IMAGE}:\${BASED_VERSION:?`));
  // Der Browser der Agenten hat kein fertiges Image: Dienst, Volumes, Netz und Socket fehlen ganz.
  assert.match(source, /^ {2}browser:$/m);
  assert.doesNotMatch(out, /browser-(socket|data)|BASED_BROWSER|^ {2}browser:|profiles:.*browser/m);
  // Alles andere ist gleich: Härtung, Ports, Volumes, Dienste.
  const body = (s) => s.slice(s.indexOf("services:")).split("\n");
  const own = new Set(body(source));
  assert.deepEqual(body(out).filter((l) => !own.has(l)).map((l) => l.trim().split(":")[0]), ["image"]);
  const service = source.slice(source.indexOf("  # Browser der Agenten (docs/"), source.indexOf("  backup:\n")).split("\n").length - 1;
  assert.equal(body(source).length - body(out).length, 6 + service + 8);
  assert.throws(() => releaseCompose("services:\n  based:\n    image: x\n"), /expected the browser service/);
  assert.throws(() => releaseCompose(source.replace("dockerfile: deploy/Dockerfile", "dockerfile: x")), /expected exactly once/);
  const env = releaseEnv(read("deploy/.env.example"), "1.2.3");
  assert.match(env, /^BASED_VERSION=1\.2\.3$/m);
  assert.doesNotMatch(env, /BASED_BUILD/);
  // Kein Claude-Abo-Token in der Version für alle; wer selbst baut, behält ihn.
  for (const text of [out, env, read("deploy/release/README.md")]) assert.doesNotMatch(text, /OAUTH_TOKEN|setup-token|BASED_CODING_ENV/);
  assert.match(source, /BASED_CODING_ENV: claude=CLAUDE_CODE_OAUTH_TOKEN/);
});

test("Server-Paket: vollständig, Prüfsumme stimmt, alles aus der Anleitung liegt bei", (t) => {
  const out = folder(t);
  writeBundle("1.2.3", out);
  execFileSync("sha256sum", ["-c", "based-server-1.2.3.tar.gz.sha256"], { cwd: out });
  execFileSync("tar", ["-xzf", "based-server-1.2.3.tar.gz"], { cwd: out });
  const dir = join(out, "based-server");
  assert.deepEqual(readdirSync(dir).sort(), [".env.example", "Caddyfile", "LICENSE", "README.md", "backup.sh", "docker-compose.yml", "restore.sh", "upgrade.sh"]);
  for (const mounted of readFileSync(join(dir, "docker-compose.yml"), "utf8").matchAll(/- \.\/(\S+?):/g)) assert.ok(existsSync(join(dir, mounted[1])), mounted[1]);
  assert.throws(() => writeBundle("latest", out), /not a version/);
});

test("Fertiges Image: ohne die CLIs der Anbieter, die jeder selbst holt", () => {
  const build = read("deploy/build-image.sh");
  assert.match(build, /BASED_AGENT_CLIS=0 --build-arg BASED_EXTRA_CLIS= /);
  assert.match(build, /--build-arg BASED_CHANNEL=stable /);
  assert.match(read("deploy/Dockerfile"), /^ARG BASED_CHANNEL=""$[\s\S]*BASED_CHANNEL=\$BASED_CHANNEL$/m);
  assert.match(read("deploy/Dockerfile"), /ENV PATH=\$PATH:\/data\/clis\/bin/);
  const unknown = spawnSync("sh", [join(root, "deploy/clis.sh"), "nope"], { encoding: "utf8" });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /unknown: nope/);
});

/** upgrade.sh in einem ausgepackten Paket; `docker` ist nachgestellt und merkt sich, welche Version gestartet wurde. */
function server(t, { broken = [], services = "based\nbackup" } = {}) {
  const dir = folder(t), releases = join(dir, "releases");
  for (const v of ["1.0.0", "1.1.0"]) writeBundle(v, join(releases, `stable-v${v}`));
  mkdirSync(join(releases, "stable-latest"));
  writeFileSync(join(releases, "stable-latest/version.txt"), "1.1.0\n");
  execFileSync("tar", ["-xzf", join(releases, "stable-v1.0.0/based-server-1.0.0.tar.gz")], { cwd: dir });
  const here = join(dir, "based-server");
  writeFileSync(join(here, ".env"), "BASED_VERSION=1.0.0\nBASED_TOKEN=secret & more\n", { mode: 0o600 });
  mkdirSync(join(dir, "bin"));
  const bin = (name, text) => writeFileSync(join(dir, "bin", name), `#!/bin/bash\n${text}\n`, { mode: 0o755 });
  bin("sleep", "exit 0");
  bin("docker", `echo "$(sed -n 's/^BASED_VERSION=//p' .env) $*" | head -n1 | cut -c1-70 >> ${dir}/calls
case "$1 $2" in
  "compose config") echo '"name": "x_based-data"' ;;
  "compose ps") [ "$3" = -q ] && echo id || printf '${services.replace("\n", "\\n")}\\n' ;;
  "run --rm") for a; do case "$a" in *:/copy) echo data > "\${a%:/copy}/based.sqlite" ;; esac; done; [ ! -e ${dir}/no-copy ] ;;
  "inspect -f") v=$(sed -n 's/^BASED_VERSION=//p' .env); case " ${broken.join(" ")} " in *" $v "*) echo unhealthy ;; *) echo healthy ;; esac ;;
  "compose -f") [ ! -e ${dir}/no-image ] ;;
esac`);
  const run = (...args) => spawnSync("bash", [join(here, "upgrade.sh"), ...args], { encoding: "utf8", env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, BASED_RELEASES: `file://${releases}`, BASED_UPGRADE_TRIES: "2" } });
  return { dir, here, run, env: () => readFileSync(join(here, ".env"), "utf8"), calls: () => (existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8") : "") };
}

test("Server-Update: Daten kopiert, neue Dateien, nur die laufenden Dienste, eigene Einstellungen bleiben", (t) => {
  const s = server(t);
  writeFileSync(join(s.here, "Caddyfile"), "mine");
  writeFileSync(join(s.here, "backup.sh"), "old");
  const r = s.run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Running 1\.1\.0/);
  assert.equal(s.env(), "BASED_VERSION=1.1.0\nBASED_TOKEN=secret & more\n");
  assert.match(s.calls(), /1\.1\.0 compose up -d based backup\n/);
  assert.match(s.calls(), /1\.1\.0 compose restart backup\n/);
  assert.ok(s.calls().indexOf("run --rm") < s.calls().indexOf("up -d"));
  assert.equal(readFileSync(join(s.here, "Caddyfile"), "utf8"), "mine");
  assert.equal(readFileSync(join(s.here, "backup.sh"), "utf8"), read("deploy/backup.sh"));
  const [copy] = readdirSync(join(s.here, "backups"));
  assert.match(copy, /^1\.0\.0-/);
  assert.equal(readFileSync(join(s.here, "backups", copy, "backup.sh"), "utf8"), "old");
  assert.match(readFileSync(join(s.here, "backups", copy, ".env"), "utf8"), /BASED_VERSION=1\.0\.0/);
  assert.deepEqual(readdirSync(s.here).filter((f) => f.startsWith(".upgrade")), []);
  assert.match(s.run().stdout, /Already on 1\.1\.0/);
});

test("Server-Update: antwortet die neue Version nicht, läuft wieder die alte mit ihren Dateien", (t) => {
  const s = server(t, { broken: ["1.1.0"], services: "based" });
  writeFileSync(join(s.here, "backup.sh"), "old");
  const r = s.run("1.1.0");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /back on 1\.0\.0/);
  assert.match(s.env(), /BASED_VERSION=1\.0\.0\n/);
  assert.equal(readFileSync(join(s.here, "backup.sh"), "utf8"), "old");
  assert.match(s.calls(), /1\.1\.0 compose up -d based\n[\s\S]*1\.0\.0 compose up -d based\n/);
});

test("Server-Update: ohne Image, ohne Kopie, bei falscher Prüfsumme oder älterer Version ändert sich nichts", (t) => {
  const untouched = (s, r, why) => {
    assert.equal(r.status, 1);
    assert.match(r.stderr, why);
    assert.match(s.env(), /BASED_VERSION=1\.0\.0\n/);
    assert.doesNotMatch(s.calls(), /up -d/);
    assert.ok(!existsSync(join(s.here, "backups")) || readdirSync(join(s.here, "backups")).length === 0);
  };
  const image = server(t);
  writeFileSync(join(image.dir, "no-image"), "");
  untouched(image, image.run(), /cannot fetch the image/);
  const copy = server(t);
  writeFileSync(join(copy.dir, "no-copy"), "");
  untouched(copy, copy.run(), /cannot copy your data/);
  const damaged = server(t);
  writeFileSync(join(damaged.dir, "releases/stable-v1.1.0/based-server-1.1.0.tar.gz"), "x");
  untouched(damaged, damaged.run(), /damaged/);
  const other = server(t);
  untouched(other, other.run("0.9.0"), /older than/);
  untouched(other, other.run("1.2.0"), /cannot download/);
  untouched(other, other.run("latest"), /not a version/);
});

test("Notizen: der oberste Abschnitt ist eine Version", () => {
  assert.match(notesVersion(read("docs/releases/RELEASE_NOTES.md")), /^\d+\.\d+\.\d+$/);
});

test("Internal distribution keeps installers and the built web app out of public artifacts", () => {
  const desktop = read(".github/workflows/desktop.yml");
  assert.doesNotMatch(desktop, /actions\/upload-artifact|gh release (upload|edit)|releases\/download\//);
  const create = desktop.match(/^\s*gh release create .*$/gm);
  assert.equal(create?.length, 1);
  assert.match(create[0], / --draft(?: |$)/);
  assert.doesNotMatch(read(".github/workflows/android.yml"), /name: based-android|path: .*\.apk/);
  assert.doesNotMatch(read(".github/workflows/ci.yml"), /name: web-dist/);
  assert.doesNotMatch(read("README.md"), /releases\/download\//);
});
