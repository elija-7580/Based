// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Bildinhalt im Abruf (ADR 0018, Nachtrag „Bilder im Abruf“): SigLIP (base, patch 16, 256 px, mehrsprachig) hinter
// `ImageEmbedder`. Bild und Text landen im selben Raum, eine Anfrage wie „Whiteboard mit Architektur“ findet so ein
// Foto ohne Beschriftung. Rein: Tokenizer (`UnigramTokenizer` aus tokenizer.json), Laufzeit (`SiglipRunner`) und das
// Entpacken der Bilddatei (`ImageDecoder`) werden hineingereicht. Hier passiert nur, was das Modell verlangt:
//   Text: klein schreiben, Satzzeichen weg, Leerraum zusammenziehen, Abschluss </s>, auf genau 64 Tokens kürzen bzw.
//         mit dem Füll-Token auffüllen (das Modell wurde nur so trainiert, eine Maske gibt es nicht).
//   Bild: auf 256 × 256 verkleinern (bikubisch, ohne Seitenverhältnis zu wahren, wie die Vorverarbeitung des Modells),
//         Werte nach (x / 255 − 0,5) / 0,5.
// Beide Vektoren bekommen Länge 1 (Kosinus = Skalarprodukt).
import type { ImageEmbedder } from "../recall/images.js";
import type { VectorCalibration } from "../recall/recall.js";
import { normalizePlanes, resizeRGB, validRaster, type ImageDecoder } from "./raster.js";
import type { UnigramTokenizer } from "./unigram.js";

/** Modell-Laufzeit: beide Türme geben den gepoolten Vektor zurück (Zeilen × Breite). */
export interface SiglipRunner {
  /** `inputIDs`: Zeilen × `SIGLIP_TOKENS`, int64. */
  text(inputIDs: BigInt64Array, dims: readonly [number, number], signal?: AbortSignal): Promise<Float32Array>;
  /** `pixels`: 1 × 3 × Seite × Seite, float32. */
  image(pixels: Float32Array, dims: readonly [number, number, number, number], signal?: AbortSignal): Promise<Float32Array>;
}

export const SIGLIP_TOKENS = 64;
export const SIGLIP_SIDE = 256;
export const SIGLIP_DIM = 768;

export interface SiglipOptions {
  /** Ab welchem Kosinus ein Bild zur Anfrage passt. Pflicht: je Modelldatei gemessen, nicht geraten. */
  calibration: VectorCalibration;
  id?: string;
  dim?: number;
  side?: number;
  tokens?: number;
  /** Füll-Token (bei diesem Modell dasselbe wie der Abschluss </s>). */
  padID?: number;
}

/** Satzzeichen, die die Text-Vorverarbeitung von SigLIP entfernt (ASCII, wie `string.punctuation` in Python). */
const PUNCTUATION = /[!-/:-@[-`{-~]/g;

/** Anfrage so schreiben, wie das Modell Bildunterschriften gesehen hat. */
export function siglipText(text: string): string {
  return text.replace(PUNCTUATION, "").replace(/\s+/g, " ").trim().toLowerCase();
}

function unit(v: Float32Array): Float32Array {
  let norm = 0;
  for (let i = 0; i < v.length; i++) norm += v[i]! * v[i]!;
  norm = Math.sqrt(norm);
  if (!(norm > 0) || !Number.isFinite(norm)) throw new Error("Image model returned an empty vector");
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i]! / norm;
  return out;
}

export class SiglipEmbedder implements ImageEmbedder {
  readonly id: string;
  readonly dim: number;
  readonly calibration: VectorCalibration;
  private readonly side: number;
  private readonly tokens: number;
  private readonly padID: number;

  constructor(private readonly tokenizer: UnigramTokenizer, private readonly runner: SiglipRunner, private readonly decoder: ImageDecoder, opts: SiglipOptions) {
    this.id = opts.id ?? "siglip-base-patch16-256-multilingual";
    this.dim = opts.dim ?? SIGLIP_DIM;
    this.calibration = opts.calibration;
    this.side = opts.side ?? SIGLIP_SIDE;
    this.tokens = opts.tokens ?? SIGLIP_TOKENS;
    this.padID = opts.padID ?? 1;
  }

  /** Token-IDs einer Anfrage: genau `tokens` lang, Abschluss bleibt auch beim Kürzen erhalten. */
  encodeText(text: string): BigInt64Array {
    const { ids } = this.tokenizer.encode(siglipText(text), { maxLength: this.tokens });
    const out = new BigInt64Array(this.tokens).fill(BigInt(this.padID));
    ids.forEach((id, i) => { out[i] = BigInt(id); });
    return out;
  }

  async embedQuery(text: string, signal?: AbortSignal): Promise<Float32Array> {
    signal?.throwIfAborted();
    const v = await this.runner.text(this.encodeText(text), [1, this.tokens], signal);
    if (v.length !== this.dim) throw new Error(`Image model returned ${v.length} dimensions for text, expected ${this.dim}`);
    return unit(v);
  }

  async embedImage(image: Uint8Array, mime: string, signal?: AbortSignal): Promise<Float32Array | undefined> {
    signal?.throwIfAborted();
    const raster = await this.decoder.decode(image, mime, signal);
    if (!validRaster(raster)) return undefined;
    const pixels = normalizePlanes(resizeRGB(raster, this.side, this.side, "bicubic"), [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
    signal?.throwIfAborted();
    const v = await this.runner.image(pixels, [1, 3, this.side, this.side], signal);
    if (v.length !== this.dim) throw new Error(`Image model returned ${v.length} dimensions for an image, expected ${this.dim}`);
    return unit(v);
  }
}
