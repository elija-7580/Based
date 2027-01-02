// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Server-Paket der Mac-App: was hineinkommt, wann es entsteht und dass die App es annimmt.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { openManifest, relation } from "../apps/desktop/sidecar/server-update/package.mjs";
import { signer } from "../apps/desktop/test/server-update-rig.mjs";
import { inServer } from "./next-check.mjs";
import { manifestOf, protocolOf, seal, SOURCE } from "./server-package.mjs";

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
  const order = ["server-package.mjs seal", "merge-base --is-ancestor", 'package/source-$COMMIT.tar.gz', "--clobber package/server-update.json"].map((s) => publish.indexOf(s));
  assert.ok(order.every((n, i) => n > 0 && (i === 0 || n > order[i - 1])), String(order));
  assert.doesNotMatch(wf, /run:[^\n]*\$\{\{ *(inputs|github\.event)/);
});
