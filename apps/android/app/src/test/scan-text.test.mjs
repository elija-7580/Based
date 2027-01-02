// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// What PDF.js finds in the PDF of a scan. BASED_SCAN_PDF is the one ScanTextTest.kt made of made-up lines, BASED_SCAN_DEVICE_PDF
// the one the app made on a device of pictures it read itself (BasedUITest.scanText). The text is put together as in
// apps/web/src/drive/aiTools.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const web = createRequire(new URL("../../../../web/package.json", import.meta.url));
const { getDocument } = await import(pathToFileURL(web.resolve("pdfjs-dist/legacy/build/pdf.mjs")).href);
const madeUp = process.env.BASED_SCAN_PDF;
const device = process.env.BASED_SCAN_DEVICE_PDF;

/** The items of every page, and its text. */
async function read(path) {
  const task = getDocument({ data: new Uint8Array(readFileSync(path)) });
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      const { items } = await (await pdf.getPage(number)).getTextContent();
      pages.push({ items, text: items.map((item) => item.str + (item.hasEOL ? "\n" : "")).join("").replace(/[ \t]+\n/g, "\n").trim() });
    }
    return pages;
  } finally { await task.destroy(); }
}

/** Where the line with this word begins, how long it is and how far it goes up to the right. */
function line({ items }, word) {
  const at = items.findIndex((item) => item.str.includes(word));
  assert.notEqual(at, -1, `No item with ${word}`);
  const first = items.slice(0, at).findLastIndex((item) => item.hasEOL) + 1;
  const last = items.findIndex((item, index) => index >= at && item.hasEOL);
  const all = items.slice(first, last === -1 ? undefined : last + 1).filter((item) => item.str.trim());
  const [a, b, , , x, y] = all[0].transform;
  const end = all.at(-1);
  return { x, y, angle: Math.atan2(b, a), length: Math.hypot(end.transform[4] - x, end.transform[5] - y) + end.width };
}

const near = (found, wanted, by, what) => assert.ok(Math.abs(found - wanted) <= by, `${what} is ${found} instead of ${wanted}`);

test("every page keeps its own words, where they stand", { skip: !madeUp && "no PDF" }, async () => {
  const pages = await read(madeUp);
  assert.deepEqual(pages.map((page) => page.text), ["Papierwerk Köln GmbH\nInvoice 7319\nGesamt für Äpfel 12,50 €\n(a\\) <b> >> ET Tj", "Delivery 4817", ""]);
  // Worked out by hand from the picture: 1500 x 2000 points on paper of 631.5 x 842, read after a turn of 0.05.
  const invoice = line(pages[0], "7319");
  near(invoice.x, 118.12, 0.1, "x"); near(invoice.y, 579.72, 0.1, "y"); near(invoice.angle, 0.05, 0.001, "the angle"); near(invoice.length, 252.6, 5, "the length");
  near(line(pages[1], "4817").angle, -0.05, 0.001, "the angle of the second page");
});

test("the app reads tilted receipts on the device and puts the words on their page", { skip: !device && "no PDF of a device" }, async () => {
  const pages = await read(device);
  assert.equal(pages.length, 3);
  assert.match(pages[0].text, /Invoice 7319/); assert.doesNotMatch(pages[0].text, /4817/);
  assert.match(pages[1].text, /Delivery 4817/); assert.doesNotMatch(pages[1].text, /7319/);
  assert.match(pages[0].text, /Größe für Äpfel/); assert.match(pages[0].text, /12,50 ?€/);
  assert.equal(pages[2].text, "");
  // BasedUITest.kt turns the first sheet by 3 degrees clockwise and the second by 3 degrees the other way, around the middle of
  // 900 x 1273 points, and writes the first line from 90, 220. The PDF measures 595.3 x 842 and counts from below.
  const turned = (3 * Math.PI) / 180;
  near(line(pages[0], "7319").angle, -turned, 0.015, "the angle of the first page"); near(line(pages[1], "4817").angle, turned, 0.015, "the angle of the second page");
  const by = 842 / 1273;
  const start = (sign) => [450 - 360 * Math.cos(turned) + sign * 416.5 * Math.sin(turned), 636.5 - 416.5 * Math.cos(turned) - sign * 360 * Math.sin(turned)];
  for (const [page, word, sign] of [[pages[0], "7319", 1], [pages[1], "4817", -1]]) {
    const [x, y] = start(sign);
    near(line(page, word).x, x * by, 12, `x of ${word}`); near(line(page, word).y, 842 - y * by, 12, `y of ${word}`);
  }
});

test("a PDF was there to read", () => assert.ok(madeUp || device, "Set BASED_SCAN_PDF or BASED_SCAN_DEVICE_PDF"));
