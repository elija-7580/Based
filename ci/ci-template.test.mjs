// BSD-548: CI-Vorlage und Playwright-Setup – ein hängender Browser-Install bricht nach festem Zeitlimit mit klarer
// Meldung ab, statt den Job offen zu lassen; volle Läufe auf main werden nicht von jedem neuen Push abgebrochen.
// Läuft in ci/typecheck/run-ts.sh (node --test).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdtempSync, writeFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const yml = readFileSync(join(here, "github-actions-ci.yml"), "utf8");
const script = join(here, "playwright-install.sh");

/** Schritte der Vorlage als Textblöcke (Zeilen ab „      - “ bis zum nächsten Schritt oder Job). */
function steps(text) {
  const out = [];
  let cur = null;
  for (const line of text.split("\n")) {
    if (/^ {6}- /.test(line)) { if (cur) out.push(cur); cur = line + "\n"; }
    else if (/^ {0,4}\S/.test(line)) { if (cur) out.push(cur); cur = null; }
    else if (cur !== null) cur += line + "\n";
  }
  if (cur) out.push(cur);
  return out;
}

/** Ein Job der Vorlage als Text. */
function job(name) {
  const block = yml.split(/\n {2}(?=[a-z0-9-]+:\n)/).find((b) => b.startsWith(`${name}:`));
  assert.ok(block, `Job ${name} fehlt`);
  return block;
}

test("Vorlage: kein Browser-Install ohne das Skript, jeder mit eigenem Zeitlimit", () => {
  assert.doesNotMatch(yml, /playwright install/, "Browser nur über ci/playwright-install.sh holen");
  const installs = steps(yml).filter((s) => s.includes("ci/playwright-install.sh"));
  assert.ok(installs.length >= 3, "smoke, e2e und perf holen Browser über das Skript");
  for (const s of installs) assert.match(s, /timeout-minutes: \d+/, `Schritt ohne Zeitlimit:\n${s}`);
  const e2e = installs.find((s) => s.includes("matrix.browser"));
  assert.ok(e2e, "e2e holt nur den Browser seiner Matrix-Zeile");
  const limit = Number(/timeout-minutes: (\d+)/.exec(e2e)[1]);
  assert.ok(limit * 60 >= 2 * 300 + 2 * 150 + 30, "Zeitlimit des Schritts deckt die Wiederholungen des Skripts");
});

test("Vorlage: auf main bricht ein neuer Push den vollen Lauf nicht ab, andere Branches schon", () => {
  assert.match(yml, /cancel-in-progress: \$\{\{ github\.ref != 'refs\/heads\/main' \}\}/);
});

test("Vorlage: ohne Testlog sichert e2e das Ende des Playwright-Setups", () => {
  assert.match(yml, /tail -n 15 pw-install\.log/);
});

function fakePlaywright(body) {
  const dir = mkdtempSync(join(tmpdir(), "pw-fake-"));
  const bin = join(dir, "playwright");
  writeFileSync(bin, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(bin, 0o755);
  return { dir, bin };
}

function run(bin, dir, env = {}) {
  return spawnSync("bash", [script, "webkit"], {
    cwd: dir,
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, PW_BIN: bin, PW_RETRY_PAUSE: "0", PW_TRIES: "2", ...env },
  });
}

test("Skript: hängender Download bricht nach dem Zeitlimit mit ::error ab", () => {
  const { dir, bin } = fakePlaywright(`
case "$1" in
  --version) echo "Version 0.0.0" ;;
  install-deps) echo "All system dependencies are installed." ;;
  install) sleep 30 ;;
esac`);
  const t0 = Date.now();
  const r = run(bin, dir, { PW_DL_TIMEOUT: "1" });
  assert.equal(r.status, 1);
  assert.ok(Date.now() - t0 < 25_000, "bricht nach dem Zeitlimit ab, wartet nicht auf den hängenden Befehl");
  assert.match(r.stdout, /::warning title=Playwright-Setup::Browser-Download: hängt – nach 1 s abgebrochen \(Versuch 1\/2\)/);
  assert.match(r.stdout, /::error title=Playwright-Setup \(BSD-548\)::Browser-Download für \[webkit\] nach 2 Versuchen gescheitert/);
  assert.match(readFileSync(join(dir, "pw-install.log"), "utf8"), /::error/);
});

test("Skript: apt nur bei fehlenden Paketen; zweiter Versuch rettet einen Netzfehler", () => {
  const { dir, bin } = fakePlaywright(`
case "$1" in
  --version) echo "Version 0.0.0" ;;
  install-deps) [ "$2" = "--dry-run" ] && echo "All system dependencies are installed." || { echo "apt darf nicht laufen" >&2; exit 9; } ;;
  install) if [ -e tried ]; then echo "WebKit downloaded"; else touch tried; echo "ECONNRESET" >&2; exit 1; fi ;;
esac`);
  const r = run(bin, dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Systempakete schon vorhanden – apt übersprungen/);
  assert.match(r.stdout, /Browser-Download: Exit 1 \(Versuch 1\/2\)/);
  assert.match(r.stdout, /Browser-Download fertig in \d+ s \(Versuch 2\/2\)/);
});

test("Skript: fehlende Systempakete werden mit Zeitlimit installiert", () => {
  const { dir, bin } = fakePlaywright(`
case "$1" in
  --version) echo "Version 0.0.0" ;;
  install-deps) if [ "$2" = "--dry-run" ]; then echo "sudo -- sh -c apt-get install -y libicu74"; else sleep 30; fi ;;
  install) echo ok ;;
esac`);
  const r = run(bin, dir, { PW_DEPS_TIMEOUT: "1", PW_TRIES: "1" });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /::error title=Playwright-Setup \(BSD-548\)::Systempakete \(apt\) für \[webkit\] nach 1 Versuchen gescheitert \(hängt – nach 1 s abgebrochen\)/);
});

test("Vorlage: Job-Limit von e2e und perf liegt über Browser-Setup plus Testschritt", () => {
  for (const job of ["e2e", "perf"]) {
    const block = yml.split(/\n {2}(?=[a-z0-9-]+:\n)/).find((b) => b.startsWith(`${job}:`));
    assert.ok(block, `Job ${job} fehlt`);
    const limits = [...block.matchAll(/timeout-minutes: (\d+)/g)].map((m) => Number(m[1]));
    const [jobLimit, ...stepLimits] = limits;
    const install = steps(block).find((s) => s.includes("ci/playwright-install.sh"));
    const tests = steps(block).find((s) => /playwright test/.test(s));
    const n = (s) => Number(/timeout-minutes: (\d+)/.exec(s)[1]);
    assert.ok(stepLimits.length >= 2);
    assert.ok(jobLimit > n(install) + n(tests), `${job}: ${jobLimit} ≤ ${n(install)} + ${n(tests)}`);
  }
});

// BSD-612: Der Durchgang im Beta-Build überspringt sich ohne BASED_CHANNEL=beta – er muss im Merge-Check eigens laufen,
// lokal (run-ts.sh --fast) und in der CI (ts-fast), mit eigenem Port, damit kein Build ohne Beta-Kanal wiederverwendet wird.
test("Vorlage und run-ts: der Merge-Check läuft den Beta-Build-Durchgang mit BASED_CHANNEL=beta", () => {
  const block = job("smoke");
  const beta = steps(block).find((s) => /playwright test/.test(s) && s.includes("e2e/beta-"));
  assert.ok(beta, "smoke ohne Schritt für e2e/beta-*");
  assert.match(beta, /BASED_CHANNEL=beta/);
  assert.match(beta, /BASED_E2E_PORT=\d+/);
  // Der fertige Test-Build ist kein Beta-Build: dieser Schritt baut immer selbst.
  assert.doesNotMatch(beta, /BASED_E2E_DIST/);
  // Job-Limit deckt Browser-Setup, Bau, Smoke und Beta-Durchgang am Stück.
  const [jobLimit, ...stepLimits] = [...block.matchAll(/timeout-minutes: (\d+)/g)].map((m) => Number(m[1]));
  assert.ok(stepLimits.length >= 5, "Schritt ohne Zeitlimit");
  assert.ok(jobLimit >= stepLimits.reduce((a, b) => a + b, 0), `smoke: Job-Limit ${jobLimit} deckt ${stepLimits.join(" + ")} nicht`);
  const runTs = readFileSync(join(here, "typecheck", "run-ts.sh"), "utf8");
  const fast = /--fast\)([\s\S]*?);;/.exec(runTs.split('case "$mode" in').pop());
  assert.ok(fast, "run-ts.sh ohne --fast-Zweig");
  assert.match(fast[1], /@smoke/);
  assert.match(fast[1], /BASED_CHANNEL=beta[^\n]*e2e\/beta-/);
});

// 25.12.2026: Der Merge-Check besteht aus drei parallelen Teilen; „ts-fast“ ist das eine Ergebnis, auf das alle schauen.
test("Vorlage: ts-fast ist nur grün, wenn Typen, Lint, Unit-Tests in beiden Formaten, Smoke und Beta grün sind", () => {
  const fast = job("ts-fast");
  assert.match(fast, /needs: \[static, unit, smoke\]/);
  for (const part of ["static", "unit", "smoke"]) {
    assert.match(fast, new RegExp(`needs\\.${part}\\.result`));
    assert.doesNotMatch(job(part), /continue-on-error/, `${part} darf nicht still scheitern`);
  }
  assert.match(fast, /test "\$ALL" = "success success success"/);
  assert.match(job("static"), /typecheck && pnpm lint/);
  assert.match(job("static"), /node --test ci\/\*\.test\.mjs scripts\/handwriting\/score\.test\.mjs/);
  assert.match(job("static"), /fetch-depth: 2/);
  assert.match(job("static"), /github\.event\.pull_request\.base\.sha[\s\S]*git cat-file -e "\$BASE:ci\/design-allowlist\.json"[\s\S]*node ci\/design-guard\.mjs --base "\$BASE"/);
  assert.match(job("smoke"), /--grep @smoke/);
});

test("Vorlage: alle Unit-Teile laufen, Node einmal je Format, Laden nach Bedarf mit denselben Projekten wie lokal", () => {
  const unit = job("unit");
  const rows = [...unit.matchAll(/(records|lazy): "(1?)", shard: (\d+), total: (\d+) \}/g)];
  const step = steps(unit).find((s) => s.includes("pnpm test:unit"));
  assert.match(step, /BASED_PROPERTY_RECORDS: "\$\{\{ matrix\.records \}\}"/);
  assert.match(step, /BASED_LAZY_STORE: "\$\{\{ matrix\.lazy \}\}"/);
  assert.match(step, /SHARD: "\$\{\{ matrix\.shard \}\}\/\$\{\{ matrix\.total \}\}"/);
  const local = readFileSync(join(here, "typecheck/run-ts.sh"), "utf8");
  const projects = /BASED_LAZY_STORE=1 pnpm test:unit (.*)/.exec(local)[1];
  assert.equal(projects, "--project @based/core --project @based/sync --project @based/web --project @based/server");
  // Echten Shell-Schritt ausführen, nur pnpm und das Schreiben des Logs ersetzen.
  const script = step.split("run: |\n")[1];
  const run = (shard, lazy, fail = "") => spawnSync("bash", ["-e", "-c", `
    pnpm() { echo "$*"; [[ "$1" != "$FAIL" ]]; }
    tee() { cat; }
    ${script}`], { encoding: "utf8", env: { PATH: process.env.PATH, SHARD: shard, BASED_LAZY_STORE: lazy, FAIL: fail } });
  for (const mode of ["records", "records1", "lazy1"]) {
    const parts = rows.filter(([, key, value]) => key + value === mode);
    assert.ok(parts.length > 0, mode);
    for (const [i, [, , , n, total]] of parts.entries()) {
      assert.equal(Number(total), parts.length, mode);
      assert.equal(Number(n), i + 1, mode);
      const shard = n + "/" + total, lazy = mode === "lazy1";
      const r = run(shard, lazy ? "1" : "");
      assert.equal(r.status, 0, r.stderr);
      const expected = "test:unit --shard=" + shard + (lazy ? " " + projects : i === 0 ? "\ntest:node" : "");
      assert.equal(r.stdout.trim(), expected);
      assert.equal(run(shard, lazy ? "1" : "", "test:unit").status, 1, "Fehlschlag geht durch die Pipe");
    }
  }
  assert.equal(run("1/2", "", "test:node").status, 1);
});

test("Vorlage: der fertige Test-Build hat dieselben Schalter wie der Bau in playwright.config.ts", () => {
  const config = readFileSync(join(here, "../apps/web/playwright.config.ts"), "utf8");
  const wanted = [.../env: \{ (BASED_[^}]+) \}/.exec(config)[1].matchAll(/(\w+): ("[^"]*")/g)].map((m) => m.slice(1, 3)).sort();
  assert.ok(wanted.length > 0);
  assert.match(config, /BASED_LAZY_SHELL: process\.env\.BASED_CHANNEL === "beta" \? "off" : process\.env\.BASED_LAZY_SHELL \?\? "on"/);
  wanted.push(["BASED_LAZY_SHELL", '"on"']);
  wanted.sort();
  for (const [name, title] of [["smoke", "name: Test-Build"], ["e2e", "und App bauen"]]) {
    const build = steps(job(name)).find((s) => s.includes(title));
    assert.ok(build, `${name} baut die App nicht`);
    assert.deepEqual([.../env: \{ ([^}]+) \}/.exec(build)[1].matchAll(/(\w+): ("[^"]*")/g)].map((m) => m.slice(1, 3)).sort(), wanted, name);
  }
});

// 01.01.2027: Die Browser-Jobs warteten fast fünf Minuten auf „smoke“, ohne etwas daraus zu übernehmen.
test("Vorlage: die Browser-Jobs beginnen sofort, und erst „report“ verlangt Merge-Check und Browser", () => {
  assert.doesNotMatch(job("e2e"), /\n {4}needs:/);
  assert.match(job("report"), /needs: \[ts-fast, e2e, perf\]/);
  assert.match(job("report"), /\[ "\$FAST" = success \] && \[ "\$E2E" = success \]/);
});

test("Workflow und Vorlage sind gleich", () => {
  assert.equal(readFileSync(join(here, "../.github/workflows/ci.yml"), "utf8"), yml);
});

test("jeder Spec, der offline geht, läuft mit dem ausgelieferten Offline-Worker", () => {
  const dir = join(here, "../apps/web/e2e");
  const offline = readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".spec.ts")).map((f) => [f, readFileSync(join(dir, f), "utf8")]).filter(([, s]) => s.includes("setOffline"));
  assert.ok(offline.length >= 9);
  assert.deepEqual(offline.filter(([, s]) => !/await fullShell\(/.test(s)).map(([f]) => f), [], "fullShell aus e2e/full-shell.ts aufrufen");
});

// 26.12.2026: activity-log und add-device starteten ihren Server auf demselben Port; liefen beide zugleich, sprach der eine
// Test mit dem Server des anderen und scheiterte an dessen Token.
test("jeder E2E-Server hat seinen eigenen Port, in beiden Browsern", () => {
  const dir = join(here, "../apps/web/e2e");
  const used = new Map();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
    for (const line of readFileSync(join(dir, file), "utf8").split("\n")) {
      const sum = /= 20_000 \+ (.*)$/.exec(line)?.[1];
      if (!sum) continue;
      const numbers = (text) => [...text.matchAll(/(?<![\w"])\d[\d_]*/g)].map((m) => Number(m[0].replaceAll("_", "")));
      const webkit = numbers(/browserName === "webkit" \? ([\d_]+)/.exec(sum)?.[1] ?? "0")[0];
      const offsets = numbers(sum.replace(/\(browserName [^)]*\)/, "").replace(/\/\/.*$/, ""));
      for (const port of new Set((offsets.length ? offsets : [0]).flatMap((n) => [n, n + webkit]))) {
        assert.ok(!used.has(port), `${file} und ${used.get(port)} benutzen beide 20000 + Webport + ${port}`);
        used.set(port, file);
      }
    }
  }
  assert.ok(used.size > 30, "die Zeilen mit den Ports wurden nicht gefunden");
});

test("Vorlage: Entwürfe bekommen den Merge-Check, aber weder Browser-Matrix noch Status", () => {
  assert.match(yml, /types: \[opened, synchronize, reopened, ready_for_review\]/);
  const condition = (name) => /\n {4}if: (.*)/.exec(job(name))[1];
  for (const name of ["e2e", "report"]) assert.match(condition(name), /!github\.event\.pull_request\.draft/, name);
  for (const name of ["static", "unit", "smoke", "ts-fast"]) assert.doesNotMatch(condition(name), /draft/, name);
});

test("Vorlage: Hell und Dunkel werden nur in Pull Requests auf die Browser verteilt", () => {
  assert.match(job("e2e"), /BASED_THEME_SPLIT: "\$\{\{ github\.event_name == 'pull_request' && '1' \|\| '' \}\}"/);
  assert.equal(yml.match(/BASED_THEME_SPLIT/g).length, 1);
});

test("Vorlage: der Status nennt den Umfang des Laufs", () => {
  assert.match(job("report"), /SCOPE: \$\{\{ github\.event_name == 'pull_request' && 'Pull Request [^']+' \|\| 'voll' \}\}/);
  assert.match(job("report"), /Umfang: \$SCOPE/);
});
