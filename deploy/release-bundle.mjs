// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Server-Paket einer Version: node deploy/release-bundle.mjs <version> <zielordner>
// schreibt based-server-<version>.tar.gz (und .sha256) mit allem, was man neben Docker braucht. Die Compose-Datei ist
// deploy/docker-compose.yml, nur mit dem fertigen Image statt des Baus – so können die beiden nicht auseinanderlaufen.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const IMAGE = "ghcr.io/elija-7580/based-server";
const HERE = fileURLToPath(new URL(".", import.meta.url));

function swap(text, from, to) {
  if (text.split(from).length !== 2) throw new Error(`docker-compose.yml: expected exactly once: ${from}`);
  return text.replace(from, () => to);
}

/**
 * Der Browser der Agenten braucht ein zweites Image (Stufe `browser` im Dockerfile), das keine Version veröffentlicht:
 * ihn gibt es nur für Server, die selbst bauen. Das Paket bietet ihn deshalb nicht an.
 */
function withoutBrowser(compose) {
  const from = compose.indexOf("  # Browser der Agenten (docs/agent-browser.md)"), to = compose.indexOf("  backup:\n");
  if (from < 0 || to < from) throw new Error("docker-compose.yml: expected the browser service before backup");
  let out = compose.slice(0, from) + compose.slice(to);
  for (const part of [
    "      # Browser der Agenten (Dienst `browser` unten); ohne ihn fehlt der Socket, und der Schalter in Based bleibt aus.\n      BASED_BROWSER_SOCKET: /browser-socket/browser.sock\n",
    "      - browser-socket:/browser-socket\n",
    "networks:\n  # Eigenes Netz: vom Browser aus ist der Server nicht erreichbar.\n  browser:\n",
    "  browser-data:\n  browser-socket:\n",
  ]) out = swap(out, part, "");
  return out;
}

/** Compose-Datei mit fertigem Image; welche Version läuft, steht in .env. */
export function releaseCompose(compose) {
  let out = swap(withoutBrowser(compose), "    build:\n      context: ..\n      dockerfile: deploy/Dockerfile\n", `    image: ${IMAGE}:\${BASED_VERSION:?the version to run, e.g. 1.0.0}\n`);
  out = swap(out, "      BASED_BUILD: ${BASED_BUILD:-unknown}\n", "");
  // Based Notes speichert keine Claude-Abo-Token: jeder meldet sein eigenes Claude Code im Container an (README.md).
  out = swap(out, "      # Claude-Abo ohne Anmeldung im Container: Token aus `claude setup-token` (auf dem eigenen Rechner erzeugt)\n      CLAUDE_CODE_OAUTH_TOKEN: ${CLAUDE_CODE_OAUTH_TOKEN:-}\n      BASED_CODING_ENV: claude=CLAUDE_CODE_OAUTH_TOKEN\n", "");
  const body = out.slice(out.indexOf("services:"));
  return "# based-server with a ready-made image. README.md explains the setup, .env holds your settings.\n#   docker compose up -d\n" + body;
}

/** .env-Vorlage: die Version statt des Standes aus dem Quellcode. */
export function releaseEnv(example, version) {
  const plain = swap(example, "# Optional: Claude plan without signing in inside the container: token from `claude setup-token`.\nCLAUDE_CODE_OAUTH_TOKEN=\n", "");
  return `# The version to run. ./upgrade.sh changes it for you.\nBASED_VERSION=${version}\n` + swap(plain, "# Git revision or release tag shown to the owner.\nBASED_BUILD=unknown\n", "");
}

export function writeBundle(version, out) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`not a version: ${version}`);
  const work = mkdtempSync(join(tmpdir(), "based-bundle-"));
  try {
    const dir = join(work, "based-server");
    mkdirSync(dir);
    const read = (name) => readFileSync(join(HERE, name), "utf8");
    writeFileSync(join(dir, "docker-compose.yml"), releaseCompose(read("docker-compose.yml")));
    writeFileSync(join(dir, ".env.example"), releaseEnv(read(".env.example"), version));
    writeFileSync(join(dir, "README.md"), read("release/README.md"));
    copyFileSync(join(HERE, "..", "LICENSE"), join(dir, "LICENSE"));
    copyFileSync(join(HERE, "Caddyfile"), join(dir, "Caddyfile"));
    for (const [from, to] of [["backup.sh", "backup.sh"], ["restore.sh", "restore.sh"], ["release/upgrade.sh", "upgrade.sh"]]) {
      copyFileSync(join(HERE, from), join(dir, to));
      chmodSync(join(dir, to), 0o755);
    }
    mkdirSync(out, { recursive: true });
    const name = `based-server-${version}.tar.gz`, file = join(out, name);
    execFileSync("tar", ["-czf", file, "--owner=0", "--group=0", "-C", work, "based-server"]);
    writeFileSync(`${file}.sha256`, `${createHash("sha256").update(readFileSync(file)).digest("hex")}  ${name}\n`);
    return file;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [version, out] = process.argv.slice(2);
  if (!version || !out) { console.error("usage: release-bundle.mjs <version> <folder>"); process.exit(2); }
  console.log(writeBundle(version, out));
}
