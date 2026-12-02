// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// ADR 0018, Nachtrag „Bilder im Abruf“: Rasterbilder und SigLIP hinter `ImageEmbedder`. Immer mit Doppeln (kleines
// Vokabular, Laufzeit und Entpacker nachgestellt); die echten Modelldateien (rund 360 MB) laufen nicht in der CI.
import { describe, expect, it } from "vitest";
import { localModels } from "../src/index.js";

const { SiglipEmbedder, UnigramTokenizer, normalizePlanes, resizeRGB, siglipText, validRaster } = localModels;

const solid = (w: number, h: number, px: (x: number, y: number) => [number, number, number, number]) => {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(px(x, y), (y * w + x) * 4);
  return { width: w, height: h, data };
};

describe("Rasterbilder für Bildmodelle", () => {
  it("eine Farbe bleibt beim Verkleinern und Vergrößern dieselbe Farbe", () => {
    const src = solid(37, 11, () => [200, 100, 50, 255]);
    for (const [w, h] of [[8, 8], [64, 20]] as const) {
      const out = resizeRGB(src, w, h);
      expect(out).toHaveLength(w * h * 3);
      for (let p = 0; p < w * h; p++) {
        expect(out[p]).toBeCloseTo(200, 3);
        expect(out[w * h + p]).toBeCloseTo(100, 3);
        expect(out[2 * w * h + p]).toBeCloseTo(50, 3);
      }
    }
  });

  it("Verkleinern mittelt über alle Pixel (kein Auslassen), gleiche Größe ändert nichts", () => {
    // Schachbrett 1 px: auf ein Viertel verkleinert muss überall Grau herauskommen.
    const board = solid(64, 64, (x, y) => ((x + y) % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
    const small = resizeRGB(board, 16, 16);
    for (let p = 0; p < 16 * 16; p++) expect(Math.abs(small[p]! - 127.5)).toBeLessThan(3);
    const same = resizeRGB(board, 64, 64);
    expect(same[0]).toBeCloseTo(0, 3);
    expect(same[1]).toBeCloseTo(255, 3);
  });

  it("Durchsichtiges liegt auf Weiß; Umrechnen nach Mittelwert und Streuung", () => {
    const out = resizeRGB(solid(4, 4, () => [0, 0, 0, 0]), 2, 2);
    expect([...out]).toEqual(new Array(12).fill(255));
    const n = normalizePlanes(Float32Array.from([0, 255, 127.5, 0, 255, 127.5]), [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
    expect([...n]).toEqual([-1, 1, 0, -1, 1, 0]);
  });

  it("unpassende Angaben gelten nicht als Bild", () => {
    expect(validRaster(undefined)).toBe(false);
    expect(validRaster({ width: 2, height: 2, data: new Uint8Array(15) })).toBe(false);
    expect(validRaster({ width: 0, height: 2, data: new Uint8Array(0) })).toBe(false);
    expect(validRaster({ width: 20000, height: 1, data: new Uint8Array(80000) })).toBe(false);
    expect(validRaster({ width: 2, height: 2, data: new Uint8Array(16) })).toBe(true);
  });
});

describe("SiglipEmbedder", () => {
  // Wie das echte tokenizer.json: kein Anfangs-Token, Abschluss </s> = 1 (zugleich Füll-Token), nur rechts abschneiden.
  const tok = new UnigramTokenizer({
    added_tokens: [{ id: 0, content: "<pad>", special: true }, { id: 1, content: "</s>", special: true }, { id: 2, content: "<unk>", special: true }],
    normalizer: { type: "Sequence", normalizers: [{ type: "Strip", strip_left: false, strip_right: true }, { type: "Replace", pattern: { Regex: " {2,}" }, content: "▁" }] },
    pre_tokenizer: { type: "Metaspace", replacement: "▁", prepend_scheme: "always" },
    post_processor: { type: "TemplateProcessing", single: [{ Sequence: { id: "A", type_id: 0 } }, { SpecialToken: { id: "</s>", type_id: 0 } }] },
    model: { type: "Unigram", unk_id: 2, vocab: [["<pad>", 0], ["</s>", 0], ["<unk>", 0], ["▁", -2], ["▁rote", -1], ["▁tür", -1], ["a", -3], ["▁a", -2]] },
  } as never);
  const seen: { text: number[][]; image: { dims: readonly number[]; first: number; last: number }[] } = { text: [], image: [] };
  const runner = {
    async text(ids: BigInt64Array) {
      seen.text.push([...ids].map(Number));
      return Float32Array.from([3, 4, 0, 0]);
    },
    async image(pixels: Float32Array, dims: readonly number[]) {
      seen.image.push({ dims, first: pixels[0]!, last: pixels[pixels.length - 1]! });
      return Float32Array.from([0, 0, 0, 2]);
    },
  };
  const decoder = { decode: async (bytes: Uint8Array) => (bytes[0] === 1 ? solid(5, 3, () => [255, 127, 0, 255]) : undefined) };
  const calibration = { floor: 0.05, span: 0.1 };
  const e = new SiglipEmbedder(tok, runner, decoder, { calibration, dim: 4, side: 8, tokens: 6 });

  it("schreibt Anfragen wie das Modell sie kennt", () => {
    expect(siglipText("  Rote  Tür!\n(Eingang, Büro-2) ")).toBe("rote tür eingang büro2");
  });

  it("Text: Abschluss, Auffüllen auf feste Länge, Kürzen behält den Abschluss", async () => {
    expect([...e.encodeText("Rote Tür.")].map(Number)).toEqual([4, 5, 1, 1, 1, 1]);
    expect([...e.encodeText("a ".repeat(40))].map(Number)).toEqual([7, 7, 7, 7, 7, 1]);
    const v = await e.embedQuery("Rote Tür");
    expect(seen.text.at(-1)).toEqual([4, 5, 1, 1, 1, 1]);
    expect([...v].map((x) => +x.toFixed(4))).toEqual([0.6, 0.8, 0, 0]);
  });

  it("Bild: feste Größe, Werte −1 … 1, Vektor der Länge 1; Unlesbares wird ausgelassen", async () => {
    const v = await e.embedImage(Uint8Array.of(1), "image/png");
    expect([...v!]).toEqual([0, 0, 0, 1]);
    const call = seen.image.at(-1)!;
    expect(call.dims).toEqual([1, 3, 8, 8]);
    expect(call.first).toBeCloseTo(1, 4); // Rot 255
    expect(call.last).toBeCloseTo(-1, 4); // Blau 0
    const before = seen.image.length;
    expect(await e.embedImage(Uint8Array.of(0), "image/png")).toBeUndefined();
    expect(seen.image).toHaveLength(before);
  });

  it("falsche Breite und abgebrochene Aufrufe sind Fehler, kein stiller Unsinn", async () => {
    const wrong = new SiglipEmbedder(tok, runner, decoder, { calibration, dim: 8, side: 8, tokens: 6 });
    await expect(wrong.embedQuery("a")).rejects.toThrow(/dimensions/);
    await expect(wrong.embedImage(Uint8Array.of(1), "image/png")).rejects.toThrow(/dimensions/);
    const stop = new AbortController();
    stop.abort();
    await expect(e.embedQuery("a", stop.signal)).rejects.toThrow();
    expect(e.id).toBe("siglip-base-patch16-256-multilingual");
    expect(e.calibration).toBe(calibration);
  });
});
