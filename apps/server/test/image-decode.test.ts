// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Bilddateien entpacken (ADR 0018, Nachtrag „Bilder im Abruf“): JPEG und PNG werden gelesen, alles andere übersprungen.
import { crc32, deflateSync } from "node:zlib";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { decodeImage, imageDecoder, sniffImage } from "../src/image-decode.js";

function rgba(w: number, h: number, px: [number, number, number, number]): Buffer {
  const data = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(px, i * 4);
  return data;
}

describe("Bilddateien entpacken", () => {
  it("PNG: Größe und Farben stimmen, auch mit Durchsichtigkeit", () => {
    const png = new PNG({ width: 5, height: 3 });
    png.data = rgba(5, 3, [10, 200, 30, 128]);
    const bytes = new Uint8Array(PNG.sync.write(png));
    expect(sniffImage(bytes)).toBe("png");
    const out = decodeImage(bytes)!;
    expect([out.width, out.height, out.data.length]).toEqual([5, 3, 60]);
    expect([...out.data.slice(0, 4)]).toEqual([10, 200, 30, 128]);
  });

  it("JPEG: Größe stimmt, Farbe ungefähr (verlustbehaftet)", async () => {
    const bytes = new Uint8Array(jpeg.encode({ width: 16, height: 8, data: rgba(16, 8, [200, 40, 40, 255]) }, 90).data);
    expect(sniffImage(bytes)).toBe("jpeg");
    const out = (await imageDecoder.decode(bytes, "application/octet-stream"))!;
    expect([out.width, out.height]).toEqual([16, 8]);
    expect(Math.abs(out.data[0]! - 200)).toBeLessThan(12);
    expect(out.data[3]).toBe(255);
  });

  it("PNG: zweiter Kopf oder mehr Bilddaten als angesagt gilt als nicht lesbar", () => {
    const chunk = (type: string, data: Buffer) => { const b = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(data.length); c.writeUInt32BE(crc32(b)); return Buffer.concat([n, b, c]); };
    const head = (w: number, h: number, interlace: number) => { const d = Buffer.alloc(13); d.writeUInt32BE(w); d.writeUInt32BE(h, 4); d.set([8, 6, 0, 0, interlace], 8); return chunk("IHDR", d); };
    const png = (...chunks: Buffer[]) => new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ...chunks, chunk("IEND", Buffer.alloc(0))]));
    const data = (n: number) => chunk("IDAT", deflateSync(Buffer.alloc(n)));
    expect(decodeImage(png(head(1, 1, 1), data(5)))).toMatchObject({ width: 1, height: 1 });
    expect(decodeImage(png(head(1, 1, 1), data(1 << 20)))).toBeUndefined();
    expect(decodeImage(png(head(1, 1, 0), head(2, 2, 0), data(18)))).toBeUndefined();
  });

  it("anderes, Beschädigtes und Übergroßes gilt als nicht lesbar", () => {
    expect(decodeImage(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeUndefined();
    expect(decodeImage(new Uint8Array(0))).toBeUndefined();
    expect(decodeImage(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3))).toBeUndefined();
    const png = new PNG({ width: 2, height: 2 });
    png.data = rgba(2, 2, [0, 0, 0, 255]);
    const huge = new Uint8Array(PNG.sync.write(png));
    new DataView(huge.buffer).setUint32(16, 60000); // Breite im Kopf: 60 000 × 2 … noch erlaubt
    new DataView(huge.buffer).setUint32(20, 60000); // 60 000 × 60 000: zu groß, wird nicht entpackt
    expect(decodeImage(huge)).toBeUndefined();
  });
});
