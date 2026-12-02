// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Schrift im Bild (ADR 0018, Nachtrag „Bilder im Abruf“): PP-OCRv5 mobile hinter `ImageTextReader` – ein Modell findet
// die Textzeilen (Wahrscheinlichkeitskarte), ein zweites liest jede Zeile (CTC). Nachgebaut nach den öffentlichen
// Angaben der Modelle (inference.yml: Größen, Mittelwerte, Schwellen, Zeichenliste) und dem dokumentierten Ablauf von
// PaddleOCR (Apache-2.0); kein Code übernommen. Rein: Laufzeit (`OcrRunner`), Entpacker (`ImageDecoder`) und die
// Zeichenliste werden hineingereicht.
// Vereinfachung gegenüber PaddleOCR: Zeilen werden als achsenparallele Rechtecke ausgeschnitten, nicht als gedrehte
// Vierecke. Für Bildschirmfotos, Dokumente und gerade fotografierte Schilder reicht das; stark schräge Schrift wird
// schlechter gelesen.
import type { ImageTextReader } from "../recall/images.js";
import { cropRaster, normalizePlanes, resizeRGB, rotateLeft, validRaster, type ImageDecoder, type Raster } from "./raster.js";

export interface OcrMap {
  data: Float32Array;
  dims: readonly number[];
}

export interface OcrRunner {
  /** `pixels`: 1 × 3 × Höhe × Breite (Blau, Grün, Rot). Ergebnis: Wahrscheinlichkeit „Schrift“ je Pixel (… × Höhe × Breite). */
  detect(pixels: Float32Array, dims: readonly [number, number, number, number], signal?: AbortSignal): Promise<OcrMap>;
  /** `pixels`: 1 × 3 × 48 × Breite. Ergebnis: 1 × Schritte × Klassen (Klasse 0 = leer). */
  recognize(pixels: Float32Array, dims: readonly [number, number, number, number], signal?: AbortSignal): Promise<OcrMap>;
}

export interface OcrOptions {
  id?: string;
  /** Zeichenliste des Lesemodells in Reihenfolge (ohne „leer“ und ohne das Leerzeichen am Ende). */
  characters: readonly string[];
  /** Längere Kante der Eingabe des Suchmodells. */
  detectSide?: number;
  /** Ab hier gilt ein Pixel als Schrift. */
  pixelThreshold?: number;
  /** Mittlere Wahrscheinlichkeit, ab der ein Rechteck als Zeile gilt. */
  boxThreshold?: number;
  /** Wie weit ein Rechteck aufgeweitet wird (die Karte zeigt nur den Kern der Zeile). */
  unclipRatio?: number;
  /** Zeilen, bei denen sich das Lesemodell unsicherer ist, fallen weg. */
  minConfidence?: number;
  maxLines?: number;
  maxChars?: number;
}

export interface OcrBox {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
}

const DET_MEAN = [0.485, 0.456, 0.406] as const;
const DET_STD = [0.229, 0.224, 0.225] as const;
const REC_HEIGHT = 48;
const REC_MIN_WIDTH = 320;
const REC_MAX_WIDTH = 3200;

/** Rot/Grün/Blau-Ebenen zu Blau/Grün/Rot (die Modelle wurden mit OpenCV-Bildern trainiert). */
function toBGR(planes: Float32Array): Float32Array {
  const plane = planes.length / 3;
  const red = planes.slice(0, plane);
  planes.copyWithin(0, 2 * plane, 3 * plane);
  planes.set(red, 2 * plane);
  return planes;
}

/**
 * Zusammenhängende Flächen über der Schwelle als Rechtecke, aufgeweitet und in Lesereihenfolge.
 * Koordinaten in Pixeln der Karte.
 */
export function textBoxes(map: Float32Array, width: number, height: number, opts: { pixelThreshold?: number; boxThreshold?: number; unclipRatio?: number; maxBoxes?: number } = {}): OcrBox[] {
  const pixel = opts.pixelThreshold ?? 0.3, minScore = opts.boxThreshold ?? 0.6, ratio = opts.unclipRatio ?? 1.5, max = opts.maxBoxes ?? 1000;
  if (map.length !== width * height) throw new Error("Text detection returned an unexpected shape");
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  const boxes: OcrBox[] = [];
  for (let start = 0; start < map.length && boxes.length < max; start++) {
    if (seen[start] || !(map[start]! > pixel)) continue;
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const p = stack.pop()!;
      const px = p % width, py = (p - px) / width;
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = py + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = px + dx;
          if (nx < 0 || nx >= width) continue;
          const q = ny * width + nx;
          if (seen[q] || !(map[q]! > pixel)) continue;
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (Math.min(w, h) < 3) continue;
    let sum = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) sum += map[y * width + x]!;
    const score = sum / (w * h);
    if (score < minScore) continue;
    const grow = (w * h * ratio) / (2 * (w + h));
    const bx = Math.max(0, x0 - grow), by = Math.max(0, y0 - grow);
    const bw = Math.min(width, x1 + 1 + grow) - bx, bh = Math.min(height, y1 + 1 + grow) - by;
    if (Math.min(bw, bh) < 5) continue;
    boxes.push({ x: bx, y: by, width: bw, height: bh, score });
  }
  // Lesereihenfolge: Zeilen von oben nach unten; was sich in der Höhe gut zur Hälfte überdeckt, ist eine Zeile.
  boxes.sort((a, b) => a.y + a.height / 2 - (b.y + b.height / 2));
  const out: OcrBox[] = [];
  let line: OcrBox[] = [];
  const flush = () => { out.push(...line.sort((a, b) => a.x - b.x)); line = []; };
  for (const b of boxes) {
    const first = line[0];
    if (first && Math.abs(b.y + b.height / 2 - (first.y + first.height / 2)) > Math.min(first.height, b.height) / 2) flush();
    line.push(b);
  }
  flush();
  return out;
}

/** CTC: häufigste Klasse je Schritt, Wiederholungen zusammenfassen, „leer“ (0) weglassen. */
export function ctcDecode(data: Float32Array, steps: number, classes: number, characters: readonly string[]): { text: string; confidence: number } {
  if (data.length !== steps * classes) throw new Error("Text recognition returned an unexpected shape");
  let text = "", sum = 0, n = 0, last = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0, value = -Infinity;
    for (let c = 0, at = t * classes; c < classes; c++, at++) if (data[at]! > value) { value = data[at]!; best = c; }
    if (best !== 0 && best !== last) {
      // Nach den Zeichen der Liste kommt das Leerzeichen.
      const ch = best - 1 < characters.length ? characters[best - 1]! : best - 1 === characters.length ? " " : "";
      text += ch;
      sum += value;
      n += 1;
    }
    last = best;
  }
  return { text: text.replace(/\s+/g, " ").trim(), confidence: n ? sum / n : 0 };
}

export class PaddleOcrReader implements ImageTextReader {
  readonly id: string;
  private readonly o: Required<Omit<OcrOptions, "id" | "characters">>;
  private readonly characters: readonly string[];

  constructor(private readonly runner: OcrRunner, private readonly decoder: ImageDecoder, opts: OcrOptions) {
    this.id = opts.id ?? "pp-ocrv5-mobile-latin";
    this.characters = opts.characters;
    this.o = {
      detectSide: opts.detectSide ?? 960, pixelThreshold: opts.pixelThreshold ?? 0.3, boxThreshold: opts.boxThreshold ?? 0.6, unclipRatio: opts.unclipRatio ?? 1.5,
      minConfidence: opts.minConfidence ?? 0.5, maxLines: opts.maxLines ?? 200, maxChars: opts.maxChars ?? 4000,
    };
  }

  /** Textzeilen im Bild, in Pixeln des Originals. */
  async findLines(raster: Raster, signal?: AbortSignal): Promise<OcrBox[]> {
    const scale = this.o.detectSide / Math.max(raster.width, raster.height);
    const side = (n: number) => Math.max(32, Math.round((n * scale) / 32) * 32);
    const w = side(raster.width), h = side(raster.height);
    const pixels = toBGR(normalizePlanes(resizeRGB(raster, w, h, "bilinear"), [DET_MEAN[2], DET_MEAN[1], DET_MEAN[0]], [DET_STD[2], DET_STD[1], DET_STD[0]]));
    const map = await this.runner.detect(pixels, [1, 3, h, w], signal);
    const mh = map.dims[map.dims.length - 2], mw = map.dims[map.dims.length - 1];
    if (mh !== h || mw !== w || map.data.length !== w * h) throw new Error("Text detection returned an unexpected shape");
    const sx = raster.width / w, sy = raster.height / h;
    return textBoxes(map.data, w, h, { ...this.o, maxBoxes: this.o.maxLines })
      .map((b) => ({ x: b.x * sx, y: b.y * sy, width: b.width * sx, height: b.height * sy, score: b.score }));
  }

  /** Eine ausgeschnittene Zeile lesen. */
  async readLine(line: Raster, signal?: AbortSignal): Promise<{ text: string; confidence: number }> {
    const flat = line.height >= line.width * 1.5 ? rotateLeft(line) : line;
    const w = Math.min(REC_MAX_WIDTH, Math.max(1, Math.ceil((REC_HEIGHT * flat.width) / flat.height)));
    const full = Math.max(REC_MIN_WIDTH, w);
    const planes = toBGR(normalizePlanes(resizeRGB(flat, w, REC_HEIGHT, "bilinear"), [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]));
    // Rechts mit 0 auffüllen (das Modell kennt keine schmaleren Zeilen).
    const pixels = new Float32Array(3 * REC_HEIGHT * full);
    for (let c = 0; c < 3; c++) for (let y = 0; y < REC_HEIGHT; y++) pixels.set(planes.subarray((c * REC_HEIGHT + y) * w, (c * REC_HEIGHT + y + 1) * w), (c * REC_HEIGHT + y) * full);
    const out = await this.runner.recognize(pixels, [1, 3, REC_HEIGHT, full], signal);
    const classes = out.dims[out.dims.length - 1] ?? 0, steps = out.dims[out.dims.length - 2] ?? 0;
    return ctcDecode(out.data, steps, classes, this.characters);
  }

  async read(image: Uint8Array, mime: string, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted();
    const raster = await this.decoder.decode(image, mime, signal);
    if (!validRaster(raster)) return "";
    const lines: string[] = [];
    let chars = 0;
    for (const box of await this.findLines(raster, signal)) {
      if (chars >= this.o.maxChars) break;
      signal?.throwIfAborted();
      const crop = cropRaster(raster, box.x, box.y, box.width, box.height);
      if (!crop) continue;
      const { text, confidence } = await this.readLine(crop, signal);
      if (!text || confidence < this.o.minConfidence) continue;
      lines.push(text);
      chars += text.length + 1;
    }
    return lines.join("\n");
  }
}

/**
 * Zeichenliste aus der `inference.yml` des Lesemodells (`PostProcess.character_dict`, ein Zeichen je Zeile).
 * Nur dieser eine Listen-Abschnitt wird gelesen – kein allgemeiner YAML-Leser. Einträge können in einfachen oder
 * doppelten Anführungszeichen stehen. Dubletten bleiben (der Platz in der Liste ist die Klasse des Modells).
 */
export function parseCharacterDict(yml: string): string[] {
  const lines = yml.split(/\r?\n/);
  const at = lines.findIndex((l) => /^\s*character_dict:\s*$/.test(l));
  if (at < 0) throw new Error("character_dict not found");
  const out: string[] = [];
  for (let i = at + 1; i < lines.length; i++) {
    const m = /^\s*- ?(.*)$/.exec(lines[i]!);
    if (!m) {
      if (lines[i]!.trim() === "") continue;
      break;
    }
    let v = m[1]!;
    if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1).replaceAll("''", "'");
    else if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
      v = v.slice(1, -1).replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|.)/g, (_, e: string) =>
        e[0] === "x" || e[0] === "u" || e[0] === "U" ? String.fromCodePoint(parseInt(e.slice(1), 16)) : e === "n" ? "\n" : e === "t" ? "\t" : e);
    } else v = v.trim();
    out.push(v);
  }
  if (out.length === 0) throw new Error("character_dict is empty");
  return out;
}
