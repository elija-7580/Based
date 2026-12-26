#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Builds basednotes.app from src/next into public/. The server hands out public/ as it stands on the branch `deploy`.
//
//   node apps/website/scripts/build-next.mjs                 → apps/website/public/
//   node apps/website/scripts/build-next.mjs --out DIR
//   node apps/website/scripts/build-next.mjs --preview DIR   → one index.html with every page inside, for a preview
//                                                              without a web server of its own
//
// No dependencies. Every page is complete HTML: it can be read and crawled without JavaScript.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FONTS, SITE, document, frame, main } from "../src/next/lib/html.mjs";
import { home } from "../src/next/pages/home.mjs";
import { product } from "../src/next/pages/product.mjs";
import { compare } from "../src/next/pages/compare.mjs";
import { guides } from "../src/next/pages/guides.mjs";
import { more } from "../src/next/pages/more.mjs";
import { ICONS, MARKS } from "../src/next/lib/brand.mjs";
import { FACTS, NAME } from "../src/next/lib/facts.mjs";
import { tone } from "../src/next/lib/look.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const NEXT = join(ROOT, "src", "next");
/** The sentence parser is the app's own file, so the website and the app read a sentence the same way. */
const QUICK_ENTRY = join(ROOT, "..", "web", "src", "calendar", "quickEntry.ts");

export const PAGES = [home, ...product, ...compare, ...guides, ...more];
export const outFile = (p) => p.path.endsWith("/") ? p.path.slice(1) + "index.html" : p.path.slice(1);
export const ogName = (p) => p.path === "/" ? "home" : p.path.replace(/^\/|\/$/g, "").replace(/\W/g, "-");
const INDEXNOW = "caa95b75dee849c39bf1585e3ee8f906";
const hash = (s) => createHash("sha256").update(s).digest("hex").slice(0, 10);
const read = (f) => readFileSync(join(NEXT, f), "utf8");

export const quickEntry = () => stripTypeScriptTypes(readFileSync(QUICK_ENTRY, "utf8"));

/** One script from the modules: each becomes a function that returns its exports. No bundler needed for ten files. */
export function bundle() {
  const mods = [["world", read("demo/world.mjs")], ["views", read("demo/views.mjs")], ["act", read("demo/act.mjs")], ["scenes", read("demo/scenes.mjs")], ["minis", read("demo/minis.mjs")], ["quick-entry", quickEntry()], ["morph", read("client/morph.mjs")], ["demo", read("client/demo.mjs")], ["paper", read("client/paper.mjs")], ["site", read("client/site.mjs")], ["visits", read("client/visits.mjs")]];
  const out = mods.map(([name, src]) => {
    const names = [];
    const body = src
      .replace(/^import\s*\{([^}]*)\}\s*from\s*"[^"]*\/([\w-]+)\.mjs";?$/gm, (_, n, from) => `const {${n}} = M[${JSON.stringify(from)}];`)
      .replace(/^export\s+\{([^}]*)\};?$/gm, (_, n) => { names.push(...n.split(",").map((x) => x.trim()).filter(Boolean)); return ""; })
      .replace(/^export\s+(async function|function|const|let|class)\s+([\w$]+)/gm, (_, kind, n) => { names.push(n); return `${kind} ${n}`; });
    if (/^\s*(import|export)\s/m.test(body)) throw new Error(`${name}: import or export left over`);
    return `M[${JSON.stringify(name)}] = (() => {\n${body}\nreturn { ${[...new Set(names)].join(", ")} };\n})();`;
  });
  return `// SPDX-License-Identifier: AGPL-3.0-or-later\n// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich\nconst M = {};\n${out.join("\n")}\n`;
}

const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const sitemap = () => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${PAGES.filter((p) => p.index !== false).map((p) => `<url><loc>${xml(SITE + p.path)}</loc><lastmod>${p.date}</lastmod></url>`).join("\n")}\n</urlset>\n`;
const llms = () => `# ${NAME.full}\n\n> ${home.description}\n\nPrivate beta. Built by one person in Vienna. Licence: AGPL-3.0. Code: https://github.com/elija-7580/Based\n\n## Facts\n\n${FACTS.map(([, t]) => `- ${t}`).join("\n")}\n\n${[["Product", [home, ...product]], ["Comparisons", compare], ["Guides", guides], ["More", more.filter((p) => p.index !== false)]].map(([h, l]) => `## ${h}\n\n${l.map((p) => `- [${p.title}](${SITE}${p.path}): ${p.description}`).join("\n")}`).join("\n\n")}\n`;

function put(dir, file, data) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), data); }

/** Pictures get their hash into the name, so the server can keep them in the cache for a year. */
function pictures(out) {
  const map = new Map();
  for (const f of readdirSync(join(NEXT, "shots"))) {
    const data = readFileSync(join(NEXT, "shots", f)), name = f.replace(/\.webp$/, `.${hash(data)}.webp`);
    put(out, `assets/shots/${name}`, data); map.set(`/shots/${f}`, `/assets/shots/${name}`);
  }
  return (html) => html.replace(/\/shots\/[\w-]+\.webp/g, (m) => map.get(m) ?? (() => { throw new Error(`picture missing: ${m}`); })());
}

/** Same for the two fonts. `css` gets the new names, and so does the preload in the head of each page. */
function fonts(out) {
  let css = read("site.css");
  for (const [k, name] of Object.entries(FONTS)) {
    const data = readFileSync(join(NEXT, name)), to = `/assets/${k}.${hash(data)}.woff2`;
    put(out, to.slice(1), data); css = css.replace(`url("${name}")`, `url("${to}")`); FILES[name] = to;
  }
  for (const f of ["display-OFL.txt", "pen-OFL.txt"]) put(out, `assets/${f}`, readFileSync(join(NEXT, "fonts", f)));
  return css;
}
/** Browsers keep a tab icon for weeks and never ask again under the same name. With the hash in the name a new icon is a new
 *  address. The plain names stay for everyone who asks for them without reading the page. */
function icons(out) {
  const to = {}, png = (f) => readFileSync(join(NEXT, "icons", f));
  for (const [k, name, ext, data] of [["svg", "tab", "svg", ICONS.tab], ["png", "tab", "png", png("tab-96.png")], ["touch", "touch", "png", png("touch-180.png")]]) {
    to[k] = `/assets/${name}.${hash(data)}.${ext}`; put(out, to[k].slice(1), data);
  }
  put(out, "favicon.ico", png("favicon.ico")); put(out, "apple-touch-icon.png", png("touch-180.png"));
  return to;
}
const FILES = {};
const named = (html) => Object.entries(FILES).reduce((h, [a, b]) => h.replaceAll(a, b), html);

export function build(out) {
  rmSync(out, { recursive: true, force: true });
  const css = fonts(out), js = `${bundle()}M.site.start();\nM.visits.start();\n`;
  const cssPath = `/assets/site.${hash(css)}.css`, jsPath = `/assets/site.${hash(js)}.js`;
  put(out, cssPath.slice(1), css); put(out, jsPath.slice(1), js);
  const pics = pictures(out), tab = icons(out);
  for (const p of PAGES) {
    const og = `/og/${ogName(p)}.jpg`;
    put(out, outFile(p), pics(named(document(p, { css: cssPath, js: jsPath, og: existsSync(join(NEXT, og)) ? og : "/og.png", icons: tab }))));
  }
  if (existsSync(join(NEXT, "og"))) cpSync(join(NEXT, "og"), join(out, "og"), { recursive: true });
  put(out, "sitemap.xml", sitemap()); put(out, "llms.txt", llms());
  put(out, "robots.txt", `User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${SITE}/sitemap.xml\n`);
  // IndexNow (Bing and others) takes notes about changed pages only from whoever can put this file here. The key is public.
  put(out, `${INDEXNOW}.txt`, INDEXNOW);
  // The proof for the Search Console, and the picture for links that were shared before each page had its own.
  cpSync(join(ROOT, "src", "static", "googleabce878e470a9194.html"), join(out, "googleabce878e470a9194.html"));
  cpSync(join(NEXT, "og.png"), join(out, "og.png"));
  for (const [f, svg] of Object.entries(MARKS)) put(out, f, svg);
  // Mails that were already sent load their picture from here.
  cpSync(join(ROOT, "src", "static", "mail"), join(out, "mail"), { recursive: true });
  return PAGES.length;
}

/** Every page in one file. Links become #names, because a preview has no folders to serve. */
export function preview(out) {
  rmSync(out, { recursive: true, force: true });
  const pics = pictures(out), name = (p) => p === "/" ? "home" : p.replace(/^\/|\/$/g, "").replace(/\//g, "-");
  const known = new Set(PAGES.map((p) => p.path));
  const links = (h) => pics(h.replaceAll("-1360.webp", ".webp")).replace(/(href|src|srcset)="([^"]*)"/g, (m, a, v) => {
    if (a === "href") { const [p, frag] = v.split("#"); return known.has(p) ? `href="#${name(p)}"` : v.startsWith("#") && frag ? `href="#" data-to="${frag}"` : m; }
    // One file per picture is enough here: the large one.
    return `${a}="${v.split(", ").at(-1).replace(/^\/assets\//, "assets/")}"`;
  });
  // The fonts go into the stylesheet, so the preview has one file less to find.
  put(out, "site.css", Object.values(FONTS).reduce((c, f) => c.replace(`url("${f}")`, `url("data:font/woff2;base64,${readFileSync(join(NEXT, f)).toString("base64")}")`), read("site.css")));
  put(out, "site.js", `${bundle()}
const view = document.getElementById("main"), pages = new Map([...document.querySelectorAll("template[data-page]")].map((t) => [t.dataset.page, t]));
function show() { const t = pages.get(location.hash.slice(1)) ?? pages.get("home"); view.replaceChildren(t.content.cloneNode(true)); document.title = t.dataset.title; document.body.dataset.tone = t.dataset.tone; for (const d of document.querySelectorAll(".top details")) d.open = false; scrollTo({ top: 0, behavior: "instant" }); }
document.addEventListener("click", (e) => { const a = e.target.closest("a[data-to]"); if (a) { e.preventDefault(); document.getElementById(a.dataset.to)?.scrollIntoView({ behavior: "smooth" }); } });
document.addEventListener("submit", (e) => { if (e.target.matches("[data-waitlist]")) { e.preventDefault(); e.stopImmediatePropagation(); const n = e.target.querySelector(".note"); n.textContent = "This is a preview, so nothing was sent."; n.dataset.state = "ok"; } }, true);
addEventListener("hashchange", () => { show(); M.site.page(); });
show(); M.site.start();
`);
  put(out, "index.html", `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Based Website, Entwurf</title>
<meta name="claude:search" content="Entwurf der neuen Website für Based mit allen Seiten">
<meta name="color-scheme" content="light dark">
<link rel="stylesheet" href="site.css">
</head>
<body>
${links(frame.header())}
<main id="main" tabindex="-1"></main>
${links(frame.footer())}
${PAGES.filter((p) => p.path !== "/404.html").map((p) => `<template data-page="${name(p.path)}" data-tone="${tone(p.path)}" data-title="${p.title.replace(/"/g, "&quot;")}">${links(main(p))}</template>`).join("\n")}
<script type="module" src="site.js"></script>
</body>
</html>
`);
  const html = readFileSync(join(out, "index.html"), "utf8");
  for (const f of readdirSync(join(out, "assets", "shots"))) if (!html.includes(f)) rmSync(join(out, "assets", "shots", f));
  return PAGES.length;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? undefined : process.argv[i + 1]; };
  const p = arg("--preview"), out = resolve(p ?? arg("--out") ?? join(ROOT, "public"));
  console.log(`${p ? preview(out) : build(out)} pages → ${out}`);
}
