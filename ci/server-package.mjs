// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Server-Paket für das Update aus der Mac-App (docs/server-update.md), gebaut in .github/workflows/server-package.yml:
//   node ci/server-package.mjs build --commit <sha> --web apps/web/dist --out <ordner>   Archive und manifest.json
//   node ci/server-package.mjs seal  --out <ordner>                                       manifest.json + .sig → server-update.json
//   node ci/server-package.mjs commit <server-update.json>                                Commit eines fertigen Pakets
// Die Gegenseite, die alles prüft: apps/desktop/sidecar/server-update/package.mjs.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openManifest } from "../apps/desktop/sidecar/server-update/package.mjs";

/** Was deploy/Dockerfile braucht, dazu deploy/ mit dem Update-Skript. Der Rest des Repos (Bilder der Doku) bleibt weg. */
export const SOURCE = ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json", "LICENSE", "packages", "apps/server", "deploy"];
const HISTORY_LIMIT = 50_000;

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

function build(commit, web, out) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error("--commit needs a full commit ID");
  const big = { maxBuffer: 1 << 28 };
  mkdirSync(out, { recursive: true });
  const files = {
    source: execFileSync("git", ["archive", "--format=tar.gz", commit, "--", ...SOURCE], big),
    web: execFileSync("tar", ["-czf", "-", "-C", web, "."], big),
  };
  const protocol = protocolOf(execFileSync("git", ["show", `${commit}:packages/sync/src/client.ts`], { ...big, encoding: "utf8" }));
  // Kinder vor Eltern: Die App liest daran ab, welcher von zwei Ständen neuer ist.
  const history = execFileSync("git", ["log", "--date-order", `--max-count=${HISTORY_LIMIT}`, "--format=%H %ct", commit], { ...big, encoding: "utf8" }).trim().split("\n");
  for (const [kind, data] of Object.entries(files)) writeFileSync(join(out, `${kind}-${commit}.tar.gz`), data);
  writeFileSync(join(out, "manifest.json"), JSON.stringify(manifestOf({ commit, protocol, history, files })));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? "" : process.argv[i + 1]; };
  const command = process.argv[2], out = arg("out");
  if (command === "build") build(arg("commit"), arg("web"), out);
  else if (command === "seal") writeFileSync(join(out, "server-update.json"), seal(readFileSync(join(out, "manifest.json"), "utf8"), readFileSync(join(out, "manifest.json.sig"), "utf8")));
  else if (command === "commit") process.stdout.write(`${openManifest(readFileSync(process.argv[3], "utf8")).commit}\n`);
  else throw new Error("usage: server-package.mjs build | seal | commit");
}
