#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Lizenztexte der Rust-Pakete in der Mac-App → apps/web/scripts/licenses/rust.txt. Die Web-App baut ohne Rust, deshalb
// liegt die Liste fertig im Repo. Nach jeder Änderung an apps/desktop/src-tauri/Cargo.lock neu erzeugen:
//   node ci/rust-licenses.mjs      (braucht cargo; lädt die Quellen der Pakete, baut nichts)
// apps/web/src/shell/thirdPartyLicenses.test.ts wird rot, wenn sie nicht mehr zu Cargo.lock passt.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const licenses = join(root, "apps/web/scripts/licenses");
const apache = readFileSync(join(licenses, "Apache-2.0.txt"), "utf8").trim();

const mit = readFileSync(join(licenses, "MIT.txt"), "utf8").trim();
/** Pakete ohne Lizenzdatei, deren Text ein Schwesterpaket mit derselben Lizenz mitbringt (von Hand geprüft). */
const TEXT_FROM = { "alloc-stdlib": "alloc-no-stdlib", selectors: "cssparser" };

const packages = new Map();
for (const target of ["aarch64-apple-darwin", "x86_64-apple-darwin"]) {
  const meta = JSON.parse(execFileSync("cargo", ["metadata", "--locked", "--format-version", "1", "--filter-platform", target],
    { cwd: join(root, "apps/desktop/src-tauri"), encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] }));
  const byID = new Map(meta.packages.map((p) => [p.id, p]));
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const seen = new Set();
  const queue = [meta.resolve.root];
  while (queue.length) {
    const id = queue.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    // Nur was im Programm steckt: Bau- und Testpakete (kind "build"/"dev") nicht.
    for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) queue.push(d.pkg);
    const p = byID.get(id);
    if (p.source) packages.set(`${p.name} ${p.version}`, p);
  }
}

// Gleiche Texte (vor allem Apache-2.0) stehen nur einmal da, mit allen Paketen davor.
const texts = new Map();
const add = (text, key) => {
  const same = text.replace(/\s+/g, " ").trim();
  if (!texts.has(same)) texts.set(same, { text: text.trim(), keys: new Set() });
  texts.get(same).keys.add(key);
};
const ownTexts = (p) => {
  const dir = dirname(p.manifest_path);
  return readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && /^(un)?(licen[cs]e|copying|notice|copyright)([-_.].*)?$/i.test(f.name)).map((f) => f.name).sort()
    .map((f) => readFileSync(join(dir, f), "utf8").replace(/\r\n/g, "\n").trim()).filter(Boolean);
};
const missing = [];
const sorted = [...packages.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
for (const [key, p] of sorted) {
  const sister = [...packages.values()].find((q) => q.name === TEXT_FROM[p.name]);
  const own = [...ownTexts(p), ...(sister ? ownTexts(sister) : [])];
  for (const text of own) add(text, key);
  if (own.length) continue;
  if (/Apache-2\.0/.test(p.license ?? "")) add(apache, key);
  else if (p.license === "MIT") add(`Copyright (c) ${p.authors.join(", ") || `the ${p.name} authors`}\n\n${mit}`, key);
  else missing.push(`${key} (${p.license}, ${p.repository})`);
}
if (missing.length) {
  console.error(`Ohne Lizenztext:\n${missing.join("\n")}`);
  process.exitCode = 1;
}

const line = "-".repeat(72);
const list = sorted.map(([key, p]) => `${key} | ${p.license ?? "see source"} | ${p.repository ?? p.homepage ?? `https://crates.io/crates/${p.name}`}`);
const blocks = [...texts.values()].map((t) => `${line}\nApplies to: ${[...t.keys].join(", ")}\n\n${t.text}`);
writeFileSync(join(licenses, "rust.txt"), `${["Rust packages in the Mac app (name, license, source):", list.join("\n"), ...blocks].join("\n\n")}\n`);
console.log(`${sorted.length} Pakete, ${texts.size} Texte`);
