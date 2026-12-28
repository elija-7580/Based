#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bündelt den Server fürs Docker-Image zu dist/based-server.cjs (wie die Beilage der Mac-App,
// apps/desktop/scripts/build-sidecar.mjs). Ohne Bündel übersetzt tsx im Container bei jedem Start alles neu: sein
// Zwischenspeicher liegt in /tmp, und das ist dort leer (tmpfs).
//   node scripts/bundle.mjs          bündeln
//   node scripts/bundle.mjs --warm   das Bündel einmal starten und beenden: prüft, dass es läuft, und legt den
//                                    übersetzten Code in dist/cache ab (NODE_COMPILE_CACHE, deploy/entrypoint.sh)
// `--warm` als der Nutzer ausführen, unter dem der Server läuft: Node legt den Ordner je Nutzer und Version an.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const server = join(dirname(fileURLToPath(import.meta.url)), "..");
// `--out <ordner>` nur für den Test (test/bundle.test.ts).
const given = process.argv.indexOf("--out");
const out = given > 0 ? process.argv[given + 1] : join(server, "dist"), file = join(out, "based-server.cjs"), cache = join(out, "cache");

async function bundle() {
  // esbuild (MIT) bringt tsx schon mit; kein zweites Paket im Image.
  const { build } = createRequire(createRequire(join(server, "package.json")).resolve("tsx/package.json"))("esbuild");

  rmSync(out, { recursive: true, force: true });
  await build({
    // Der Thread für Importe ist eine eigene Datei daneben (src/import-thread.ts).
    entryPoints: { "based-server": join(server, "src", "main.ts"), "import-worker": join(server, "src", "import-worker.ts") },
    outdir: out,
    outExtension: { ".js": ".cjs" },
    bundle: true,
    platform: "node",
    target: "node22",
    format: "cjs",
    define: { "import.meta.url": "__based_meta_url" },
    banner: { js: "const __based_meta_url = require(\"node:url\").pathToFileURL(__filename).href;" },
    // Nicht verkleinert, dazu die Karte daneben: Fehler im Protokoll nennen Funktion und Stelle. Ohne `keepNames`: das
    // hüllt jede Funktion beim Anlegen ein und bremst die Prüfung der Records beim Laden.
    sourcemap: "linked",
    sourcesContent: false,
    legalComments: "linked",
    logLevel: "warning",
    // Bleiben Pakete neben dem Bündel: native Dateien, eigene Nebendateien (Worker, WebAssembly), selten gebraucht.
    external: ["@homebridge/node-pty-prebuilt-multiarch", "pdfjs-dist", "onnxruntime-node", "onnxruntime-web", "playwright-core", "@1password/sdk", "cpu-features", "*/sshcrypto.node"],
  });
  console.log(`bundled ${file}`);
}

/** Startet das Bündel mit leerer Datenbank; scheitert das, scheitert der Bau, und der alte Server bleibt. */
async function warm() {
  const dir = mkdtempSync(join(tmpdir(), "based-warm-"));
  try {
    const child = spawn(process.execPath, [file], {
      cwd: server,
      env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, NODE_COMPILE_CACHE: cache, BASED_TOKEN: "warm-up-only-warm-up-only", BASED_DB: join(dir, "based.sqlite"), BASED_HOST: "127.0.0.1", BASED_PORT: "0", BASED_LOG_DIR: "off", BASED_CODING_ROOTS: dir },
      stdio: ["ignore", "inherit", "pipe"],
    });
    let log = "", asked = false;
    const ended = new Promise((resolve) => child.once("exit", resolve));
    const limit = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.stderr.setEncoding("utf8").on("data", (text) => {
      log += text;
      const port = /based-server listening.*?port"?[=:]\s*"?(\d+)/.exec(log)?.[1];
      if (!port || asked) return;
      asked = true;
      void fetch(`http://127.0.0.1:${port}/health`).catch(() => undefined).then(() => child.kill("SIGTERM"));
    });
    const code = await ended;
    clearTimeout(limit);
    if (code !== 0 || !asked) throw new Error(`the bundled server did not start and stop cleanly (exit ${code})\n${log}`);
    console.log(`compiled code cached in ${cache}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

await (process.argv.includes("--warm") ? warm() : bundle());
