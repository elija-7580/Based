// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Icons der Mac-App (icns, ico, png) aus apps/desktop/icon.svg. Bis 32 px kommen sie aus icon-small.svg: dort steht das
// B ohne Beine, weil sie so klein nur Unruhe wären.
//   node docs/design/logo/desktop-icons.mjs     (nach build.mjs; nutzt `tauri icon`)
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DESKTOP = new URL("../../../apps/desktop/", import.meta.url).pathname;
const OUT = join(DESKTOP, "src-tauri/icons");
const tmp = mkdtempSync(join(tmpdir(), "based-icons-"));
const make = (file, dir) => {
  execFileSync("pnpm", ["exec", "tauri", "icon", file, "-o", join(tmp, dir)], { cwd: DESKTOP, stdio: "ignore" });
  return (name) => join(tmp, dir, name);
};
const large = make("icon.svg", "large"), small = make("icon-small.svg", "small");

/** Einträge einer icns-Datei: Kennung (4 Zeichen), Länge samt Kopf, Daten. */
function icns(file) {
  const data = readFileSync(file), out = [];
  for (let at = 8; at < data.length;) { const size = data.readUInt32BE(at + 4); out.push([data.toString("latin1", at, at + 4), data.subarray(at, at + size)]); at += size; }
  return out;
}
/** 16 px (is32, s8mk), 32 px (il32, l8mk) und 16 px doppelt (ic11). */
const SMALL = ["is32", "s8mk", "il32", "l8mk", "ic11"];
const little = new Map(icns(small("icon.icns")));
const parts = icns(large("icon.icns")).map(([kind, data]) => (SMALL.includes(kind) ? little.get(kind) : data));
const head = Buffer.from("icns\0\0\0\0", "latin1");
head.writeUInt32BE(8 + parts.reduce((n, p) => n + p.length, 0), 4);
writeFileSync(join(OUT, "icon.icns"), Buffer.concat([head, ...parts]));

/** Bilder einer ico-Datei: Verzeichniseintrag (16 Byte) und Daten; Breite 0 heißt 256. */
function ico(file) {
  const data = readFileSync(file);
  return Array.from({ length: data.readUInt16LE(4) }, (_, i) => {
    const entry = Buffer.from(data.subarray(6 + 16 * i, 22 + 16 * i)), at = entry.readUInt32LE(12);
    return { size: entry[0] || 256, entry, image: data.subarray(at, at + entry.readUInt32LE(8)) };
  });
}
const tiny = new Map(ico(small("icon.ico")).map((x) => [x.size, x]));
const images = ico(large("icon.ico")).map((x) => (x.size <= 32 ? tiny.get(x.size) : x));
let at = 6 + 16 * images.length;
for (const x of images) { x.entry.writeUInt32LE(at, 12); at += x.image.length; }
const dir = Buffer.from([0, 0, 1, 0, images.length, 0]);
writeFileSync(join(OUT, "icon.ico"), Buffer.concat([dir, ...images.map((x) => x.entry), ...images.map((x) => x.image)]));

copyFileSync(small("32x32.png"), join(OUT, "32x32.png"));
for (const name of ["128x128.png", "128x128@2x.png", "icon.png"]) copyFileSync(large(name), join(OUT, name));
rmSync(tmp, { recursive: true });
