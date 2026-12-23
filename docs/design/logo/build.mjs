// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erzeugt alle Logo-Dateien aus einer Geometrie (Beschreibung: docs/design/README.md, Abschnitt „Logo“).
//   node docs/design/logo/build.mjs          schreibt SVG und PNG (braucht Chromium über Playwright)
//   node docs/design/logo/build.mjs --check  vergleicht nur die SVG-Dateien (Test: apps/web/src/logoFiles.test.ts)
// Die Icons der Mac-App (icns, ico, png) kommen danach aus apps/desktop/icon.svg, siehe docs/desktop.md.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const ROOT = new URL("../../../", import.meta.url);

/**
 * Das Zeichen im Raster 0..100: ein b in einem Strich, der Punkt sitzt im Bauch. Es ist das Publit-Zeichen, oben und
 * unten gespiegelt (Publit: M400 790 V420 a150 150 0 1 1 150 150 H400, Strich 96, Punkt 58 im Raster 1024).
 */
export const GEOMETRY = { stemX: 29.5, top: 14.5, cx: 50, cy: 65, r: 20.5, stroke: 13, dot: 8 };
const LIGHT = { ink: "#1D1D1F", dot: "#0A66F0", tile: "#FFFFFF", edge: "#000000", edgeOpacity: 0.1 };
const DARK = { ink: "#F5F5F7", dot: "#1470F5", tile: "#1C1C1E", edge: "#FFFFFF", edgeOpacity: 0.14 };

const { stemX, top, cx, cy, r, stroke, dot } = GEOMETRY;
/** Ein Zug: Stamm von oben nach unten, um den Bauch, zurück zum Stamm (so zeichnet ihn auch das Logo-Intro). */
export const STROKE_PATH = `M${stemX} ${top}V${cy}a${r} ${r} 0 1 0 ${r} ${-r}H${stemX}`;

const glyph = (c) =>
  `<path d="${STROKE_PATH}" fill="none" stroke="${c.ink}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>` +
  `<circle cx="${cx}" cy="${cy}" r="${dot}" fill="${c.dot}"/>`;
const centred = (c, scale) => `<g transform="translate(${+(50 * (1 - scale)).toFixed(2)} ${+(50 * (1 - scale)).toFixed(2)}) scale(${scale})">${glyph(c)}</g>`;
const edge = (c) => `<rect x="0.4" y="0.4" width="99.2" height="99.2" rx="22.6" fill="none" stroke="${c.edge}" stroke-opacity="${c.edgeOpacity}" stroke-width="0.8"/>`;
const tile = (c, scale) => `<rect width="100" height="100" rx="23" fill="${c.tile}"/>${edge(c)}${centred(c, scale)}`;
const full = (c, scale) => `<rect width="100" height="100" fill="${c.tile}"/>${centred(c, scale)}`;
const svg = (body, label, viewBox = "0 0 100 100") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img" aria-label="${label}">${body}</svg>\n`;

const ICON = 0.72; // Anteil des Zeichens in der Kachel, wie beim Publit-Icon
const FAVICON = 0.96; // im Browser-Tab größer, damit es bei 16 px lesbar bleibt
const MASKABLE = 0.62; // Android schneidet bis auf einen Kreis zu

const mark = svg(glyph(LIGHT), "Based mark");
const markDark = svg(glyph(DARK), "Based mark on dark");
const favicon = svg(tile(LIGHT, FAVICON), "Based");

export const SVG_FILES = {
  "docs/design/logo/based-mark.svg": mark,
  "docs/design/logo/based-mark-on-dark.svg": markDark,
  "docs/design/logo/based-icon-light.svg": svg(tile(LIGHT, ICON), "Based app icon"),
  "docs/design/logo/based-icon-dark.svg": svg(tile(DARK, ICON), "Based app icon, dark"),
  "apps/web/public/favicon.svg": favicon,
  "apps/website/src/static/favicon.svg": favicon,
  "apps/website/src/static/mark.svg": mark,
  "apps/website/src/static/mark-dark.svg": markDark,
  "docs/marketing/assets/src/mark.svg": mark,
  "docs/marketing/assets/src/mark-dark.svg": markDark,
  // macOS-Raster: Kachel 824 von 1024
  "apps/desktop/icon.svg": svg(`<svg x="100" y="100" width="824" height="824" viewBox="0 0 100 100">${tile(LIGHT, ICON)}</svg>`, "Based", "0 0 1024 1024"),
  // iPhone und Watch: volle Fläche, das System schneidet selbst zu
  "apps/mobile/icon.svg": svg(full(LIGHT, ICON), "Based"),
  "apps/mobile/icon-dark.svg": svg(full(DARK, ICON), "Based, dark"),
};

const PNG_FILES = [
  ["apps/web/public/apple-touch-icon.png", full(LIGHT, ICON), 180],
  ["apps/web/public/based-192.png", tile(LIGHT, ICON), 192],
  ["apps/web/public/based-512.png", tile(LIGHT, ICON), 512],
  ["apps/web/public/based-maskable-512.png", full(LIGHT, MASKABLE), 512],
  ["apps/mobile/src-tauri/icons/icon.png", full(LIGHT, ICON), 1024],
  ["apps/mobile/src-tauri/icons/icon-dark.png", full(DARK, ICON), 1024],
  ["apps/watch/App/Assets.xcassets/AppIcon.appiconset/icon.png", full(LIGHT, ICON), 1024],
];

/** Dateien, die nicht mehr zur Geometrie passen. */
export const outdated = () => Object.entries(SVG_FILES).filter(([file, text]) => readFileSync(new URL(file, ROOT), "utf8") !== text).map(([file]) => file);

async function writePngs() {
  const { chromium } = createRequire(new URL("apps/web/package.json", ROOT))("@playwright/test");
  const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {});
  const page = await browser.newPage();
  for (const [file, body, size] of PNG_FILES) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>*{margin:0}svg{display:block}</style><svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">${body}</svg>`);
    await page.screenshot({ path: new URL(file, ROOT).pathname, omitBackground: true });
    console.log(`${file}  ${size} × ${size}`);
  }
  await browser.close();
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  if (process.argv.includes("--check")) {
    const files = outdated();
    if (files.length) { console.error("Logo-Dateien veraltet, bitte docs/design/logo/build.mjs ausführen:\n" + files.join("\n")); process.exit(1); }
  } else {
    for (const [file, text] of Object.entries(SVG_FILES)) writeFileSync(new URL(file, ROOT), text);
    await writePngs();
  }
}
