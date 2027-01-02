// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Reads the text of scanned pages on the phone, one after the other. bridge.js starts it with the address of a page, which is good
// for one request. Engine and language data lie next to this file (app/build.gradle.kts), nothing is fetched from anywhere else,
// nothing is kept and nothing about a page is logged. ScanText.kt reads the answer, and turns its lines back onto the page.
(() => {
  const LANGUAGES = ["deu", "eng"];
  /** The engine with the small models only (OEM_LSTM_ONLY), and a page with any layout (PSM_AUTO). */
  const SMALL_MODELS = 1;
  const ANY_LAYOUT = "3";
  /** In radians. Lines that lean more than this are read on a picture turned straight. */
  const LEANS = 0.005;
  /** Where SetImageFile looks for the picture. */
  const PICTURE = "/input";
  const quiet = () => {};
  const beside = (name) => new URL(name, self.location.href).href;

  const bytes = async (address) => {
    const found = await fetch(address);
    if (!found.ok) throw new Error("Not there.");
    return new Uint8Array(await found.arrayBuffer());
  };

  const start = async () => {
    self.importScripts(beside("tesseract-core-simd-lstm.js"));
    const core = await self.TesseractCore({ locateFile: beside, print: quiet, printErr: quiet });
    for (const language of LANGUAGES) core.FS.writeFile(`/${language}.traineddata`, await bytes(beside(`${language}.traineddata`)));
    const api = new core.TessBaseAPI();
    if (api.Init(null, LANGUAGES.join("+"), SMALL_MODELS) === -1) throw new Error("The engine did not start.");
    api.SetVariable("tessedit_pageseg_mode", ANY_LAYOUT);
    return { core, api };
  };

  /** `angle`: how far the picture is turned around its middle before it is read. */
  const show = (api, angle) => { if (api.SetImageFile(1, angle) === 1) throw new Error("Not a picture."); };

  const line = ({ text, confidence, bbox, baseline }) => {
    const base = baseline ?? { x0: bbox.x0, y0: bbox.y1, x1: bbox.x1, y1: bbox.y1 };
    return { text, sure: confidence, base: [base.x0, base.y0, base.x1, base.y1], height: bbox.y1 - bbox.y0 };
  };

  const read = ({ core, api }, picture) => {
    core.FS.writeFile(PICTURE, picture);
    try {
      show(api, 0);
      api.FindLines();
      const gradient = api.GetGradient();
      const angle = Math.abs(gradient) >= LEANS ? gradient : 0;
      if (angle) show(api, angle);
      if (api.Recognize(null) !== 0) throw new Error("Not read.");
      const blocks = JSON.parse(api.GetJSONText()).blocks ?? [];
      const lines = blocks.flatMap((block) => block.paragraphs ?? []).flatMap((paragraph) => paragraph.lines ?? []);
      return { angle, lines: lines.filter(({ text, bbox }) => text && bbox).map(line) };
    } finally {
      core.FS.unlink(PICTURE);
      api.Clear();
    }
  };

  let engine;
  // Null: this page could not be read. Why would only be a guess, and could name what is on it. bridge.js then starts a new worker.
  self.onmessage = async ({ data: address }) => {
    let answer = null;
    try { answer = read(await (engine ??= start()), await bytes(address)); } catch { /* answered with null */ }
    self.postMessage(answer);
  };
})();
