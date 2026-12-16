#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Isolated local Tauri build. Never updates an installed copy, contacts an update feed or uses signing credentials.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { signCommands, signTargets } from "./sign-node.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tauri = join(root, "src-tauri");
const cache = join(root, ".cache");
const sidecar = join(cache, "preview-sidecar");
const web = join(cache, "preview-web");
const app = join(cache, "preview-target", "release", "bundle", "macos", "Based Preview.app");
const preview = JSON.parse(readFileSync(join(tauri, "tauri.preview.conf.json"), "utf8"));
const base = JSON.parse(readFileSync(join(tauri, "tauri.conf.json"), "utf8"));
const { values } = parseArgs({ options: { out: { type: "string" } } });
const dest = values.out ? resolve(values.out) : undefined;
const env = {
  ...process.env, CARGO_NET_OFFLINE: "true", CARGO_TARGET_DIR: join(cache, "preview-target"),
  // With release.strip=true macOS 27 can reject proc-macro dylibs (misaligned LINKEDIT).
  CARGO_PROFILE_RELEASE_STRIP: "none", CARGO_PROFILE_RELEASE_BUILD_OVERRIDE_STRIP: "none",
  BASED_CHANNEL: "preview", BASED_AI_DEFAULT: "on", VITE_BASED_DESKTOP_PREVIEW: "1",
};
for (const key of Object.keys(env)) if (/^(APPLE_|TAURI_SIGNING_|TAURI_PRIVATE_KEY)/.test(key)) delete env[key];
const run = (file, args, cwd = root) => execFileSync(file, args, { stdio: "inherit", cwd, env });
const script = (name, ...args) => run(process.execPath, [join(root, "scripts", name), ...args]);
if (process.platform !== "darwin") throw new Error("Use the portable web build on Linux.");
const archive = "Based-Preview-Mac-" + process.arch + ".zip";
if (dest && [preview.productName + ".app", archive].some((name) => existsSync(join(dest, name)))) {
  throw new Error("Choose a new output folder to avoid overwriting an existing preview.");
}
if (!existsSync(join(root, "dist-sidecar/node/bin/node"))) throw new Error("Run the desktop sidecar preparation once to cache its bundled Node.js.");
mkdirSync(cache, { recursive: true });
rmSync(sidecar, { force: true, recursive: true });
script("build-sidecar.mjs", "--preview");
cpSync(join(root, "dist-sidecar/node"), join(sidecar, "node"), { recursive: true });
const whisper = join(root, "dist-sidecar/whisper");
if (existsSync(whisper)) cpSync(whisper, join(sidecar, "whisper"), { recursive: true });
else mkdirSync(join(sidecar, "whisper"));
const arch = process.arch === "arm64" ? "arm64" : "x86_64";
script("check-node.mjs", join(sidecar, "node/bin/node"), "--expect", arch);
for (const args of signCommands(signTargets(sidecar))) run("codesign", args);
const webRoot = join(root, "../web");
run(join(webRoot, "node_modules/.bin/vite"), ["build", "--outDir", web, "--emptyOutDir"], webRoot);
preview.app = { windows: base.app.windows.map((w) => ({ ...w, title: preview.productName })) };
run(join(root, "node_modules/.bin/tauri"), ["build", "--config", JSON.stringify(preview), "--ci", "--bundles", "app", "--no-sign", "--", "--locked"]);
// Preserve ownership of based:// links in the user's installed app.
const plist = join(app, "Contents/Info.plist");
run("plutil", ["-remove", "CFBundleURLTypes", plist]);
run("codesign", ["--force", "--sign", "-", "--options", "runtime", "--entitlements", join(tauri, "Entitlements.plist"), app]);
script("verify-app.mjs", app, "--expect", arch, "--preview");
script("verify-local.mjs", app);
console.log("Verified " + app);
if (dest) {
  mkdirSync(dest, { recursive: true });
  const published = join(dest, preview.productName + ".app");
  run("ditto", [app, published]);
  run("codesign", ["--verify", "--deep", "--strict", published]);
  run("ditto", ["-c", "-k", "--keepParent", published, join(dest, archive)]);
  console.log("Created " + published + " and " + join(dest, archive));
}
