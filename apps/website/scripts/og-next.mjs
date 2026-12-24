#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Draws the picture a shared link shows (1200 × 630), one for each page, into src/next/og/. Run it after changing a
// headline or an app picture; build-next.mjs only copies the results and needs no browser.
//
//   node apps/website/scripts/og-next.mjs            (needs Playwright with Chromium)
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FONTS } from "../src/next/lib/html.mjs";
import { PAGES, ogName } from "./build-next.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const NEXT = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "next");
const data = (f, type) => `data:${type};base64,${readFileSync(join(NEXT, f)).toString("base64")}`;
const mark = data("based-mark.svg", "image/svg+xml");
/** The app picture of the page: its own first one, otherwise the one that fits. */
const FITS = { tasks: "tasks-board", databases: "database", notes: "page", mail: "mail", calendar: "calendar", meetings: "call", agents: "runs", drive: "project", integrations: "home", "compare-notion": "database", "compare-linear": "tasks", "compare-macro": "home", "compare-multica": "runs", "compare-plane": "tasks-gantt", "compare-appflowy": "board", "compare-anytype": "graph", "compare-obsidian": "page", "compare-superhuman": "mail", "compare-busycal": "calendar", "compare-things": "tasks", "leaving-notion": "database", workspace: "home", home: "home", crm: "person" };

/** The stylesheet of the site with its fonts inside, so a headline looks here like on its page, pen marks included. */
const css = Object.values(FONTS).reduce((c, f) => c.replace(`url("${f}")`, `url("${data(f, "font/woff2")}")`), readFileSync(join(NEXT, "site.css"), "utf8"));

const html = (p) => {
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(p.body)[1], pic = FITS[ogName(p)];
  return `<!doctype html><html lang="en"><meta charset="utf-8"><style>${css}
body{position:relative;width:1200px;height:630px;overflow:hidden;background:var(--desk)}
.b{position:absolute;left:64px;top:50px;display:flex;align-items:center;gap:12px;font-size:32px;font-weight:700;letter-spacing:-.03em}.b img{height:40px}
h1{position:absolute;left:64px;top:${pic ? 122 : 158}px;width:1080px;font-size:${pic ? 64 : 72}px;line-height:1.06}h1 .pk:has(.pen-ring){margin-inline-start:.14em}
.lead{position:absolute;left:64px;bottom:64px;width:900px;font-size:28px;line-height:1.4}
.w{position:absolute;left:96px;top:346px;width:1040px;border-radius:14px;transform:rotate(-1.1deg);box-shadow:0 0 0 1px rgba(0,0,0,.1),0 18px 50px rgba(20,22,40,.2)}</style>
<div class="b"><img src="${mark}" alt="">based</div><h1>${h1}</h1>${pic ? `<img class="w" src="${data(`shots/${pic}-light-1360.webp`, "image/webp")}" alt="">` : `<p class="lead">${p.description}</p>`}`;
};

mkdirSync(join(NEXT, "og"), { recursive: true });
const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 1200, height: 630 }, reducedMotion: "reduce" });
let n = 0;
for (const p of PAGES.filter((x) => x.index !== false)) {
  await page.setContent(html(p)); await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())]));
  await page.screenshot({ path: join(NEXT, "og", `${ogName(p)}.jpg`), type: "jpeg", quality: 84 }); n++;
}
await browser.close();
console.log(`${n} pictures → src/next/og/`);
