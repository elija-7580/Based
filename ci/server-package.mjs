// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Server-Paket für das Update aus der Mac-App (docs/server-update.md), gebaut in .github/workflows/server-package.yml:
//   web      --commit <sha> --web apps/web/dist --out <ordner>   Web-App packen (Job build, führt Paketcode aus)
//   describe --commit <sha> --in <ordner> --out <ordner>         Quelle und Beschreibung aus dem Commit, dazu das Web-Archiv
//   sign     --out <ordner>                                      manifest.json signieren und prüfen → server-update.json
//   last                                                         veröffentlichter Stand: Commit, „empty“ oder „none“
// Die Quelle läuft auf dem Server als root. Sie kommt deshalb nur aus git, nie aus dem Job, der Paketcode ausführt.
// Die Gegenseite, die alles prüft: apps/desktop/sidecar/server-update/package.mjs.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openManifest } from "../apps/desktop/sidecar/server-update/package.mjs";
import { signMinisign } from "./minisign-sign.mjs";

/** Was deploy/Dockerfile braucht, dazu deploy/ mit dem Update-Skript. Der Rest des Repos (Bilder der Doku) bleibt weg. */
export const SOURCE = ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json", "LICENSE", "packages", "apps/server", "deploy"];
const HISTORY_LIMIT = 50_000;
const RELEASE = "server-latest", DESCRIPTION = "server-update.json";
const BIG = { maxBuffer: 1 << 28 };

export function manifestOf({ commit, protocol, history, files }) {
  const part = (kind) => {
    const data = files[kind];
    return { name: `${kind}-${commit}.tar.gz`, size: data.length, sha256: createHash("sha256").update(data).digest("hex") };
  };
  return { kind: "based-server-update", schema: 1, commit, protocol, source: part("source"), web: part("web"), history: history.join(",") };
}

/** Höchstes Sync-Protokoll des Stands: Eine ältere App bietet ihn nicht an. */
export function protocolOf(source) {
  const found = /^export const MAX_SYNC_PROTOCOL = (\d+);$/m.exec(source)?.[1];
  if (!found) throw new Error("MAX_SYNC_PROTOCOL not found in packages/sync/src/client.ts");
  return Number(found);
}

/** Verpackt Beschreibung und Signatur in eine Datei: So passen beide immer zusammen. Geprüft wie in der App. */
export function seal(manifest, signature, key) {
  const text = JSON.stringify({ manifest, signature: signature.trim() });
  openManifest(text, key);
  return text;
}

const checked = (commit) => {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error("--commit needs a full commit ID");
  return commit;
};

function packWeb(commit, web, out) {
  mkdirSync(out, { recursive: true });
  execFileSync("tar", ["-czf", join(out, `web-${checked(commit)}.tar.gz`), "-C", web, "."], { ...BIG, env: { ...process.env, COPYFILE_DISABLE: "1" } });
}

/** Der Server entpackt die Web-App als root: nur Dateien und Ordner, und nichts, was woandershin zeigt. */
export function checkWeb(file) {
  const list = (flags) => execFileSync("tar", [flags, file], { ...BIG, encoding: "utf8" }).trimEnd().split("\n");
  if (list("-tvzf").some((line) => !/^[-d]/.test(line))) throw new Error("web archive contains something other than files and folders");
  const names = list("-tzf");
  if (names.some((name) => name.startsWith("/") || name.split("/").includes(".."))) throw new Error("web archive points outside its folder");
  if (!names.includes("./index.html")) throw new Error("web archive has no index.html");
}

/** Alles außer der Web-App direkt aus git; von `from` wird nur das eine Archiv gelesen. */
export function describe(commit, from, out, cwd = process.cwd()) {
  const git = { ...BIG, cwd };
  const names = { source: `source-${checked(commit)}.tar.gz`, web: `web-${commit}.tar.gz` };
  checkWeb(join(from, names.web));
  mkdirSync(out, { recursive: true });
  const source = execFileSync("git", ["archive", "--format=tar.gz", commit, "--", ...SOURCE], git);
  const web = readFileSync(join(from, names.web));
  const protocol = protocolOf(execFileSync("git", ["show", `${commit}:packages/sync/src/client.ts`], { ...git, encoding: "utf8" }));
  // Kinder vor Eltern: Die App liest daran ab, welcher von zwei Ständen neuer ist.
  const history = execFileSync("git", ["log", "--date-order", `--max-count=${HISTORY_LIMIT}`, "--format=%H %ct", commit], { ...git, encoding: "utf8" }).trim().split("\n");
  writeFileSync(join(out, names.source), source);
  copyFileSync(join(from, names.web), join(out, names.web));
  writeFileSync(join(out, "manifest.json"), JSON.stringify(manifestOf({ commit, protocol, history, files: { source, web } })));
}

function gh(args) {
  const r = spawnSync("gh", args, { ...BIG, encoding: "utf8" });
  if (r.error) throw r.error;
  return r;
}

/** Nur ein eindeutiges „gibt es nicht“ heißt „none“. Jeder andere Fehler bricht ab, sonst fiele „nicht älter“ weg. */
export function lastPublished(repository, { run = gh, key } = {}) {
  const view = run(["api", `repos/${repository}/releases/tags/${RELEASE}`]);
  if (view.status !== 0) {
    if (/\(HTTP 404\)/.test(view.stderr)) return "none";
    throw new Error(`release ${RELEASE} could not be read: ${view.stderr.trim()}`);
  }
  if (!JSON.parse(view.stdout).assets.some((a) => a.name === DESCRIPTION)) return "empty";
  const dir = mkdtempSync(join(tmpdir(), "server-package-"));
  try {
    const load = run(["release", "download", RELEASE, "--repo", repository, "--pattern", DESCRIPTION, "--dir", dir]);
    if (load.status !== 0) throw new Error(`${DESCRIPTION} could not be downloaded: ${load.stderr.trim()}`);
    return openManifest(readFileSync(join(dir, DESCRIPTION), "utf8"), key).commit;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function signPackage(out, secretKey = "") {
  const text = readFileSync(join(out, "manifest.json"), "utf8");
  const signature = signMinisign(Buffer.from(text), secretKey, { comment: `timestamp:${Math.floor(Date.now() / 1000)}\tfile:manifest.json` });
  // Prüft mit dem öffentlichen Schlüssel der App, bevor etwas hinausgeht.
  writeFileSync(join(out, DESCRIPTION), seal(text, signature));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? "" : process.argv[i + 1]; };
  const command = process.argv[2];
  if (command === "web") packWeb(arg("commit"), arg("web"), arg("out"));
  else if (command === "describe") describe(arg("commit"), arg("in"), arg("out"));
  else if (command === "sign") signPackage(arg("out"), process.env.TAURI_SIGNING_PRIVATE_KEY);
  else if (command === "last") process.stdout.write(`${lastPublished(process.env.GITHUB_REPOSITORY)}\n`);
  else throw new Error("usage: server-package.mjs web | describe | sign | last");
}
