// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Figuren im Einstieg der App (docs/design/README.md, „Einstieg“). Es sind die Zeichnungen der Website, nicht eigene:
// Quelle ist apps/website/src/next/lib/ink.mjs. Hier bekommen sie feste Farben und werden zu Dateien, weil der Tisch
// darunter in Hell und Dunkel hell bleibt.
//   node docs/design/figures/build.mjs [Pfad zu ink.mjs]
// Die Wörter in Kugelschreiber schreibt pen.py daneben.
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const source = process.argv[2] ? pathToFileURL(process.argv[2]) : new URL("../../../apps/website/src/next/lib/ink.mjs", import.meta.url);
const { art } = await import(source);
const { strike } = await import(new URL("pen.mjs", source));
const OUT = new URL("../../../apps/web/src/screens/figures/", import.meta.url);

/** Tisch (wie Token `desk-*`, hell) und der kräftige Ton dazu für Flächen in der Zeichnung. */
const TONES = { sun: ["#FFDF7E", "#F7B733"], mint: ["#C4EBD0", "#74C792"], sky: ["#CBE2FF", "#85B8FF"], peach: ["#FFD9BC", "#FFA167"], lilac: ["#DDD3FF", "#AE98FA"] };
const FIGURES = [["run", "sun"], ["plug", "sun"], ["crew-wait", "sun"], ["safe", "mint"], ["call", "sky"], ["build", "peach"], ["move", "lilac"],
  // Die Vorlagen am Ende: klein gezeigt, deshalb mit kräftigerem Strich.
  ["tasks", "sun", 4.4], ["wait", "peach", 4.4], ["calendar", "sky", 4.4], ["notes", "mint", 4.4]];

const mixWithPaper = (hex) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.45 + 255 * 0.55).toString(16).padStart(2, "0")).join("").toUpperCase();
for (const [name, tone, ink = 3.4] of FIGURES) {
  const [desk, deep] = TONES[tone];
  const fill = { ink: "#1D1D1F", paper: "#FFFFFF", pen: "#0A66F0", snow: "#FFFFFF", night: "#1D1D1F", deep, tint: mixWithPaper(desk) };
  const stroke = { ink: "#1D1D1F", paper: "#FFFFFF", pen: "#0A55DB", snow: "#FFFFFF" };
  const svg = art(name).replace(/class="([^"]*)"/g, (_, names) => names.split(" ").map((c) =>
    c.startsWith("f-") ? `fill="${fill[c.slice(2)]}"` : c.startsWith("s-") ? `stroke="${stroke[c.slice(2)]}"` : "").filter(Boolean).join(" "));
  const [, , w, h] = /viewBox="([^"]+)"/.exec(svg)[1].split(" ");
  writeFileSync(new URL(`${name}.svg`, OUT), svg.replace(/^<svg[^>]*viewBox/, `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" fill="none" stroke-width="${ink}" stroke-linecap="round" stroke-linejoin="round" viewBox`).replace(' aria-hidden="true"', "") + "\n");
}
// Der Strich durch ein gedrucktes Wort; er dehnt sich auf dessen Breite.
const [, box, d] = /viewBox="([^"]+)".*? d="([^"]+)"/.exec(strike("our server"));
writeFileSync(new URL("strike.svg", OUT), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" preserveAspectRatio="none" fill="none" stroke="#0A55DB" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>\n`);
