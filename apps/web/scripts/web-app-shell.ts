// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

const publicFiles = ["index.html", "manifest.webmanifest", "apple-touch-icon.png", "based-192.png", "based-512.png", "based-maskable-512.png", "based-tab.svg"];
const digest = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("base64");

export const LAZY_WORKER = "based-sw-lazy.js";

/** Only immutable shell modules, fonts, workers and SQLite belong here. Exclude optional ONNX image processing,
 * font fallbacks for old browsers, source maps and anything copied into public/ by a hosting environment. */
export function shellFiles(files: string[]) {
  return [...publicFiles, ...files.filter((file) => /^assets\/[^/]+-[a-zA-Z0-9_-]{8}\.(?:m?js|css|woff2)$/.test(file)
    || /^assets\/sqlite3-[a-zA-Z0-9_-]{8}\.wasm$/.test(file)).sort()];
}

/** These scripts and everything they import statically, directly or through others. */
function withImports(scripts: readonly string[], read: (path: string) => string): ReadonlySet<string> {
  const reached = new Set(scripts);
  // A Set visits entries added while it is being walked.
  for (const path of reached) {
    for (const [, file] of read(path).matchAll(/(?:\bimport|\bfrom)\s*"\.\/([^"]+\.m?js)"/g)) reached.add("assets/" + file);
  }
  return reached;
}

// Beta keeps AI off, including in the store worker. Fetching all dynamic chunks on install would
// undo this split. Worker chunks are emitted as assets by Vite, so use their stable entry names too.
// The name only proposes: the build merges small parts, and visible views import some of these. Whatever a stored file
// imports statically is stored too, or that view would not open offline after the first visit. The exception is the AI
// code itself (models, tools): beta never fetches it unasked (BSD-595, e2e/beta-build.spec.ts). Settings must not import it
// statically (#1013): their AI sections load on their own and say so when they are offline.
export function shellManifest(files: string[], channel: string | undefined, hash: (path: string) => string, read: (path: string) => string = () => "") {
  const ai = /^assets\/(?:tools|aiConfig|cloudTools|mcp)-/;
  const named = /^assets\/(?:tools|aiConfig|connection|land|cloudTools|mcp|Agent[A-Z]\w*|Chat[A-Z]\w*|CliChats|CodingScreen|PhoneAsk|ProjectChat|TaskSession)-[a-zA-Z0-9_-]{8}\.m?js$/;
  const scripts = channel === "beta" ? files.filter((path) => /^assets\/[^/]+\.m?js$/.test(path)) : [];
  const needed = withImports(scripts.filter((path) => !named.test(path)), read);
  return shellFiles(files).map((path) => {
    const entry = [path, hash(path)];
    const boldFont = /^assets\/(?:schibsted|literata)[^/]*\.woff2$/i.test(path);
    if (boldFont || (channel === "beta" && named.test(path) && (ai.test(path) || !needed.has(path)))) entry.push("lazy");
    return entry;
  });
}

/**
 * Test builds only (BASED_LAZY_SHELL=on, used in Chromium): the same worker, but it fetches and verifies each file on first use. The shipped
 * worker stores all of the app right after the first load. Every browser test starts with an empty profile, so that
 * alone took a third of the computing time of the whole browser run.
 */
export function lazyManifest(manifest: string[][]) {
  return manifest.map(([path, hash]) => (path === "index.html" ? [path, hash!] : [path!, hash!, "lazy"]));
}

export function renderWorker(hashes: string[][]) {
  const worker = readFileSync(new URL("./web-app-worker.js", import.meta.url), "utf8");
  const manifest = JSON.stringify(hashes);
  const revision = digest(worker + manifest);
  return "const __BASED_SHELL_FILES__ = " + manifest + ";\nconst __BASED_SHELL_REVISION__ = " +
    JSON.stringify(revision) + ";\n" + worker;
}

export function webAppShell(): Plugin {
  return {
    name: "based-web-app-shell",
    apply: "build",
    enforce: "post",
    writeBundle({ dir }, bundle) {
      if (!dir || !bundle["index.html"]) return;
      const hashes = shellManifest(Object.keys(bundle), process.env.BASED_CHANNEL, (path) => digest(readFileSync(join(dir, path))), (path) => readFileSync(join(dir, path), "utf8"));
      writeFileSync(join(dir, "based-sw.js"), renderWorker(hashes));
      if (process.env.BASED_LAZY_SHELL === "on") writeFileSync(join(dir, LAZY_WORKER), renderWorker(lazyManifest(hashes)));
    },
  };
}
