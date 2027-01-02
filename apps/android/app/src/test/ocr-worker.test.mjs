// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../main/assets/web/ocr/worker.js", import.meta.url), "utf8");
const HOME = "http://127.0.0.1:54781/ocr/";

// The worker as it is in the app, with an engine that only writes down what it is asked. The real one reads pages in the emulator
// (BasedUITest.scanText).
function worker({ gradient = 0, json = { blocks: [] }, init = 0, recognize = 0, missing = [] } = {}) {
  const asked = [], calls = [], answers = [], files = new Map();
  class Api {
    Init(...all) { calls.push(["Init", ...all]); return init; }
    SetVariable(...all) { calls.push(["SetVariable", ...all]); return true; }
    SetImageFile(exif, angle) { calls.push(["SetImageFile", exif, angle]); return files.get("/input")?.length ? 0 : 1; }
    FindLines() { calls.push(["FindLines"]); }
    GetGradient() { return gradient; }
    Recognize() { calls.push(["Recognize"]); return recognize; }
    GetJSONText() { return JSON.stringify(json); }
    Clear() { calls.push(["Clear"]); }
  }
  const self = {
    URL, location: { href: HOME + "worker.js" },
    console: new Proxy({}, { get() { throw new Error("Nothing about a page is logged."); } }),
    importScripts: (at) => {
      asked.push(at);
      self.TesseractCore = async ({ locateFile, print, printErr }) => {
        print("quiet"); printErr("quiet");
        asked.push(locateFile("tesseract-core-simd-lstm.wasm"));
        return { TessBaseAPI: Api, FS: { writeFile: (name, bytes) => files.set(name, bytes), unlink: (name) => files.delete(name) } };
      };
    },
    fetch: async (at) => { asked.push(at); return new Response("some bytes", { status: missing.includes(at) ? 404 : 200 }); },
    postMessage: (answer) => answers.push(answer),
  };
  self.self = self;
  runInNewContext(script, self);
  const read = async (at) => { await self.onmessage({ data: at }); return JSON.parse(JSON.stringify(answers.pop())); };
  return { read, asked, calls, files };
}

const line = (text, more = {}) => ({ text, confidence: 91, bbox: { x0: 10, y0: 20, x1: 210, y1: 50 }, ...more });

test("A page becomes lines with their place, and the engine only takes what lies next to it", async () => {
  const { read, asked, calls, files } = worker({ json: { blocks: [
    { paragraphs: [{ lines: [line("Invoice 7319\n", { baseline: { x0: 10, y0: 45, x1: 210, y1: 46 } })] }] },
    { paragraphs: [{ lines: [line("12,50 €\n"), line(null)] }] },
  ] } });
  assert.deepEqual(await read("/__picked/1"), { angle: 0, lines: [
    { text: "Invoice 7319\n", sure: 91, base: [10, 45, 210, 46], height: 30 },
    { text: "12,50 €\n", sure: 91, base: [10, 50, 210, 50], height: 30 },
  ] });
  assert.deepEqual(asked, [..."tesseract-core-simd-lstm.js tesseract-core-simd-lstm.wasm deu.traineddata eng.traineddata".split(" ").map((name) => HOME + name), "/__picked/1"]);
  assert.deepEqual(calls, [["Init", null, "deu+eng", 1], ["SetVariable", "tessedit_pageseg_mode", "3"], ["SetImageFile", 1, 0], ["FindLines"], ["Recognize"], ["Clear"]]);
  assert.equal(files.has("/input"), false);
});

test("A leaning page is turned straight before it is read, and the answer says by how much", async () => {
  const { read, calls } = worker({ gradient: -0.05 });
  assert.deepEqual(await read("/__picked/1"), { angle: -0.05, lines: [] });
  assert.deepEqual(calls.filter(([name]) => name === "SetImageFile"), [["SetImageFile", 1, 0], ["SetImageFile", 1, -0.05]]);
});

test("The engine starts once, and every page is fetched once", async () => {
  const { read, asked, calls } = worker();
  await read("/__picked/1");
  await read("/__picked/2");
  assert.deepEqual(asked.slice(-2), ["/__picked/1", "/__picked/2"]);
  assert.equal(calls.filter(([name]) => name === "Init").length, 1);
});

test("Whatever goes wrong is answered with null, and the picture does not stay", async () => {
  for (const wrong of [{ init: -1 }, { recognize: -1 }, { json: null }, { missing: ["/__picked/1"] }, { missing: [HOME + "deu.traineddata"] }]) {
    const { read, files } = worker(wrong);
    assert.equal(await read("/__picked/1"), null, JSON.stringify(wrong));
    assert.equal(files.has("/input"), false);
  }
});
