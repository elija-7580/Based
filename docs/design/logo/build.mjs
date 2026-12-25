// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erzeugt alle Logo-Dateien aus einer Geometrie (Beschreibung: docs/design/README.md, Abschnitt „Logo“).
//   node docs/design/logo/build.mjs          schreibt SVG und PNG (braucht Chromium über Playwright)
//   node docs/design/logo/build.mjs --check  vergleicht nur die SVG-Dateien (Test: apps/web/src/logoFiles.test.ts)
// Die Icons der Mac-App (icns, ico, png) kommen danach aus apps/desktop/icon.svg und icon-small.svg (desktop-icons.mjs).
// Die Online-Website zeigt bis zu ihrer Ablösung noch das alte b (apps/website/src/static), sie gehört nicht dazu.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const ROOT = new URL("../../../", import.meta.url);

/**
 * Das Zeichen im Raster 0..100: das B der Überschriften geht los (Elija, 25. 12. 2026). Der Umriss ist das große B aus
 * Special Gothic Expanded One (OFL 1.1, Copyright The Special Gothic Project Authors), als Pfad und nach vorn geneigt.
 * Dieselbe Form steht in der Website (apps/website/src/next/lib/brand.mjs).
 */
export const GEOMETRY = {
  body: "M21.1 62.9 29.9 7.2 62.8 12.4Q73.7 14.2 79.2 18.8Q84.7 23.3 83.5 30.9Q82.8 34.9 80.3 37.8Q77.7 40.7 72.8 41.9Q77.9 44.5 79.7 47.9Q81.4 51.4 80.7 55.8Q79.5 63.8 72.7 66.9Q65.9 70 54.6 68.3ZM61 23.8 43.8 21.1 42.1 31.9 59.3 34.7Q67.2 35.9 68 30.8L68.1 30.1Q68.9 25.1 61 23.8ZM38.6 53.8 56.5 56.7Q64.6 57.9 65.4 52.5L65.5 51.8Q66.3 46.8 58.2 45.5L40.4 42.7Z",
  /** Bein von der Hüfte zum Knöchel, dazu die Lage des Schuhs. `hip`: um diesen Punkt schwingt das Bein im Logo-Intro. */
  back: { d: "M38.3 63.8Q35.5 78.8 19.5 79.8", shoe: "translate(16.7 80.2) rotate(56) scale(.75)", hip: [38, 64] },
  front: { d: "M58 63.8Q74.9 71.3 76.8 85.4", shoe: "translate(76.8 88.2) rotate(-16) scale(.75)", hip: [58, 64] },
  shoe: "M-5 -6L5 -6C9 -1 19 -1 20 5Q20 7 17 7L-5 7Z",
  legWidth: 6.6,
  shoeEdge: 2.4,
};
/** Unter 24 px sind Beine nur Unruhe: dort steht das B aufrecht und ohne Beine. */
export const STILL = "M6.9 92V8H56.5Q73.1 8 82.2 13.4Q91.3 18.9 91.3 30.4Q91.3 36.4 88.2 41.2Q85.1 46.1 78.2 48.9Q86.2 51.7 89.6 56.3Q93.1 60.9 93.1 67.5Q93.1 79.7 83.8 85.8Q74.5 92 57.6 92ZM56.6 25.2H30.6V41.5H56.6Q68.5 41.5 68.5 33.8V32.7Q68.5 25.2 56.6 25.2ZM30.6 74.5H57.6Q69.8 74.5 69.8 66.3V65.3Q69.8 57.7 57.6 57.7H30.6Z";
const LIGHT = { ink: "#1D1D1F", tile: "#FFFFFF", edge: "#000000", edgeOpacity: 0.1 };
const DARK = { ink: "#F5F5F7", tile: "#1C1C1E", edge: "#FFFFFF", edgeOpacity: 0.14 };

const leg = (l, ink) => `<path d="${l.d}" fill="none" stroke="${ink}" stroke-width="${GEOMETRY.legWidth}" stroke-linecap="round"/>` +
  `<path transform="${l.shoe}" d="${GEOMETRY.shoe}" fill="${ink}" stroke="${ink}" stroke-width="${GEOMETRY.shoeEdge}" stroke-linejoin="round"/>`;
/** Das ganze Zeichen in einer Farbe (`currentColor` für Seiten, die es einbetten: Buchung, Anmeldung für AI-Apps). */
export const walking = (ink) => `${leg(GEOMETRY.back, ink)}${leg(GEOMETRY.front, ink)}<path d="${GEOMETRY.body}" fill="${ink}"/>`;
const still = (ink) => `<path d="${STILL}" fill="${ink}"/>`;
const glyph = (c) => walking(c.ink);
const centred = (c, scale) => `<g transform="translate(${+(50 * (1 - scale)).toFixed(2)} ${+(50 * (1 - scale)).toFixed(2)}) scale(${scale})">${glyph(c)}</g>`;
const edge = (c) => `<rect x="0.4" y="0.4" width="99.2" height="99.2" rx="22.6" fill="none" stroke="${c.edge}" stroke-opacity="${c.edgeOpacity}" stroke-width="0.8"/>`;
const tile = (c, scale) => `<rect width="100" height="100" rx="23" fill="${c.tile}"/>${edge(c)}${centred(c, scale)}`;
const full = (c, scale) => `<rect width="100" height="100" fill="${c.tile}"/>${centred(c, scale)}`;
const svg = (body, label, viewBox = "0 0 100 100") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img" aria-label="${label}">${body}</svg>\n`;

const ICON = 0.72; // Anteil des Zeichens in der Kachel, wie beim Publit-Icon
const STILL_ICON = 0.6; // das stehende B in den kleinen Größen des Mac-Icons
const MASKABLE = 0.62; // Android schneidet bis auf einen Kreis zu

const mark = svg(glyph(LIGHT), "Based mark");
const markDark = svg(glyph(DARK), "Based mark on dark");
/** Browser-Tab: das stehende B auf weißer Kachel. Safari beachtet `prefers-color-scheme` in einem SVG-Symbol nicht
    (WebKit-Fehler 309949); ohne Kachel stünde in der dunklen Tableiste ein schwarzes B auf Schwarz. */
const TAB = 0.78;
const tab = svg(`<rect width="100" height="100" rx="23" fill="${LIGHT.tile}"/><rect x="1" y="1" width="98" height="98" rx="22" fill="none" stroke="${LIGHT.edge}" stroke-opacity=".12" stroke-width="2"/><g transform="translate(${+(50 * (1 - TAB)).toFixed(2)} ${+(50 * (1 - TAB)).toFixed(2)}) scale(${TAB})">${still(LIGHT.ink)}</g>`, "Based");
const macTile = (body) => svg(`<svg x="100" y="100" width="824" height="824" viewBox="0 0 100 100">${body}</svg>`, "Based", "0 0 1024 1024");

export const SVG_FILES = {
  "docs/design/logo/based-mark.svg": mark,
  "docs/design/logo/based-mark-on-dark.svg": markDark,
  "docs/design/logo/based-still.svg": svg(still(LIGHT.ink), "Based mark, small"),
  "docs/design/logo/based-still-on-dark.svg": svg(still(DARK.ink), "Based mark on dark, small"),
  "docs/design/logo/based-icon-light.svg": svg(tile(LIGHT, ICON), "Based app icon"),
  "docs/design/logo/based-icon-dark.svg": svg(tile(DARK, ICON), "Based app icon, dark"),
  // Safari behält ein Tab-Symbol sehr lange unter seinem Namen: ändert sich das Zeichen, bekommt die Datei einen neuen
  "apps/web/public/based-tab.svg": tab,
  "docs/marketing/assets/src/mark.svg": mark,
  "docs/marketing/assets/src/mark-dark.svg": markDark,
  "docs/marketing/assets/src/still.svg": svg(still(LIGHT.ink), "Based mark, small"),
  "docs/marketing/assets/src/still-dark.svg": svg(still(DARK.ink), "Based mark on dark, small"),
  // macOS-Raster: Kachel 824 von 1024; die zweite Datei ist für 16 und 32 px (docs/desktop.md)
  "apps/desktop/icon.svg": macTile(tile(LIGHT, ICON)),
  "apps/desktop/icon-small.svg": macTile(`<rect width="100" height="100" rx="23" fill="${LIGHT.tile}"/>${edge(LIGHT)}<g transform="translate(${50 * (1 - STILL_ICON)} ${50 * (1 - STILL_ICON)}) scale(${STILL_ICON})">${still(LIGHT.ink)}</g>`),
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
