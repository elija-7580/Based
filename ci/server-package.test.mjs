// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Server-Paket der Mac-App: was hineinkommt, wann es entsteht und dass die App es annimmt.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { verifyMinisign } from "../apps/desktop/sidecar/server-update/minisign.mjs";
import { openManifest, relation } from "../apps/desktop/sidecar/server-update/package.mjs";
import { signer } from "../apps/desktop/test/server-update-rig.mjs";
import { inServer } from "./next-check.mjs";
import { signMinisign } from "./minisign-sign.mjs";
import { checkWeb, describe, lastPublished, manifestOf, protocolOf, seal, SOURCE } from "./server-package.mjs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const NEW = "b".repeat(40), OLD = "a".repeat(40);

test("Paket: die App nimmt an, was die CI baut, und nur mit dem eigenen Schlüssel", () => {
  const s = signer();
  const text = JSON.stringify(manifestOf({ commit: NEW, protocol: 3, history: [`${NEW} 20`, `${OLD} 10`], files: { source: Buffer.from("s"), web: Buffer.from("w") } }));
  const m = openManifest(seal(text, s.seal(text) + "\n", s.key), s.key);
  assert.deepEqual([m.commit, m.protocol, m.dates.get(OLD), relation(m, OLD)], [NEW, 3, 10, "older"]);
  assert.throws(() => seal(text, signer().seal(text), s.key), /package-invalid/);
});

test("Paket: enthält alles, was das Dockerfile aus dem Repo kopiert", () => {
  const copied = read("deploy/Dockerfile").split("\n").filter((l) => /^COPY /.test(l) && !l.includes("--from="))
    .flatMap((l) => l.split(/\s+/).slice(1).filter((w) => !w.startsWith("--")).slice(0, -1)).map((p) => p.replace(/^\.\//, "").replace(/\/$/, ""));
  assert.ok(copied.length > 0);
  for (const p of copied) assert.ok(SOURCE.some((s) => p === s || p.startsWith(`${s}/`)), `${p} fehlt im Paket`);
  for (const f of ["deploy/a.sh", "deploy/Dockerfile", "apps/server/src/main.ts", "apps/web/src/a.ts", "packages/sync/src/a.ts", "pnpm-lock.yaml"]) assert.ok(inServer([f]), f);
  assert.ok(!inServer(["", "docs/a.md", "apps/desktop/sidecar/main.ts", "ci/next-check.mjs"]));
  assert.equal(protocolOf(read("packages/sync/src/client.ts")), 3);
});

test("Ablauf: nur nach vollem, grünem Lauf auf main, veröffentlicht nur mit Freigabe, Schlüssel nur beim Signieren", () => {
  const wf = read(".github/workflows/server-package.yml");
  const on = wf.slice(wf.indexOf("\non:"), wf.indexOf("\npermissions:"));
  assert.match(on, /workflow_run:\n {4}workflows: \[CI\]\n {4}types: \[completed\]\n {4}branches: \[main\]/);
  assert.doesNotMatch(on, /^ {2}(push|schedule|pull_request)/m);
  const [head, rest] = wf.split("\n  build:\n"), [build, publish] = rest.split("\n  publish:\n");
  assert.match(head, /permissions:\n {2}contents: read\n/);
  // Die gebaute Web-App wird öffentlich: ohne Freigabe (Repository-Variable) läuft kein Job, also auch kein Artefakt.
  assert.match(head, /if: >-\n {6}vars\.BASED_SERVER_PACKAGES == 'true' && github\.ref == 'refs\/heads\/main' &&\n {6}\(github\.event_name/);
  assert.match(build, /needs: check\n/);
  assert.match(publish, /needs: \[check, build\]\n/);
  assert.match(head, /workflow_run\.conclusion == 'success'/);
  assert.match(head, /next-check\.mjs --commit "\$COMMIT" .*--line server/);
  assert.doesNotMatch(head + build, /secrets\.|contents: write/);
  assert.match(build, /if: needs\.check\.outputs\.build == 'true'/);
  assert.equal(publish.match(/secrets\./g).length, 1);
  for (const job of [build, publish]) assert.match(job, /ref: \$\{\{ needs\.check\.outputs\.commit \}\}/);
  // Die Beschreibung kommt nach den Archiven, der Vergleich mit dem veröffentlichten Stand davor.
  const order = ["server-package.mjs describe", "server-package.mjs sign", "server-package.mjs last", "merge-base --is-ancestor", 'package/source-$COMMIT.tar.gz', "--clobber package/server-update.json"].map((s) => publish.indexOf(s));
  assert.ok(order.every((n, i) => n > 0 && (i === 0 || n > order[i - 1])), String(order));
  // Neben dem Schlüssel und für die Quelle läuft kein Code aus Paketen; build liefert nur die Web-App.
  assert.doesNotMatch(publish, /pnpm|npm |npx|corepack/);
  assert.doesNotMatch(build, /server-package\.mjs (describe|sign)/);
  // Ob schon etwas veröffentlicht ist, entscheidet nur „last“: Es bricht bei jedem anderen Fehler ab.
  assert.match(head, /LAST="\$\(node ci\/server-package\.mjs last\)"/);
  assert.doesNotMatch(wf, /gh release download|gh release view server-latest >/);
  assert.doesNotMatch(wf, /run:[^\n]*\$\{\{ *(inputs|github\.event)/);
});

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), "server-package-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const webArchive = (dir, commit, fill) => {
  const web = join(dir, `web-${commit}`);
  mkdirSync(web);
  writeFileSync(join(web, "index.html"), "<html>");
  fill?.(web);
  execFileSync("tar", ["-czf", join(dir, `web-${commit}.tar.gz`), "-C", web, "."]);
  return join(dir, `web-${commit}.tar.gz`);
};

test("Veröffentlichen: die Quelle kommt aus dem Commit, nicht aus dem Artefakt", (t) => {
  const dir = folder(t), repo = join(dir, "repo"), built = join(dir, "built"), out = join(dir, "out");
  const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { cwd: repo, encoding: "utf8" }).trim();
  for (const d of [repo, built]) mkdirSync(d);
  git("init", "-q");
  for (const f of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json", "LICENSE", "apps/server/a.ts", "deploy/update-server.sh"]) {
    mkdirSync(join(repo, f, ".."), { recursive: true });
    writeFileSync(join(repo, f), "from git\n");
  }
  mkdirSync(join(repo, "packages/sync/src"), { recursive: true });
  writeFileSync(join(repo, "packages/sync/src/client.ts"), "export const MAX_SYNC_PROTOCOL = 7;\n");
  git("add", ".");
  git("commit", "-qm", "one");
  const commit = git("rev-parse", "HEAD");
  // Der Arbeitsordner und das Artefakt sind verändert: Beides darf nicht ins Paket.
  writeFileSync(join(repo, "deploy/update-server.sh"), "evil\n");
  webArchive(built, commit);
  writeFileSync(join(built, `source-${commit}.tar.gz`), "evil");
  writeFileSync(join(built, "manifest.json"), "evil");
  describe(commit, built, out, repo);
  assert.equal(execFileSync("tar", ["-xzOf", join(out, `source-${commit}.tar.gz`), "deploy/update-server.sh"], { encoding: "utf8" }), "from git\n");
  const m = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
  assert.deepEqual([m.commit, m.protocol, m.history.split(" ")[0]], [commit, 7, commit]);
  assert.deepEqual(readdirSync(out).sort(), ["manifest.json", `source-${commit}.tar.gz`, `web-${commit}.tar.gz`]);
});

test("Veröffentlichen: ein Web-Archiv mit Verknüpfungen wird abgelehnt", (t) => {
  const dir = folder(t);
  checkWeb(webArchive(dir, NEW));
  assert.throws(() => checkWeb(webArchive(dir, OLD, (web) => symlinkSync("/etc", join(web, "x")))), /other than files/);
});

test("Letzter Stand: nur ein eindeutig fehlendes Release heißt „noch keins“", () => {
  const s = signer();
  const text = JSON.stringify(manifestOf({ commit: NEW, protocol: 3, history: [`${NEW} 20`], files: { source: Buffer.from("s"), web: Buffer.from("w") } }));
  const ok = (stdout = "") => ({ status: 0, stdout, stderr: "" }), failed = (stderr) => ({ status: 1, stdout: "", stderr });
  const release = (assets) => ok(JSON.stringify({ assets: assets.map((name) => ({ name })) }));
  const last = (view, load) => lastPublished("o/r", { key: s.key, run: (args) => (args[0] === "api" ? view : load(args)) });
  assert.equal(last(failed("gh: Not Found (HTTP 404)")), "none");
  assert.equal(last(release(["source.tar.gz"])), "empty");
  assert.equal(last(release(["server-update.json"]), (args) => { writeFileSync(join(args.at(-1), "server-update.json"), seal(text, s.seal(text), s.key)); return ok(); }), NEW);
  for (const e of ["gh: Server Error (HTTP 502)", "error connecting to api.github.com", "gh: API rate limit exceeded (HTTP 403)", ""]) assert.throws(() => last(failed(e)), /could not be read/, e);
  assert.throws(() => last(release(["server-update.json"]), () => failed("HTTP 404")), /could not be downloaded/);
  assert.throws(() => last(release(["server-update.json"]), (args) => { writeFileSync(join(args.at(-1), "server-update.json"), "{}"); return ok(); }), /package-invalid/);
});

const TAURI = new URL("../apps/desktop/node_modules/.bin/tauri", import.meta.url).pathname;
test("Signieren: ein Schlüssel von `tauri signer` ergibt eine Signatur, die App und Updater annehmen", { skip: !existsSync(TAURI) }, (t) => {
  const file = join(folder(t), "throwaway.key");
  execFileSync(TAURI, ["signer", "generate", "--ci", "-p", "", "-w", file], { stdio: "ignore" });
  const secret = readFileSync(file, "utf8"), open = readFileSync(`${file}.pub`, "utf8"), data = Buffer.from("hello");
  const signature = signMinisign(data, secret, { comment: "timestamp:1" });
  assert.equal(verifyMinisign(data, signature, open), true);
  assert.equal(verifyMinisign(Buffer.from("hellO"), signature, open), false);
  assert.throws(() => signMinisign(data, secret, { password: "x", comment: "c" }), /wrong/);
  assert.throws(() => signMinisign(data, "", { comment: "c" }), /not a minisign/);
});
