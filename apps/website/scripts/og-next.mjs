#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Draws the picture a shared link shows (1200 × 630), one for each page, into src/next/og/. Run it after changing a
// headline, a colour or a drawing; build-next.mjs only copies the results and needs no browser.
//
//   node apps/website/scripts/og-next.mjs            (needs Playwright with Chromium)
//   node apps/website/scripts/og-next.mjs beta confirmation  only these; `confirmation` is the head of the mail (server/mail.png)
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FONTS, lockup } from "../src/next/lib/html.mjs";
import { art } from "../src/next/lib/ink.mjs";
import { drawing, tone } from "../src/next/lib/look.mjs";
import { PAGES, ogName } from "./build-next.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const NEXT = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "next");
const data = (f, type) => `data:${type};base64,${readFileSync(join(NEXT, f)).toString("base64")}`;
/** The stylesheet of the site with its fonts inside, so a headline looks here like on its page, pen marks included. */
const css = Object.values(FONTS).reduce((c, f) => c.replace(`url("${f}")`, `url("${data(f, "font/woff2")}")`), readFileSync(join(NEXT, "site.css"), "utf8"));

const html = (p) => {
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(p.body)[1], small = h1.replace(/<[^>]+>/g, "").length > 46;
  const who = drawing(p.path) ?? (p.path === "/" ? "run" : "notes");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><style>${css}
body{position:relative;width:1200px;height:630px;overflow:hidden;background:var(--desk)}
.brand{position:absolute;left:40px;top:26px;zoom:1.5}
h1{position:absolute;left:60px;top:148px;width:1080px;font-size:${small ? 62 : 74}px;line-height:1.06}h1 .pk:has(.pen-ring){margin-inline-start:.14em}
.lead{position:absolute;left:60px;bottom:52px;width:560px;font-size:24px;line-height:1.42;max-width:none}
.ink{--u:1.42px;position:absolute;right:64px;bottom:0;max-height:330px}</style>
<body data-tone="${tone(p.path)}"><span class="brand">${lockup()}</span><h1>${h1}</h1><p class="lead">${p.description}</p>${art(who)}`;
};

/** Head of the confirmation mail, 560 × 200 at twice the size: the desk of /beta/ and somebody who waits. */
const mailHead = () => `<!doctype html><html lang="en"><meta charset="utf-8"><style>${css}
body{position:relative;width:560px;height:200px;overflow:hidden;background:var(--desk)}
.brand{position:absolute;left:20px;top:16px;zoom:1.25}
.ink{--u:.72px;position:absolute;right:36px;bottom:0}</style>
<body data-tone="${tone("/beta/")}"><span class="brand">${lockup()}</span>${art("wait")}`;

const only = process.argv.slice(2), wanted = (name) => !only.length || only.includes(name);
mkdirSync(join(NEXT, "og"), { recursive: true });
const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 1200, height: 630 }, reducedMotion: "reduce" });
let n = 0;
for (const p of PAGES.filter((x) => x.index !== false && wanted(ogName(x)))) {
  await page.setContent(html(p)); await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())]));
  await page.screenshot({ path: join(NEXT, "og", `${ogName(p)}.jpg`), type: "jpeg", quality: 84 }); n++;
}
if (wanted("confirmation")) {
  const mail = await browser.newPage({ viewport: { width: 560, height: 200 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
  await mail.setContent(mailHead()); await mail.evaluate(() => document.fonts.ready);
  await mail.screenshot({ path: join(NEXT, "..", "..", "server", "mail.png") }); n++;
}
await browser.close();
console.log(`${n} pictures → src/next/og/ and server/mail.png`);
