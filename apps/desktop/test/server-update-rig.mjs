// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Attrappe für die Tests des Server-Updates: signiertes Paket, `ssh` im PATH und ein Ordner als Server.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { tarOf } from "../sidecar/server-update/remote.mjs";
import { serverUpdate } from "../sidecar/server-update/index.mjs";

export const OLD = "a".repeat(40), NEW = "b".repeat(40), OTHER = "c".repeat(40), OLDEST = "d".repeat(40);
export const sha = (b) => createHash("sha256").update(b).digest("hex");

export function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), "based-server-update-"));
  // Ein Auftrag im Hintergrund legt vielleicht gerade noch etwas an: dann noch einmal. Die Wiederholung von rmSync reicht
  // dafür nicht, sie liest den Ordner nicht neu.
  t.after(async () => {
    for (let left = 100; ; left--) {
      try { return rmSync(dir, { recursive: true, force: true }); }
      catch (e) { if (e.code !== "ENOTEMPTY" || left === 0) throw e; }
      await new Promise((f) => setTimeout(f, 50));
    }
  });
  return dir;
}

/** Ein Schlüsselpaar im Format von minisign, wie es `tauri signer` schreibt. */
export function signer(id = Buffer.from("01234567")) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
  const key = Buffer.from(`untrusted comment: minisign public key\n${Buffer.concat([Buffer.from("Ed"), id, raw]).toString("base64")}\n`).toString("base64");
  const seal = (data, comment = "timestamp:1") => {
    const sig = sign(null, createHash("blake2b512").update(data).digest(), privateKey);
    const all = sign(null, Buffer.concat([sig, Buffer.from(comment)]), privateKey);
    return Buffer.from(`untrusted comment: signature\n${Buffer.concat([Buffer.from("ED"), id, sig]).toString("base64")}\ntrusted comment: ${comment}\n${all.toString("base64")}\n`).toString("base64");
  };
  return { key, seal };
}

export const SOURCE = Buffer.from("source of the new version"), WEB = Buffer.from("web app of the new version");
export const part = (kind, data) => ({ name: `${kind}-${NEW}.tar.gz`, size: data.length, sha256: sha(data) });
export const manifest = (patch = {}) => ({
  kind: "based-server-update", schema: 1, commit: NEW, protocol: 3,
  source: part("source", SOURCE), web: part("web", WEB),
  history: [`${NEW} 1798880000`, `${OLD} 1798700000`, `${OLDEST} 1798000000`].join(","), ...patch,
});
export const envelope = (s, m = manifest()) => { const text = JSON.stringify(m); return JSON.stringify({ manifest: text, signature: s.seal(text) }); };

// ---- Ganzer Weg mit Attrappe: `ssh` führt den Befehl hier aus, der „Server“ ist ein Ordner, docker und Co. sind nachgestellt.

// Der Fortschritt erscheint fertig geschrieben, wie beim echten Skript, und „build“ erst, wenn „seen“ daliegt: Darauf warten die Tests.
export const UPDATE_SERVER = `#!/bin/bash
[ "$1" = update ] || exit 2
shift; while [ $# -gt 0 ]; do case "$1" in --dir) D=$2 ;; --commit) C=$2 ;; --source) S=$2 ;; --web) W=$2 ;; esac; shift 2; done
old=$(cat "$D/src/.deployed-commit")
put() { echo "$1 $2 $3 $old $C $(date +%s) -" > "$D/.update-progress.new"; mv -f "$D/.update-progress.new" "$D/.update-progress"; }
mkdir "$D/locked"
echo "$(cat "$S" | wc -c) $(cat "$W")" > "$D/seen"
put running build -
for i in $(seq 1 100); do [ -e "$D/go" ] && break; sleep 0.1; done
if [ "$(cat "$D/go")" = fail ]; then put failed restart returned; else echo "$C" > "$D/src/.deployed-commit"; put "done" clean updated; fi
rmdir "$D/locked"
`;

export const gzipTar = (files) => gzipSync(tarOf(files));

export async function rig(t, { files = [["deploy/update-server.sh", Buffer.from(UPDATE_SERVER)]], webApp = WEB, env = {} } = {}) {
  const dir = folder(t), home = join(dir, "home"), server = join(dir, "server"), bin = join(dir, "bin");
  for (const d of [join(home, ".config/based"), join(server, "src"), bin]) mkdirSync(d, { recursive: true });
  // mktemp auf dem „Server“ legt unter /tmp an, der Ordner der Einstellungen muss ein schlichter Pfad sein.
  const plain = `/tmp/based-server-update-test-${process.pid}-${Math.random().toString(36).slice(2)}`;
  symlinkSync(server, plain);
  t.after(() => rmSync(plain, { force: true }));
  writeFileSync(join(home, ".config/based/update.env"), `BASED_UPDATE_HOST=box\nBASED_UPDATE_DIR=${plain}\n`, { mode: 0o600 });
  writeFileSync(join(server, "docker-compose.yml"), "services:\n");
  writeFileSync(join(server, ".env"), "BASED_TOKEN=secret\n");
  writeFileSync(join(server, "src/.deployed-commit"), OLD + "\n");
  const script = (name, text) => writeFileSync(join(bin, name), `#!/bin/bash\n${text}\n`, { mode: 0o755 });
  // „slow“ hält eine Übertragung fest, bis die Datei weg ist; „sending“ zeigt, dass sie begonnen hat.
  // Alles vor dem Ziel sind Optionen, danach kommt genau ein Argument: der feste Befehl.
  script("ssh", `printf '%s\\n' "$@" > "${dir}/ssh.args"\n[ ! -e "${dir}/offline" ] || { echo "ssh: connect to host box port 22: timed out" >&2; exit 255; }\n[ ! -e "${dir}/unknown-key" ] || { echo "Host key verification failed." >&2; exit 255; }\n[ ! -e "${dir}/cut" ] || { head -c 900 | sh -c "\${!#}"; exit 255; }\nif [ -e "${dir}/slow" ]; then\n  cat > "${dir}/sent.$$"\n  if tar -tf "${dir}/sent.$$" | grep -q web.tar.gz; then : > "${dir}/sending"; while [ -e "${dir}/slow" ]; do sleep 0.05; done; fi\n  exec sh -c "\${!#}" < "${dir}/sent.$$"\nfi\nexec sh -c "\${!#}"`);
  script("id", "echo 0");
  script("docker", `case "$*" in *"ps -aq"*) echo cid ;; inspect*) echo "${server}/data" ;; esac`);
  script("sqlite3", "echo 11111111-2222-4333-8444-555555555555");
  // „locked“ steht für die Sperre, die update-server.sh auf den Ordner hält.
  script("flock", `[ ! -e "${server}/locked" ]`);
  script("systemd-run", `while [ "\${1#-}" != "$1" ]; do shift; done\n"$@" </dev/null >/dev/null 2>&1 &`);
  script("setsid", `exec "$@"`);
  if (process.platform === "darwin") script("sha256sum", `exec shasum -a 256 "$@"`);
  const s = signer();
  const source = gzipTar(files);
  const served = { "server-update.json": Buffer.from(envelope(s, manifest({ source: part("source", source), web: part("web", webApp) }))), [`source-${NEW}.tar.gz`]: source, [`web-${NEW}.tar.gz`]: webApp };
  const loaded = [];
  const fetcher = async (url) => {
    loaded.push(String(url));
    const body = served[String(url).split("/").at(-1)];
    return body ? new Response(body) : new Response("Not Found", { status: 404 });
  };
  const run = (action, values = {}, more = {}, io = {}) => serverUpdate(action, values, { ...io, home, key: s.key, fetch: fetcher, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...env, ...more } });
  const until = async (ok) => { for (let i = 0; i < 100; i++) { const r = await run("server-update-status"); if (ok(r)) return r; await new Promise((f) => setTimeout(f, 100)); } assert.fail("nicht fertig geworden"); };
  /** Lässt das wartende Update enden: „ok“ oder „fail“. */
  const finish = (how) => { writeFileSync(join(server, "go.new"), how); renameSync(join(server, "go.new"), join(server, "go")); };
  return { finish, dir, server, bin, s, served, loaded, run, until, script, home };
}
export const confirmed = { BASED_UPDATE_COMMIT: NEW, BASED_UPDATE_FROM: OLD };

