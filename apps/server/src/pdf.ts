// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// PDFs lesen in einem eigenen Thread. pdf.js rechnet eine Seite am Stück; eine einzige sehr aufwendige Seite hielte sonst
// alle Anfragen an den Server auf, und eine Zeitgrenze im selben Thread käme nie dran. Der Thread endet nach der Antwort,
// spätestens nach der harten Grenze. Findet sich pdf.js nicht als Datei (Server-Beilage der Mac-App), wird wie früher im
// eigenen Thread gelesen.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

/** So lange werden Seiten gelesen; danach zählt, was da ist. */
const PDF_MS = 20_000;
/** Danach endet der Thread, auch mitten in einer Seite. */
const PDF_HARD_MS = 25_000;
/** So viele PDFs zur gleichen Zeit; jedes liegt ganz im Speicher. */
const AT_ONCE = 2;
const MEMORY_MB = 1024;

export class PdfTimeout extends Error {
  constructor() { super("Reading this PDF took too long."); }
}

export interface PdfRequest {
  read: "text" | "sizes";
  from: number;
  /** Höchstens so viele Seiten und (`text`) so viele Zeichen. */
  pages: number;
  characters?: number;
  ms: number;
}
export interface PdfResult { pageCount: number; title: string; text: { str: string; eol: boolean }[][]; sizes: { width: number; height: number }[]; /** Die Zeit war um, es fehlen Seiten. */ late: boolean }

/** Läuft im Thread als Text und, wenn es ihn nicht gibt, hier: deshalb ohne jeden Bezug nach außen. */
async function readPdf(lib: { getDocument: (o: Record<string, unknown>) => { promise: Promise<unknown> } }, data: Uint8Array, r: PdfRequest): Promise<PdfResult> {
  interface Page { getTextContent(): Promise<{ items: Record<string, unknown>[] }>; getViewport(o: { scale: number }): { width: number; height: number } }
  interface Doc { numPages: number; getPage(n: number): Promise<Page>; getMetadata(): Promise<{ info?: { Title?: unknown } }>; destroy(): Promise<void> }
  const until = Date.now() + r.ms;
  const doc = await lib.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise as Doc;
  try {
    const out: PdfResult = { pageCount: doc.numPages, title: "", text: [], sizes: [], late: false };
    let characters = 0;
    for (let n = r.from; n <= Math.min(doc.numPages, r.from + r.pages - 1); n++) {
      if (r.characters !== undefined && characters >= r.characters) break;
      if (Date.now() > until) { out.late = true; break; }
      const page = await doc.getPage(n);
      if (r.read === "sizes") {
        const v = page.getViewport({ scale: 1 });
        out.sizes.push({ width: v.width, height: v.height });
        continue;
      }
      const items: { str: string; eol: boolean }[] = [];
      for (const i of (await page.getTextContent()).items) if (typeof i.str === "string") { items.push({ str: i.str, eol: i.hasEOL === true }); characters += i.str.length; }
      out.text.push(items);
    }
    const title = r.read === "text" && r.from === 1 ? (await doc.getMetadata().catch(() => undefined))?.info?.Title : undefined;
    if (typeof title === "string") out.title = title;
    return out;
  } finally { void doc.destroy(); }
}

// `__name` setzen manche Übersetzer in benannte Funktionen ein; im Thread gibt es sie sonst nicht.
const THREAD = `const { parentPort, workerData } = require("node:worker_threads");
const __name = (f) => f;
import(workerData.lib).then((lib) => (${readPdf.toString()})(lib, workerData.bytes, workerData.request))
  .then((result) => parentPort.postMessage({ result }), (e) => parentPort.postMessage({ error: String(e && e.message || e) }));`;

let lib: string | undefined | null = null;
function libraryFile(): string | undefined {
  if (lib === null) try { lib = pathToFileURL(createRequire(import.meta.url).resolve("pdfjs-dist/legacy/build/pdf.mjs")).href; } catch { lib = undefined; }
  return lib;
}

function inThread(file: string, bytes: Uint8Array, request: PdfRequest, hardMs: number): Promise<PdfResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(THREAD, { eval: true, execArgv: [], workerData: { lib: file, bytes, request }, transferList: [bytes.buffer as ArrayBuffer], resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB } });
    const end = (f: () => void) => { clearTimeout(timer); f(); void worker.terminate(); };
    const deadline = performance.now() + hardMs;
    const timer = setTimeout(() => end(() => reject(new PdfTimeout())), hardMs);
    worker.once("message", (m: { result?: PdfResult; error?: string }) => end(() => {
      // A large result can finish deserializing after the deadline, before the timer gets a turn.
      if (performance.now() >= deadline) reject(new PdfTimeout());
      else if (m.result) resolve(m.result);
      else reject(new Error(m.error));
    }));
    worker.once("error", (e) => end(() => reject(e)));
    worker.once("exit", () => end(() => reject(new Error("The PDF could not be read."))));
  });
}

let running = 0;
const waiting: (() => void)[] = [];

/** Wirft `PdfTimeout`, wenn es zu lange dauert, sonst den Fehler von pdf.js. `hardMs`: Tests. */
export async function pdf(bytes: Uint8Array, request: Omit<PdfRequest, "ms">, hardMs = PDF_HARD_MS): Promise<PdfResult> {
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else running += 1;
  try {
    // Eine eigene Kopie: sie geht an den Thread über, und pdf.js darf ihren Speicher behalten.
    const own = new Uint8Array(bytes), r = { ...request, ms: PDF_MS }, file = libraryFile();
    return file ? await inThread(file, own, r, hardMs)
      : await readPdf(await import("pdfjs-dist/legacy/build/pdf.mjs") as unknown as Parameters<typeof readPdf>[0], own, r);
  } finally {
    const next = waiting.shift();
    if (next) next(); else running -= 1;
  }
}
