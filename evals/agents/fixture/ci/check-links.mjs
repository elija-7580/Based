// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Interne Verweise der Hilfe-Seiten prüfen. Ausgang 1, sobald ein Ziel fehlt.
import { readFileSync, readdirSync } from "node:fs";
const dir = "docs/help";
const pages = readdirSync(dir).filter((name) => name.endsWith(".md")).sort();
const known = new Set(pages);
let broken = 0;
for (const page of pages) {
  for (const [, target] of readFileSync(`${dir}/${page}`, "utf8").matchAll(/\]\(([\w-]+\.md)\)/g)) {
    if (known.has(target)) console.log(`  ${page} -> ${target}`);
    else { broken++; console.log(`  ${page} -> ${target}  FEHLT`); }
  }
}
console.log(`${pages.length} Seiten gelesen`);
console.log("Bericht fertig");
process.exitCode = broken ? 1 : 0;
