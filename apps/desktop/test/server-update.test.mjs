// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseUpdateEnv, readTarget } from "../sidecar/server-update/config.mjs";
import { verifyMinisign } from "../sidecar/server-update/minisign.mjs";
import { fetchManifest, openManifest, PUBLIC_KEY, relation } from "../sidecar/server-update/package.mjs";
import { reason, SSH_OPTIONS } from "../sidecar/server-update/remote.mjs";
import { confirmed, envelope, folder, manifest, NEW, OLD, OLDEST, OTHER, part, rig, sha, signer, SOURCE, WEB } from "./server-update-rig.mjs";

async function appears(file) {
  for (let i = 0; i < 500 && !existsSync(file); i++) await new Promise((f) => setTimeout(f, 20));
  assert.ok(existsSync(file), file);
}

test("Einstellungen: dieselbe Datei wie scripts/update.sh, ohne sie auszuführen", () => {
  assert.deepEqual(parseUpdateEnv("# Server\nexport BASED_UPDATE_HOST=root@my-server   # ssh\nBASED_UPDATE_DIR='/srv/based'\nBASED_UPDATE_WEB_URL=https://x\n"), { host: "root@my-server", dir: "/srv/based" });
  assert.deepEqual(parseUpdateEnv('BASED_UPDATE_HOST="box"\n'), { host: "box", dir: "/opt/based-server" });
  assert.equal(parseUpdateEnv("BASED_UPDATE_DIR=/opt/x\n"), undefined);
  assert.equal(parseUpdateEnv("BASED_UPDATE_HOST=\n"), undefined);
});

test("Einstellungen: was eine Shell oder ssh anders lesen könnte, wird abgelehnt", () => {
  for (const host of ["-oProxyCommand=x", "a b", "a;b", "$(id)", "`id`", "a@b@c", "root@-x", "a/b", "a\\b", "$HOST", "a'b", "ä"]) {
    assert.throws(() => parseUpdateEnv(`BASED_UPDATE_HOST=${host}\n`), /config-invalid/, host);
  }
  for (const dir of ["opt/based", "/", "/opt/../etc", "/opt/./x", "/opt/a b", "/opt/$(id)", "/opt//x", "/opt/x/", "/opt/-x", "/opt/x;id", "$HOME/x"]) {
    assert.throws(() => parseUpdateEnv(`BASED_UPDATE_HOST=box\nBASED_UPDATE_DIR=${dir}\n`), /config-invalid/, dir);
  }
});

test("Einstellungen: fehlt die Datei, ist nichts eingerichtet; eine für andere beschreibbare gilt nicht", (t) => {
  const home = folder(t), file = join(home, ".config/based/update.env");
  assert.equal(readTarget(home), undefined);
  mkdirSync(join(home, ".config/based"), { recursive: true });
  writeFileSync(file, "BASED_UPDATE_HOST=box\n");
  chmodSync(file, 0o644);
  assert.equal(readTarget(home).host, "box");
  chmodSync(file, 0o666);
  assert.throws(() => readTarget(home), /config-invalid/);
});

test("Signatur: nur der eigene Schlüssel und nur der unveränderte Inhalt", () => {
  const mine = signer(), other = signer();
  const data = Buffer.from("hello");
  assert.equal(verifyMinisign(data, mine.seal(data), mine.key), true);
  assert.equal(verifyMinisign(Buffer.from("hellO"), mine.seal(data), mine.key), false);
  assert.equal(verifyMinisign(data, other.seal(data), mine.key), false);
  const comment = Buffer.from(Buffer.from(mine.seal(data), "base64").toString().replace("timestamp:1", "timestamp:2")).toString("base64");
  assert.equal(verifyMinisign(data, comment, mine.key), false);
  for (const junk of ["", "x", undefined, Buffer.from("a\nb\nc\nd").toString("base64")]) assert.equal(verifyMinisign(data, junk, mine.key), false);
});

test("Signatur: derselbe öffentliche Schlüssel wie beim Updater der App", () => {
  const conf = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  assert.equal(PUBLIC_KEY, conf.plugins.updater.pubkey);
});

test("Paket: eine fremde, veränderte oder unpassende Beschreibung wird abgelehnt", () => {
  const s = signer();
  assert.equal(openManifest(envelope(s), s.key).commit, NEW);
  const bad = (m) => assert.throws(() => openManifest(envelope(s, m), s.key), /package-invalid/, JSON.stringify(m).slice(0, 120));
  assert.throws(() => openManifest(envelope(signer()), s.key), /package-invalid/);
  const swapped = JSON.parse(envelope(s));
  swapped.manifest = swapped.manifest.replace(sha(WEB), sha(SOURCE));
  assert.throws(() => openManifest(JSON.stringify(swapped), s.key), /package-invalid/);
  for (const text of ["", "{}", "[]", "null", "<html>"]) assert.throws(() => openManifest(text, s.key), /package-invalid/);
  // Richtig signiert, aber etwas anderes oder mit Namen, die woandershin zeigen.
  bad(manifest({ kind: "app" }));
  bad(manifest({ schema: 2 }));
  bad(manifest({ commit: "main" }));
  bad(manifest({ source: { ...part("source", SOURCE), name: "../../evil.tar.gz" } }));
  bad(manifest({ source: { ...part("source", SOURCE), name: `source-${OLD}.tar.gz` } }));
  bad(manifest({ web: { ...part("web", WEB), size: 10 ** 10 } }));
  bad(manifest({ history: `${OLD} 1,${NEW} 2` }));
  bad(manifest({ history: "" }));
});

test("Versionsvergleich: nur ein Vorfahr des angebotenen Stands gilt als älter", () => {
  const s = signer(), m = openManifest(envelope(s), s.key);
  assert.equal(relation(m, OLD), "older");
  assert.equal(relation(m, OLDEST), "older");
  assert.equal(relation(m, NEW), "current");
  // Neuer als das Paket oder ein eigener Bau: nicht unterscheidbar, also nie ein Angebot.
  assert.equal(relation(m, OTHER), "unknown");
  assert.equal(relation(m, ""), "unknown");
});

test("ssh: ohne Rückfrage, nur bekannte Host-Schlüssel, nichts Weitergereichtes", () => {
  const all = SSH_OPTIONS.join(" ");
  for (const o of ["BatchMode=yes", "StrictHostKeyChecking=yes", "ForwardAgent=no", "ClearAllForwardings=yes", "PermitLocalCommand=no"]) assert.ok(all.includes(o), o);
  assert.doesNotMatch(all, /UserKnownHostsFile|accept-new|StrictHostKeyChecking=no/);
});

test("Die Mac-App allein: weder Server noch Kommandozeile, MCP oder Werkzeuge der Agenten kennen das Update", () => {
  const root = new URL("../../..", import.meta.url).pathname;
  for (const dir of ["apps/server/src", "apps/cli/src", "packages/brain/src", "packages/core/src", "packages/sync/src"]) {
    for (const f of readdirSync(join(root, dir), { recursive: true, withFileTypes: true })) {
      if (!f.isFile() || !/\.[cm]?[jt]sx?$/.test(f.name)) continue;
      assert.doesNotMatch(readFileSync(join(f.parentPath, f.name), "utf8"), /server-update-(start|check|status)|sidecar\/server-update/, join(dir, f.name));
    }
  }
});

// ---- Ganzer Weg mit Attrappe (server-update-rig.mjs)

test("Ohne eingerichteten Server: keine Verbindung, kein Abruf", async (t) => {
  const r = await rig(t);
  rmSync(join(r.home, ".config/based/update.env"));
  assert.deepEqual(await r.run("server-update-check"), { ok: true, configured: false });
  assert.deepEqual(r.loaded, []);
  assert.ok(!existsSync(join(r.dir, "ssh.args")));
});

test("Prüfen: laufender und neuer Stand mit Datum, Kennung des Servers, Verhältnis zur App", async (t) => {
  const r = await rig(t);
  const c = await r.run("server-update-check", { BASED_UPDATE_APP: NEW });
  assert.equal(c.configured, true);
  assert.deepEqual([c.server.commit, c.server.date, c.server.layout, c.server.active], [OLD, 1798700000, "source", false]);
  assert.deepEqual(c.server.boots, ["11111111-2222-4333-8444-555555555555"]);
  assert.deepEqual(c.offer, { commit: NEW, date: 1798880000, protocol: 3 });
  assert.deepEqual([c.packages, c.relation, c.app], ["ok", "older", "newer"]);
  const args = readFileSync(join(r.dir, "ssh.args"), "utf8").trimEnd().split("\n");
  // Ziel nach „--“, der Befehl ist fest: weder Ordner noch Commit stehen darin.
  assert.equal(args.at(-3), "--");
  assert.equal(args.at(-2), "box");
  assert.doesNotMatch(args.at(-1), /based-server-update-test|[ab]{40}/);
});

test("Stille Suche: ohne neues Paket keine Verbindung zum Server", async (t) => {
  const r = await rig(t);
  const quiet = await r.run("server-update-check", { BASED_UPDATE_KNOWN: NEW });
  assert.deepEqual([quiet.unchanged, quiet.server, existsSync(join(r.dir, "ssh.args"))], [true, undefined, false]);
  assert.equal((await r.run("server-update-check", { BASED_UPDATE_KNOWN: OLD })).relation, "older");
  delete r.served["server-update.json"];
  assert.equal((await r.run("server-update-check", { BASED_UPDATE_KNOWN: "" })).unchanged, true);
});

test("Prüfen: nicht erreichbar, unbekannter Host-Schlüssel und fehlende Rechte haben je einen eigenen Grund, ohne Adresse", async (t) => {
  const r = await rig(t);
  writeFileSync(join(r.dir, "offline"), "");
  const off = await r.run("server-update-check");
  assert.equal(off.problem, "unreachable");
  assert.doesNotMatch(JSON.stringify(off), /box/);
  rmSync(join(r.dir, "offline"));
  writeFileSync(join(r.dir, "unknown-key"), "");
  assert.equal((await r.run("server-update-check")).problem, "host-key");
  rmSync(join(r.dir, "unknown-key"));
  r.script("id", "echo 1000");
  r.script("sudo", 'echo "sudo: a password is required" >&2; exit 1');
  assert.equal((await r.run("server-update-check")).problem, "needs-root");
});

test("Prüfen: kein Paket, kaputtes Paket und ein Server aus dem fertigen Image", async (t) => {
  const r = await rig(t), good = r.served["server-update.json"];
  delete r.served["server-update.json"];
  assert.equal((await r.run("server-update-check")).packages, "none");
  r.served["server-update.json"] = Buffer.from(envelope(signer()));
  const bad = await r.run("server-update-check");
  assert.deepEqual([bad.packages, bad.offer, bad.server.commit], ["invalid", undefined, OLD]);
  r.served["server-update.json"] = good;
  rmSync(join(r.server, "src"), { recursive: true });
  writeFileSync(join(r.server, ".env"), "BASED_VERSION=1.0.0\n");
  assert.equal((await r.run("server-update-check")).server.layout, "package");
});

test("Aktualisieren: läuft auf dem Server weiter, auch wenn die App nicht mehr fragt, und zeigt danach den neuen Stand", async (t) => {
  const r = await rig(t);
  assert.deepEqual(await r.run("server-update-start", confirmed), { ok: true, started: true });
  const going = await r.until((x) => x.server.step === "build");
  assert.deepEqual([going.server.active, going.server.commit], [true, OLD]);
  // Genau die geprüften Dateien sind angekommen.
  assert.equal(readFileSync(join(r.server, "seen"), "utf8").trim().replace(/^\s*\d+ /, ""), WEB.toString());
  // Ein zweites Update daneben geht nicht, auch nicht von einem anderen Mac.
  assert.deepEqual(await r.run("server-update-start", confirmed), { ok: false, problem: "busy" });
  writeFileSync(join(r.server, "go"), "ok");
  const after = await r.until((x) => !x.server.active);
  assert.deepEqual([after.server.commit, after.server.last.state, after.server.last.to], [NEW, "done", NEW]);
  // Nichts bleibt liegen.
  await new Promise((f) => setTimeout(f, 300));
  assert.deepEqual(readdirSync(r.server).filter((f) => f.startsWith(".app-update")), []);
});

test("Aktualisieren: geht der neue Stand nicht, läuft wieder der alte, und das steht da", async (t) => {
  const r = await rig(t);
  await r.run("server-update-start", confirmed);
  writeFileSync(join(r.server, "go"), "fail");
  const after = await r.until((x) => !x.server.active);
  assert.deepEqual([after.server.commit, after.server.last.state, after.server.last.outcome], [OLD, "failed", "returned"]);
});

test("Aktualisieren: bestätigt ist genau dieser Wechsel", async (t) => {
  const r = await rig(t);
  const start = (env) => r.run("server-update-start", { ...confirmed, ...env });
  for (const env of [{ BASED_UPDATE_COMMIT: undefined }, { BASED_UPDATE_COMMIT: "main" }, { BASED_UPDATE_FROM: "x; id" }]) assert.equal((await start(env)).problem, "changed");
  // Inzwischen gibt es ein anderes Paket.
  assert.equal((await start({ BASED_UPDATE_COMMIT: OTHER })).problem, "changed");
  // Inzwischen läuft auf dem Server etwas anderes: neuer oder unbekannt wird nie ersetzt.
  writeFileSync(join(r.server, "src/.deployed-commit"), OTHER);
  assert.equal((await start({})).problem, "changed");
  assert.equal((await start({ BASED_UPDATE_FROM: OTHER })).problem, "changed");
  writeFileSync(join(r.server, "src/.deployed-commit"), NEW);
  assert.equal((await start({ BASED_UPDATE_FROM: NEW })).problem, "changed");
  assert.ok(!existsSync(join(r.server, ".update-progress")));
});

test("Aktualisieren: eine Datei, die nicht zur Prüfsumme passt, verlässt den Mac nicht", async (t) => {
  const r = await rig(t);
  for (const bad of [Buffer.from("web app of the new versioN"), Buffer.from("kurz"), Buffer.alloc(5000)]) {
    r.served[`web-${NEW}.tar.gz`] = bad;
    assert.deepEqual(await r.run("server-update-start", confirmed), { ok: false, problem: "package-invalid" });
  }
  assert.ok(!existsSync(join(r.dir, "ssh.args")));
  assert.ok(!existsSync(join(r.server, ".update-progress")));
});

test("Aktualisieren: reißt die Verbindung beim Übertragen, startet nichts und nichts bleibt liegen", async (t) => {
  const r = await rig(t);
  const staged = () => readdirSync("/tmp").filter((f) => f.startsWith("based-update-"));
  const before = new Set(staged());
  writeFileSync(join(r.dir, "cut"), "");
  assert.deepEqual(await r.run("server-update-start", confirmed), { ok: false, problem: "unreachable" });
  rmSync(join(r.dir, "cut"));
  const now = await r.run("server-update-status");
  assert.deepEqual([now.server.active, now.server.commit, now.server.last], [false, OLD, undefined]);
  // Andere Tests legen daneben eigene Ordner an und räumen sie weg: Keiner der jetzt neuen darf bleiben.
  const added = staged().filter((f) => !before.has(f));
  for (let i = 0; i < 100 && staged().some((f) => added.includes(f)); i++) await new Promise((f) => setTimeout(f, 100));
  assert.deepEqual(staged().filter((f) => added.includes(f)), []);
});

test("Wiederaufnahme: ein abgebrochenes Update ist als solches zu sehen und lässt sich neu starten", async (t) => {
  const r = await rig(t);
  // Der Server ist mitten im Update neu gestartet: src/ nennt schon den neuen Stand, geprüft wurde er nie.
  writeFileSync(join(r.server, "src/.deployed-commit"), NEW);
  writeFileSync(join(r.server, ".update-running"), `${OLD} based\n`);
  writeFileSync(join(r.server, ".update-progress"), `running build - ${OLD} ${NEW} 1798880000 -\n`);
  const c = await r.run("server-update-check");
  assert.deepEqual([c.server.commit, c.server.active, c.server.interrupted, c.relation], [OLD, false, true, "older"]);
  assert.equal((await r.run("server-update-start", confirmed)).started, true);
});

test("Zustand: bricht das Skript erst nach dem geprüften Start ab, gilt das Update als fertig", async (t) => {
  const r = await rig(t);
  writeFileSync(join(r.server, "src/.deployed-commit"), NEW);
  writeFileSync(join(r.server, ".update-progress"), `running clean - ${OLD} ${NEW} 1798880000 -\n`);
  const after = (await r.run("server-update-status")).server;
  assert.deepEqual([after.interrupted, after.active, after.commit, after.last.state, after.last.outcome], [false, false, NEW, "done", "updated"]);
  // Mit .update-running war der neue Stand noch nicht geprüft.
  writeFileSync(join(r.server, ".update-running"), `${OLD} based\n`);
  assert.equal((await r.run("server-update-status")).server.interrupted, true);
});

test("Aktualisieren: ein nicht beschreibbarer Ordner ist kein abgelehnter Zugang", { skip: process.getuid?.() === 0 }, async (t) => {
  const r = await rig(t);
  chmodSync(r.server, 0o555);
  const answer = await r.run("server-update-start", confirmed);
  chmodSync(r.server, 0o755);
  assert.deepEqual(answer, { ok: false, problem: "not-writable" });
});

test("Aktualisieren: ein voller Datenträger heißt so, egal an welcher Stelle, und der alte Stand der Anzeige bleibt", async (t) => {
  const r = await rig(t);
  const before = `done clean updated ${OLDEST} ${OLD} 1798700000 -\n`;
  writeFileSync(join(r.server, ".update-progress"), before);
  for (const tool of ["cp", "mktemp"]) {
    // Nur im Ordner des Servers: Der Befehl davor braucht mktemp für seinen eigenen Ordner.
    r.script(tool, `case "$*" in *.app-update.*) echo "${tool}: No space left on device" >&2; exit 1 ;; esac\nexec /usr/bin/env PATH=/usr/bin:/bin ${tool} "$@"`);
    assert.deepEqual(await r.run("server-update-start", confirmed), { ok: false, problem: "space" }, tool);
    rmSync(join(r.bin, tool));
  }
  assert.equal(readFileSync(join(r.server, ".update-progress"), "utf8"), before);
  assert.deepEqual(readdirSync(r.server).filter((f) => f.startsWith(".app-update")), []);
});

test("Aktualisieren: startet der Auftrag im Hintergrund nicht, steht das sofort da und ein neuer Versuch geht", async (t) => {
  const r = await rig(t);
  for (const name of ["systemd-run", "setsid"]) r.script(name, "exit 1");
  assert.deepEqual(await r.run("server-update-start", confirmed), { ok: false, problem: "not-started" });
  const now = (await r.run("server-update-status")).server;
  assert.deepEqual([now.active, now.interrupted, now.last, now.commit], [false, false, undefined, OLD]);
  assert.deepEqual(readdirSync(r.server).filter((f) => f.startsWith(".app-update")), []);
  r.script("systemd-run", `while [ "\${1#-}" != "$1" ]; do shift; done\n"$@" </dev/null >/dev/null 2>&1 &`);
  r.script("setsid", 'exec "$@"');
  assert.equal((await r.run("server-update-start", confirmed)).started, true);
});

test("Gründe: nur eine Absage von ssh selbst heißt abgelehnt", () => {
  assert.equal(reason(255, "me@box: Permission denied (publickey)."), "denied");
  assert.equal(reason(1, "mktemp: failed to create directory: Permission denied"), "failed");
  assert.equal(reason(1, "tar: job.sh: Cannot write: No space left on device"), "space");
  assert.equal(reason(255, "Connection closed"), "unreachable");
});

test("Übertragung: solange sie läuft, steht das da, und eine zweite beginnt nicht", async (t) => {
  const r = await rig(t);
  writeFileSync(join(r.dir, "slow"), "");
  const first = r.run("server-update-start", confirmed);
  await appears(join(r.dir, "sending"));
  assert.equal((await r.run("server-update-status")).sending, true);
  assert.equal((await r.run("server-update-check")).sending, true);
  assert.deepEqual(await r.run("server-update-start", confirmed), { ok: false, problem: "busy" });
  rmSync(join(r.dir, "slow"));
  assert.deepEqual(await first, { ok: true, started: true });
  assert.equal((await r.run("server-update-status")).sending, undefined);
});

test("Übertragung: endet die App, endet auch sie; auf dem Server ist nichts geändert und ein neuer Versuch geht", async (t) => {
  const r = await rig(t);
  let parent = 100;
  writeFileSync(join(r.dir, "slow"), "");
  const first = r.run("server-update-start", confirmed, {}, { parent: () => parent, parentMs: 20 });
  await appears(join(r.dir, "sending"));
  parent = 1;
  assert.equal((await first).ok, false);
  const now = await r.run("server-update-status");
  assert.deepEqual([now.sending, now.server.active, now.server.commit, now.server.last], [undefined, false, OLD, undefined]);
  rmSync(join(r.dir, "slow"));
  assert.equal((await r.run("server-update-start", confirmed)).started, true);
});

test("Übertragung: ein Vermerk von einem Prozess, den es nicht mehr gibt, sperrt nichts", async (t) => {
  const r = await rig(t);
  writeFileSync(join(r.home, ".config/based/.server-update-sending"), "999999999 1798880000000\n");
  assert.equal((await r.run("server-update-status")).sending, undefined);
  assert.equal((await r.run("server-update-start", confirmed)).started, true);
});

test("Zustand: Unsinn in der Datei des Servers kommt nicht in der App an", async (t) => {
  const r = await rig(t);
  writeFileSync(join(r.server, ".update-progress"), 'running "},{"x":1 - - 5 -\n');
  writeFileSync(join(r.server, "src/.deployed-commit"), '"><script>\n');
  const c = await r.run("server-update-check");
  assert.deepEqual([c.server.last, c.server.commit, c.relation], [undefined, "", "unknown"]);
});

test("Abruf: nur die feste Adresse, eine zu große Antwort bricht ab", async () => {
  const s = signer();
  let asked;
  await fetchManifest({ key: s.key, fetch: async (url) => { asked = url; return new Response(envelope(s)); } });
  assert.equal(asked, "https://github.com/elija-7580/Based/releases/download/server-latest/server-update.json");
  await assert.rejects(fetchManifest({ key: s.key, fetch: async () => new Response(Buffer.alloc(9_000_000)) }), /package-invalid/);
  await assert.rejects(fetchManifest({ key: s.key, fetch: async () => { throw new TypeError("fetch failed"); } }), /package-unreachable/);
});
