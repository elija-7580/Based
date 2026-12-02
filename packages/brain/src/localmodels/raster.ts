// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Rasterbilder für lokale Bildmodelle (ADR 0018, Nachtrag „Bilder im Abruf“). Rein: das Entpacken von JPEG/PNG wird
// hineingereicht (`ImageDecoder`), hier stehen nur Verkleinern und das Umrechnen in die Eingabe eines Modells.

/** Entpacktes Bild, 8 Bit je Kanal, RGBA zeilenweise. */
export interface Raster {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** Entpackt eine Bilddatei. `undefined`: kein lesbares Bild (oder ein Format, das der Host nicht kann). */
export interface ImageDecoder {
  decode(bytes: Uint8Array, mime: string, signal?: AbortSignal): Promise<Raster | undefined>;
}

/** Größte Kantenlänge, die verarbeitet wird (Schutz vor riesigen Dateien). */
export const MAX_RASTER_SIDE = 12000;

export function validRaster(r: Raster | undefined): r is Raster {
  return !!r && Number.isInteger(r.width) && Number.isInteger(r.height) && r.width > 0 && r.height > 0
    && r.width <= MAX_RASTER_SIDE && r.height <= MAX_RASTER_SIDE && r.data.length === r.width * r.height * 4;
}

export type ResizeFilter = "bicubic" | "bilinear";

const cubic = (x: number) => {
  // Keys-Kern mit a = −0,5 (wie „bicubic“ in Pillow).
  const a = -0.5;
  x = Math.abs(x);
  if (x < 1) return ((a + 2) * x - (a + 3)) * x * x + 1;
  if (x < 2) return (((x - 5) * x + 8) * x - 4) * a;
  return 0;
};
const linear = (x: number) => {
  x = Math.abs(x);
  return x < 1 ? 1 - x : 0;
};

/** Gewichte je Zielpixel; beim Verkleinern wird der Kern gedehnt (kein Flimmern durch ausgelassene Pixel). */
function taps(from: number, to: number, filter: ResizeFilter): { start: Int32Array; weights: Float32Array[] } {
  const kernel = filter === "bicubic" ? cubic : linear;
  const scale = from / to;
  const stretch = Math.max(1, scale);
  const support = (filter === "bicubic" ? 2 : 1) * stretch;
  const start = new Int32Array(to);
  const weights: Float32Array[] = [];
  for (let i = 0; i < to; i++) {
    const center = (i + 0.5) * scale;
    const lo = Math.max(0, Math.floor(center - support));
    const hi = Math.min(from, Math.ceil(center + support));
    const w = new Float32Array(Math.max(1, hi - lo));
    let sum = 0;
    for (let k = 0; k < w.length; k++) {
      const v = kernel((lo + k + 0.5 - center) / stretch);
      w[k] = v;
      sum += v;
    }
    if (sum === 0) { w.fill(0); w[0] = 1; sum = 1; }
    for (let k = 0; k < w.length; k++) w[k] = w[k]! / sum;
    start[i] = lo;
    weights.push(w);
  }
  return { start, weights };
}

/**
 * Bild auf `width` × `height` bringen und als drei Farbebenen zurückgeben (Werte 0–255, nicht gerundet), Reihenfolge
 * Rot, Grün, Blau. Durchsichtiges liegt auf Weiß (ein freigestelltes Logo soll nicht schwarz werden).
 */
export function resizeRGB(src: Raster, width: number, height: number, filter: ResizeFilter = "bicubic"): Float32Array {
  const { width: sw, height: sh, data } = src;
  const x = taps(sw, width, filter);
  const y = taps(sh, height, filter);
  // Erst waagerecht (sh Zeilen × width Spalten), dann senkrecht.
  const mid = new Float32Array(sh * width * 3);
  for (let row = 0; row < sh; row++) {
    for (let i = 0; i < width; i++) {
      const w = x.weights[i]!;
      let r = 0, g = 0, b = 0;
      let at = (row * sw + x.start[i]!) * 4;
      for (let k = 0; k < w.length; k++, at += 4) {
        const alpha = data[at + 3]! / 255;
        const back = 255 * (1 - alpha);
        r += w[k]! * (data[at]! * alpha + back);
        g += w[k]! * (data[at + 1]! * alpha + back);
        b += w[k]! * (data[at + 2]! * alpha + back);
      }
      const o = (row * width + i) * 3;
      mid[o] = r; mid[o + 1] = g; mid[o + 2] = b;
    }
  }
  const plane = width * height;
  const out = new Float32Array(plane * 3);
  for (let j = 0; j < height; j++) {
    const w = y.weights[j]!;
    for (let i = 0; i < width; i++) {
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < w.length; k++) {
        const o = ((y.start[j]! + k) * width + i) * 3;
        r += w[k]! * mid[o]!;
        g += w[k]! * mid[o + 1]!;
        b += w[k]! * mid[o + 2]!;
      }
      const p = j * width + i;
      out[p] = Math.min(255, Math.max(0, r));
      out[plane + p] = Math.min(255, Math.max(0, g));
      out[2 * plane + p] = Math.min(255, Math.max(0, b));
    }
  }
  return out;
}

/** Farbebenen (0–255) in die Eingabe eines Modells umrechnen: `(x / 255 − mean) / std` je Kanal, an Ort und Stelle. */
export function normalizePlanes(planes: Float32Array, mean: readonly [number, number, number], std: readonly [number, number, number]): Float32Array {
  const plane = planes.length / 3;
  for (let c = 0; c < 3; c++) {
    const m = mean[c]!, s = std[c]!;
    for (let p = c * plane, end = p + plane; p < end; p++) planes[p] = (planes[p]! / 255 - m) / s;
  }
  return planes;
}

/** Ausschnitt (an den Bildrand geklemmt). `undefined`, wenn nichts übrig bleibt. */
export function cropRaster(src: Raster, x: number, y: number, width: number, height: number): Raster | undefined {
  const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(src.width, Math.ceil(x + width)), y1 = Math.min(src.height, Math.ceil(y + height));
  const w = x1 - x0, h = y1 - y0;
  if (w <= 0 || h <= 0) return undefined;
  const data = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row++) {
    const at = ((y0 + row) * src.width + x0) * 4;
    data.set(src.data.subarray(at, at + w * 4), row * w * 4);
  }
  return { width: w, height: h, data };
}

/** Um 90° gegen den Uhrzeigersinn drehen (hochkant stehende Schrift liegt danach waagerecht). */
export function rotateLeft(src: Raster): Raster {
  const { width: w, height: h } = src;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const from = (y * w + x) * 4;
      const to = ((w - 1 - x) * h + y) * 4;
      data[to] = src.data[from]!; data[to + 1] = src.data[from + 1]!; data[to + 2] = src.data[from + 2]!; data[to + 3] = src.data[from + 3]!;
    }
  }
  return { width: h, height: w, data };
}
