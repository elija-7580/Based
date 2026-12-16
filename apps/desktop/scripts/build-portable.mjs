#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { portableServer } from "../portable/serve-portable.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const web = join(root, "../web");
const cache = join(root, ".cache");
const { values } = parseArgs({ options: { out: { type: "string" }, dist: { type: "string" } } });
const out = values.out ? resolve(values.out) : cache;
mkdirSync(out, { recursive: true });
mkdirSync(cache, { recursive: true });
const stage = mkdtempSync(join(cache, "portable-"));
const dist = join(stage, "web");

try {
  if (values.dist) {
    cpSync(resolve(values.dist), dist, { recursive: true });
  } else {
    const env = { ...process.env, BASED_AI_DEFAULT: "on", BASED_CHANNEL: "dev", VITE_BASED_DESKTOP_PREVIEW: "0" };
    execFileSync(join(web, "node_modules/.bin/vite"), ["build", "--outDir", dist, "--emptyOutDir"], { cwd: web, env, stdio: "inherit" });
  }
  portableServer(dist); // Validate assets before publishing.
  execFileSync(process.execPath, [join(root, "scripts/build-sidecar.mjs"), "--portable"], { cwd: root, stdio: "inherit" });
  for (const [platform, name] of [["linux", "Based-Web-Linux"], ["darwin", "Based-Server-Mac"]]) {
    const dir = join(stage, name);
    const zip = name + ".zip";
    mkdirSync(dir);
    cpSync(dist, join(dir, "web"), { recursive: true });
    copyFileSync(join(root, "../../LICENSE"), join(dir, "LICENSE"));
    // Only ship native terminal modules matching the archive's platform.
    cpSync(join(cache, "portable-sidecar"), join(dir, "server"), {
      recursive: true, filter: (path) => !/^(linux|darwin)-/.test(basename(path)) || basename(path).startsWith(platform + "-"),
    });
    for (const file of ["Start-Based.sh", "LIESMICH.md", "runtime.mjs", "service.mjs", "based-local.mjs", "serve-portable.mjs"]) {
      copyFileSync(join(root, "portable", file), join(dir, file));
    }
    if (platform === process.platform) execFileSync(process.execPath, [join(root, "scripts/verify-local.mjs"), dir], { stdio: "inherit" });
    execFileSync("zip", ["-q", "-r", zip, name], { cwd: stage });
    copyFileSync(join(stage, zip), join(out, zip));
    console.log("Created " + join(out, zip));
  }
} finally {
  rmSync(stage, { recursive: true, force: true });
}
