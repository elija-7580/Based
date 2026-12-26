// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Bilddateien für die lokalen Bildmodelle entpacken (ADR 0018, Nachtrag „Bilder im Abruf“). Rein in JavaScript, damit
// der Server ohne native Bibliotheken auskommt: JPEG mit jpeg-js (BSD-3-Clause), PNG mit pngjs (MIT). Das Format wird
// an den ersten Bytes erkannt, nicht am angegebenen Typ. Alles andere (HEIC, WebP, GIF, SVG) gilt als „nicht lesbar“
// und wird übersprungen – kein Fehler. Sehr große Bilder werden vor dem Entpacken abgelehnt (Speicher).
import { inflateSync } from "node:zlib";
import type { localModels } from "@based/brain";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";

type Raster = localModels.Raster;

/** Mehr Bildpunkte entpackt der Server nicht (50 MP ≈ 200 MB als RGBA). */
export const MAX_DECODE_PIXELS = 50_000_000;

export type ImageKind = "jpeg" | "png";

export function sniffImage(bytes: Uint8Array): ImageKind | undefined {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length > 24 && png.every((b, i) => bytes[i] === b)) return "png";
  return undefined;
}

/** Breite und Höhe aus dem PNG-Kopf (IHDR ist immer der erste Block). */
function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint32(12) !== 0x49484452) return undefined;
  return { width: v.getUint32(16), height: v.getUint32(20) };
}

/**
 * Entpacken die Bilddaten zu mehr, als der Kopf ansagt, oder gibt es einen zweiten Kopf? pngjs begrenzt das nur bei
 * Bildern ohne „interlace“ und nimmt den letzten Kopf.
 */
function pngHonest(bytes: Uint8Array): boolean {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), parts: Uint8Array[] = [];
  let headers = 0;
  for (let at = 8; at + 8 <= bytes.length;) {
    const length = v.getUint32(at), type = v.getUint32(at + 4);
    if (type === 0x49484452 && ++headers > 1) return false;
    if (type === 0x49444154) parts.push(bytes.subarray(at + 8, at + 8 + length));
    if (type === 0x49454e44) break;
    at += 12 + length;
  }
  if (bytes[28] !== 1) return true;
  // Höchstens 4 Kanäle zu 16 Bit, dazu je Zeile der sieben Durchgänge ein Filterbyte.
  const { width, height } = pngSize(bytes)!;
  inflateSync(Buffer.concat(parts), { maxOutputLength: width * height * 8 + height * 7 + 64 });
  return true;
}

export function decodeImage(bytes: Uint8Array): Raster | undefined {
  try {
    const kind = sniffImage(bytes);
    if (kind === "jpeg") {
      const out = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, tolerantDecoding: true, maxResolutionInMP: MAX_DECODE_PIXELS / 1e6, maxMemoryUsageInMB: 768 });
      return { width: out.width, height: out.height, data: out.data };
    }
    if (kind === "png") {
      const size = pngSize(bytes);
      if (!size || size.width === 0 || size.height === 0 || size.width * size.height > MAX_DECODE_PIXELS || !pngHonest(bytes)) return undefined;
      const out = PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      return { width: out.width, height: out.height, data: new Uint8Array(out.data.buffer, out.data.byteOffset, out.data.byteLength) };
    }
    return undefined;
  } catch {
    // Beschädigte oder zu große Datei: wie „kein Bild“.
    return undefined;
  }
}

export const imageDecoder: localModels.ImageDecoder = {
  decode: async (bytes) => decodeImage(bytes),
};
