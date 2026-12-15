// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// ADR 0018, Nachtrag „Bilder im Abruf“: Schrift im Bild (PP-OCRv5) hinter `ImageTextReader`. Mit Doppeln für Laufzeit
// und Entpacker; die echten Modelle laufen nicht in der CI.
import { describe, expect, it } from "vitest";
import { localModels } from "../src/index.js";

const { PaddleOcrReader, cropRaster, ctcDecode, parseCharacterDict, rotateLeft, textBoxes } = localModels;

/** Karte mit gefüllten Rechtecken [x, y, Breite, Höhe, Wert]. */
function mapOf(w: number, h: number, rects: [number, number, number, number, number][]): Float32Array {
  const m = new Float32Array(w * h);
  for (const [x, y, rw, rh, v] of rects) for (let j = y; j < y + rh; j++) for (let i = x; i < x + rw; i++) m[j * w + i] = v;
  return m;
}

/** Ausgabe des Lesemodells für eine Folge von Klassen (je Schritt eine, Wert 0,9). */
function steps(classes: number, seq: number[]): Float32Array {
  const d = new Float32Array(seq.length * classes).fill(0.01);
  seq.forEach((c, t) => { d[t * classes + c] = 0.9; });
  return d;
}

describe("Schrift im Bild: Zeilen finden", () => {
  it("Rechtecke in Lesereihenfolge, aufgeweitet; Schwaches und Winziges fällt weg", () => {
    const map = mapOf(200, 100, [
      [120, 12, 60, 10, 0.9], // oben rechts
      [10, 10, 80, 12, 0.9], // oben links (gleiche Zeile)
      [10, 60, 100, 10, 0.8], // unten
      [150, 60, 30, 10, 0.4], // zu unsicher
      [190, 90, 2, 2, 0.9], // zu klein
    ]);
    const boxes = textBoxes(map, 200, 100);
    expect(boxes.map((b) => Math.round(b.x + b.width / 2))).toEqual([50, 150, 60]);
    const first = boxes[0]!;
    expect(first.x).toBeLessThan(10);
    expect(first.y).toBeLessThan(10);
    expect(first.width).toBeGreaterThan(80);
    expect(first.height).toBeGreaterThan(12);
    expect(first.score).toBeCloseTo(0.9, 5);
    expect(textBoxes(new Float32Array(200 * 100), 200, 100)).toEqual([]);
    expect(() => textBoxes(new Float32Array(5), 200, 100)).toThrow(/shape/);
  });

  it("Aufweiten bleibt im Bild; die Obergrenze für Zeilen gilt", () => {
    const [b] = textBoxes(mapOf(50, 20, [[0, 0, 50, 20, 1]]), 50, 20);
    expect(b).toMatchObject({ x: 0, y: 0, width: 50, height: 20 });
    const many = mapOf(100, 100, Array.from({ length: 10 }, (_, i) => [5, i * 10, 60, 5, 0.9] as [number, number, number, number, number]));
    expect(textBoxes(many, 100, 100, { maxBoxes: 4 })).toHaveLength(4);
  });
});

describe("Schrift im Bild: Zeile lesen", () => {
  const chars = ["a", "ä", "ß", "€"];

  it("CTC: Wiederholungen zusammenfassen, „leer“ trennt gleiche Zeichen, Leerzeichen nach der Liste", () => {
    // Klassen: 0 leer, 1 a, 2 ä, 3 ß, 4 €, 5 Leerzeichen
    const out = ctcDecode(steps(6, [0, 1, 1, 0, 1, 2, 2, 5, 5, 3, 0, 4, 0]), 13, 6, chars);
    expect(out.text).toBe("aaä ß€");
    expect(out.confidence).toBeCloseTo(0.9, 5);
    expect(ctcDecode(steps(6, [0, 0]), 2, 6, chars)).toEqual({ text: "", confidence: 0 });
    expect(() => ctcDecode(new Float32Array(7), 2, 6, chars)).toThrow(/shape/);
  });

  it("Ausschnitt und Drehen", () => {
    const src = { width: 3, height: 2, data: Uint8Array.from([1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255, 4, 0, 0, 255, 5, 0, 0, 255, 6, 0, 0, 255]) };
    const red = (r: { data: Uint8Array | Uint8ClampedArray }) => [...r.data].filter((_, i) => i % 4 === 0);
    expect(red(cropRaster(src, 1, 0, 5, 1)!)).toEqual([2, 3]);
    expect(cropRaster(src, 3, 0, 2, 2)).toBeUndefined();
    const turned = rotateLeft(src);
    expect([turned.width, turned.height]).toEqual([2, 3]);
    expect(red(turned)).toEqual([3, 6, 2, 5, 1, 4]);
  });
});

describe("Zeichenliste aus inference.yml", () => {
  it("liest die Liste in Reihenfolge, mit Anführungszeichen, Dubletten und Zeichen außerhalb der BMP", () => {
    const yml = ["Global:", "  model_name: x", "PostProcess:", "  name: CTCLabelDecode", "  character_dict:", "  - a", "  - ä", "  - ''''", "  - '-'", '  - "\\\\"', '  - "\\u20AC"', "  - '#'", "  - 𝑢", "  - a", ""].join("\n");
    expect(parseCharacterDict(yml)).toEqual(["a", "ä", "'", "-", "\\", "€", "#", "𝑢", "a"]);
    expect(() => parseCharacterDict("PostProcess:\n  name: x\n")).toThrow(/not found/);
    expect(() => parseCharacterDict("  character_dict:\nOther: 1\n")).toThrow(/empty/);
  });
});

describe("PaddleOcrReader", () => {
  // Bild 400 × 200, weiß; das Suchmodell „sieht“ zwei Zeilen, das Lesemodell antwortet der Reihe nach.
  const raster = { width: 400, height: 200, data: new Uint8Array(400 * 200 * 4).fill(255) };
  const decoder = { decode: async (bytes: Uint8Array) => (bytes[0] === 1 ? raster : undefined) };
  const chars = ["h", "i", "o"];
  const calls: { detect: (readonly number[])[]; recognize: (readonly number[])[] } = { detect: [], recognize: [] };
  const answers = [[1, 2, 0], [3, 0, 3], [1, 0, 0]];
  const confidence = [0.9, 0.9, 0.2];
  let turn = 0;
  const runner = {
    async detect(pixels: Float32Array, dims: readonly [number, number, number, number]) {
      calls.detect.push(dims);
      const [, , h, w] = dims;
      expect(pixels).toHaveLength(3 * h * w);
      // Weiß nach Mittelwert/Streuung des Suchmodells, erste Ebene ist Blau.
      expect(pixels[0]).toBeCloseTo((1 - 0.485) / 0.229, 4);
      expect(pixels[2 * h * w]).toBeCloseTo((1 - 0.406) / 0.225, 4);
      return { data: mapOf(w, h, [[100, 300, 400, 40, 0.9], [100, 100, 400, 40, 0.9], [700, 300, 100, 40, 0.9]]), dims: [1, 1, h, w] };
    },
    async recognize(pixels: Float32Array, dims: readonly [number, number, number, number]) {
      calls.recognize.push(dims);
      expect(pixels).toHaveLength(3 * 48 * dims[3]);
      const i = turn++ % answers.length;
      const d = steps(4, answers[i]!);
      for (let k = 0; k < d.length; k++) if (d[k] === Math.fround(0.9)) d[k] = confidence[i]!;
      return { data: d, dims: [1, 3, 4] };
    },
  };
  const reader = new PaddleOcrReader(runner, decoder, { characters: chars });

  it("liest Zeilen von oben nach unten und lässt Unsicheres weg", async () => {
    const text = await reader.read(Uint8Array.of(1), "image/png");
    expect(text).toBe("hi\noo");
    // 400 × 200 wird auf 960 × 480 gebracht (Vielfache von 32).
    expect(calls.detect).toEqual([[1, 3, 480, 960]]);
    expect(calls.recognize).toHaveLength(3);
    for (const d of calls.recognize) { expect(d[2]).toBe(48); expect(d[3]).toBeGreaterThanOrEqual(320); }
    expect(reader.id).toBe("pp-ocrv5-mobile-latin");
  });

  it("kein lesbares Bild oder keine Schrift ergibt leeren Text; Abbruch ist ein Fehler", async () => {
    expect(await reader.read(Uint8Array.of(0), "image/png")).toBe("");
    const blank = new PaddleOcrReader({ ...runner, detect: async (_p: Float32Array, dims: readonly [number, number, number, number]) => ({ data: new Float32Array(dims[2] * dims[3]), dims: [1, 1, dims[2], dims[3]] }) }, decoder, { characters: chars });
    expect(await blank.read(Uint8Array.of(1), "image/png")).toBe("");
    const stop = new AbortController();
    stop.abort();
    await expect(reader.read(Uint8Array.of(1), "image/png", stop.signal)).rejects.toThrow();
  });
});
