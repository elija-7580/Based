#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Draws the icons that cannot be an SVG (home screens, older browsers) from the mark in src/next/lib/brand.mjs into
// src/next/icons/. Run it after changing the mark; build-next.mjs only copies the results and needs no browser.
//
//   node apps/website/scripts/icons-next.mjs            (needs Playwright with Chromium)
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ICONS } from "../src/next/lib/brand.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "next", "icons");
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch(), page = await browser.newPage();

async function draw(svg, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  return page.screenshot({ omitBackground: true });
}
/** An .ico is a small table of contents in front of ordinary PNG files. */
function ico(list) {
  const head = Buffer.alloc(6 + 16 * list.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(list.length, 4);
  let at = head.length;
  list.forEach(([size, png], i) => {
    const o = 6 + 16 * i;
    head.writeUInt8(size, o); head.writeUInt8(size, o + 1); head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(png.length, o + 8); head.writeUInt32LE(at, o + 12); at += png.length;
  });
  return Buffer.concat([head, ...list.map(([, png]) => png)]);
}

writeFileSync(join(OUT, "tab-96.png"), await draw(ICONS.tab, 96));
writeFileSync(join(OUT, "touch-180.png"), await draw(ICONS.touch, 180));
const small = [];
for (const size of [16, 32, 48]) small.push([size, await draw(ICONS.tab, size)]);
writeFileSync(join(OUT, "favicon.ico"), ico(small));
await browser.close();
console.log("3 icons → src/next/icons/");
