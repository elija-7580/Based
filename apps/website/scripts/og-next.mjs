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
import { PAGES, ogName } from "./build-next.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const NEXT = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "next");
const data = (f, type) => `data:${type};base64,${readFileSync(join(NEXT, f)).toString("base64")}`;
const mark = data("based-mark.svg", "image/svg+xml");
/** The app picture of the page: its own first one, otherwise the one that fits. */
const FITS = { tasks: "tasks-board", databases: "database", notes: "page", mail: "mail", calendar: "calendar", meetings: "call", agents: "runs", drive: "project", integrations: "home", "compare-notion": "database", "compare-linear": "tasks", "compare-macro": "home", "compare-multica": "runs", "compare-plane": "tasks-gantt", "compare-appflowy": "board", "compare-anytype": "graph", "compare-obsidian": "page", "compare-superhuman": "mail", "compare-busycal": "calendar", "compare-things": "tasks", "leaving-notion": "database", workspace: "home", home: "home", crm: "person" };

const html = (p) => {
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(p.body)[1].replace(/<br>|<\/span>\s*<span[^>]*>/g, " ").replace(/<[^>]+>/g, "").trim(), pic = FITS[ogName(p)];
  return `<!doctype html><meta charset="utf-8"><style>*{margin:0;box-sizing:border-box}body{position:relative;width:1200px;height:630px;overflow:hidden;background:#fff;color:#1D1D1F;font-family:-apple-system,"SF Pro Display",Inter,"Helvetica Neue",Arial,sans-serif}
.b{position:absolute;left:72px;top:60px;display:flex;align-items:center;gap:14px;font-size:34px;font-weight:700;letter-spacing:-.03em}.b img{height:42px}
h1{position:absolute;left:72px;top:${pic ? 142 : 230}px;width:1040px;font-size:${h1.length > (pic ? 22 : 34) ? 66 : 80}px;line-height:1.04;font-weight:700;letter-spacing:-.036em;text-wrap:balance}
p{position:absolute;left:72px;bottom:64px;width:940px;font-size:28px;line-height:1.4;color:#4A4A50}
.w{position:absolute;left:72px;top:326px;width:1056px;border-radius:18px;box-shadow:0 0 0 1px rgba(0,0,0,.14),0 12px 40px rgba(0,0,0,.12)}</style>
<div class="b"><img src="${mark}" alt="">based</div><h1>${h1}</h1>${pic ? `<img class="w" src="${data(`shots/${pic}-light-1360.webp`, "image/webp")}" alt="">` : `<p>${p.description}</p>`}`;
};

mkdirSync(join(NEXT, "og"), { recursive: true });
const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
let n = 0;
for (const p of PAGES.filter((x) => x.index !== false)) {
  await page.setContent(html(p)); await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await page.screenshot({ path: join(NEXT, "og", `${ogName(p)}.jpg`), type: "jpeg", quality: 84 }); n++;
}
await browser.close();
console.log(`${n} pictures → src/next/og/`);
