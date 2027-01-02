// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// What PDF.js finds in the PDF that Tests/ScanTests.swift made of a receipt that doesn't exist, and the name the app
// suggests for it. The text is put together as in apps/web/src/drive/aiTools.ts.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {test} from "node:test";
import {pathToFileURL} from "node:url";
import {scanName} from "../../../web/src/phone/scanName.ts";

const web = createRequire(new URL("../../../web/package.json", import.meta.url));
const {getDocument} = await import(pathToFileURL(web.resolve("pdfjs-dist/legacy/build/pdf.mjs")).href);

async function read(path) {
  const task = getDocument({data: new Uint8Array(readFileSync(path))});
  const pdf = await task.promise, pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const {items} = await (await pdf.getPage(n)).getTextContent();
    pages.push(items.map((item) => item.str + (item.hasEOL ? "\n" : "")).join("").replace(/[ \t]+\n/g, "\n").trim());
  }
  await task.destroy();
  return pages;
}

test("every page keeps its own words, and the name comes from them", async () => {
  const pages = await read(process.env.BASED_SCAN_PDF);
  assert.deepEqual(pages, ["Papierwerk\nRechnung 7319\nDatum 15.12.2026", "Lieferung 4817", ""]);
  assert.equal(scanName(pages, new Date(2026, 11, 20)), "2026-12-15 Papierwerk Rechnung 7319.pdf");
});
