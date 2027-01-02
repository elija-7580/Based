#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Misst, wie gut ein Modell Handschrift liest (BSD-268), mit denselben Bildern und Anweisungen wie das Board.
//   node scripts/handwriting/measure.mjs
//     zeichnet nur die erfundenen Proben und sagt, wo sie liegen. Sendet nichts.
//   ANTHROPIC_API_KEY=… node scripts/handwriting/measure.mjs --send --provider anthropic --model <Modell>
//   OPENAI_API_KEY=…    node scripts/handwriting/measure.mjs --send --provider openai --model <Modell>
//   node scripts/handwriting/measure.mjs --send --provider local --model <Modell> [--base-url http://127.0.0.1:11434/v1]
//     liest die Proben wirklich. Bei anthropic und openai kostet jedes Bild Geld.
//   --pictures <Ordner>   eigene Proben: je Bild `name.png` und daneben `name.txt` mit dem richtigen Text
//   --variants <n>        Schreibweisen je erfundener Probe (Standard 2)
//   --out <Ordner>        Ziel für Bilder und Ergebnis (Standard: neuer Ordner im Temp-Verzeichnis)
// Eigene Proben gehören nicht ins Repo.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { SAMPLES, strokesOf } from "./samples.mjs";
import { score, summarize } from "./score.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PARALLEL = 4, TIMEOUT_MS = 60_000, MAX_TOKENS = 4096;
const KEYS = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" };
// Vite und Playwright gehören zu apps/web.
const web = createRequire(join(ROOT, "apps/web/package.json"));
const load = (name) => import(pathToFileURL(web.resolve(name)).href).then((m) => m.default?.chromium ? m.default : m);

const { values: o } = parseArgs({ options: {
  send: { type: "boolean", default: false }, provider: { type: "string" }, model: { type: "string" }, "base-url": { type: "string" },
  pictures: { type: "string" }, variants: { type: "string", default: "2" }, out: { type: "string" },
} });

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** Erst prüfen, dann zeichnen: ohne Modell und Schlüssel beginnt kein Lauf, der senden soll. */
function checkOptions() {
  if (!(Number(o.variants) >= 1)) fail("--variants braucht eine Zahl ab 1.");
  if (!o.send) return;
  if (!o.model || !["anthropic", "openai", "local"].includes(o.provider)) fail("--send braucht --provider anthropic|openai|local und --model.");
  const key = KEYS[o.provider];
  if (key && !process.env[key]) fail(`${key} fehlt in der Umgebung.`);
}

async function drawSamples(vite, variants) {
  const built = await vite.build({ configFile: false, root: ROOT, logLevel: "error", build: { write: false, minify: false, lib: { entry: join(ROOT, "scripts/handwriting/page.ts"), formats: ["iife"], name: "page" } } });
  const script = [built].flat()[0].output.find((f) => f.type === "chunk").code;
  const { chromium } = await load("@playwright/test");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: script });
    const drawn = [];
    for (const s of SAMPLES) for (let v = 0; v < variants; v++) {
      const png = await page.evaluate((strokes) => globalThis.inkPicture(strokes), strokesOf(s.draw, v));
      drawn.push({ id: `${s.id}-${v + 1}`, text: s.text, png });
    }
    return drawn;
  } finally {
    await browser.close();
  }
}

const ownPictures = (dir) => readdirSync(dir).filter((f) => f.endsWith(".png")).sort().map((f) => ({
  id: basename(f, ".png"), text: readFileSync(join(dir, f.replace(/\.png$/, ".txt")), "utf8"), png: readFileSync(join(dir, f)).toString("base64"),
}));

async function readAll(vite, pictures) {
  const server = await vite.createServer({ configFile: false, root: ROOT, logLevel: "error", appType: "custom", server: { middlewareMode: true, watch: null, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
  try {
    const from = (path) => server.ssrLoadModule(join(ROOT, path));
    const [{ ModelEngine }, { AnthropicProvider }, { OpenAIProvider }, reader] = await Promise.all([
      from("packages/brain/src/engine.ts"), from("packages/brain/src/providers/anthropic.ts"), from("packages/brain/src/providers/openai.ts"), from("packages/editor/src/handwriting/reader.ts"),
    ]);
    const baseURL = o["base-url"] ? { baseURL: o["base-url"] } : {};
    const provider = o.provider === "anthropic" ? new AnthropicProvider({ apiKey: process.env.ANTHROPIC_API_KEY, ...baseURL })
      : o.provider === "openai" ? new OpenAIProvider({ apiKey: process.env.OPENAI_API_KEY, ...baseURL }) : OpenAIProvider.ollama(baseURL);
    const read = async ({ id, text, png }) => {
      const engine = new ModelEngine({ provider, model: o.model, policy: { mode: "plan" }, maxSteps: 1, maxTokensPerReply: MAX_TOKENS });
      let answer = "", cost = 0, error;
      const begun = performance.now();
      try {
        const ask = { system: reader.HANDWRITING_SYSTEM, prompt: reader.HANDWRITING_PROMPT, images: [{ mimeType: "image/png", data: png }] };
        for await (const e of engine.run(ask, AbortSignal.timeout(TIMEOUT_MS))) {
          if (e.type === "text") answer = e.text;
          else if (e.type === "usage") cost += e.costUSD ?? 0;
          else if (e.type === "failed") error = e.message;
        }
        if (!error) answer = reader.parseReading(answer);
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      return { id, expected: text, actual: error ? "" : answer, ...(error ? { error } : score(text, answer)), cost, ms: Math.round(performance.now() - begun) };
    };
    const results = new Array(pictures.length);
    let next = 0;
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      while (next < pictures.length) { const i = next++; results[i] = await read(pictures[i]); }
    }));
    return results;
  } finally {
    await server.close();
  }
}

checkOptions();
const out = o.out ?? mkdtempSync(join(tmpdir(), "based-handwriting-"));
mkdirSync(out, { recursive: true });
const vite = await load("vite");
const pictures = o.pictures ? ownPictures(o.pictures) : await drawSamples(vite, Number(o.variants));
if (!pictures.length) fail("Keine Bilder gefunden.");
if (!o.pictures) for (const p of pictures) writeFileSync(join(out, `${p.id}.png`), Buffer.from(p.png, "base64"));
if (!o.send) {
  console.log(`${pictures.length} Bilder${o.pictures ? "" : ` in ${out}`}. Nichts gesendet; lesen lassen mit --send.`);
} else {
  const results = await readAll(vite, pictures), read = results.filter((r) => !r.error), total = summarize(read);
  for (const r of results) console.log(`${r.exact ? "✓" : "✗"} ${r.id} · ${r.ms} ms${r.error ? ` · ${r.error}` : r.exact ? "" : `\n    soll ${JSON.stringify(r.expected)}\n    ist  ${JSON.stringify(r.actual)}`}`);
  console.log(`\n${o.provider}/${o.model}: ${total.exact} von ${total.samples} genau, Zeichenfehler ${(total.errorRate * 100).toFixed(1)} %, erfunden ${total.invented}, Fehler ${results.length - read.length}, etwa $${results.reduce((n, r) => n + r.cost, 0).toFixed(4)}`);
  writeFileSync(join(out, "result.json"), JSON.stringify({ provider: o.provider, model: o.model, total, results }, null, 2));
  console.log(`Ergebnis: ${join(out, "result.json")}`);
  if (results.length !== read.length) process.exitCode = 1;
}
