// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Bildmodelle auf dem Server an die ONNX-Laufzeit hängen (ADR 0018, Nachtrag „Bilder im Abruf“): aus den Dateien eines
// Modells werden ein `ImageEmbedder` (SigLIP: Bildinhalt) bzw. ein `ImageTextReader` (PP-OCRv5: Schrift im Bild).
// Die Namen der Ein- und Ausgänge werden aus der Sitzung gelesen, nicht fest verdrahtet – verschiedene Exporte
// desselben Modells benennen sie verschieden. Jede Sitzung rechnet immer nur einen Aufruf zur selben Zeit.
import { availableParallelism } from "node:os";
import { localModels, type ImageEmbedder, type ImageTextReader, type VectorCalibration } from "@based/brain";
import type { OrtRuntime } from "./brain-index.js";
import { imageDecoder } from "./image-decode.js";

interface OrtTensor {
  data: unknown;
  dims: readonly number[];
}

interface OrtSession {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensor>>;
}

/** Was hier von onnxruntime gebraucht wird (über `OrtLike` hinaus: Namen der Ein-/Ausgänge, float32). */
interface OrtImage {
  InferenceSession: { create(model: Uint8Array, options?: Record<string, unknown>): Promise<OrtSession> };
  Tensor: new (type: "int64" | "float32", data: BigInt64Array | Float32Array, dims: number[]) => unknown;
}

export interface ImageModelOptions {
  threads?: number | undefined;
}

async function open(rt: OrtRuntime, model: Uint8Array, o: ImageModelOptions): Promise<{ ort: OrtImage; session: OrtSession; run: <T>(f: () => Promise<T>) => Promise<T> }> {
  const threads = Math.max(1, o.threads ?? Math.min(4, Math.ceil(availableParallelism() / 2)));
  if (rt.kind === "wasm" && rt.ort.env?.wasm) {
    rt.ort.env.wasm.numThreads = threads;
    rt.ort.env.wasm.proxy = false;
  }
  const ort = rt.ort as unknown as OrtImage;
  const session = await ort.InferenceSession.create(model, rt.kind === "native" ? { intraOpNumThreads: threads } : {});
  let queue: Promise<unknown> = Promise.resolve();
  const run = <T>(f: () => Promise<T>): Promise<T> => {
    const next = queue.then(f);
    queue = next.catch(() => undefined);
    return next;
  };
  return { ort, session, run };
}

const floats = (t: OrtTensor | undefined, what: string): Float32Array => {
  if (!t || !(t.data instanceof Float32Array)) throw new Error(`${what} returned no float32 output`);
  return t.data;
};

/** Der gepoolte Vektor eines Turms: der Ausgang mit der Form Zeilen × Breite (nicht der je Token bzw. je Bildfeld). */
function pooled(out: Record<string, OrtTensor>, names: readonly string[], dim: number, what: string): Float32Array {
  const name = names.find((n) => out[n]?.dims.length === 2 && out[n]!.dims[1] === dim) ?? names.find((n) => /pooler|embeds/.test(n) && out[n]?.dims.at(-1) === dim);
  return floats(name ? out[name] : undefined, what).slice(0, dim);
}

export interface SiglipFiles {
  tokenizer: Uint8Array;
  text: Uint8Array;
  vision: Uint8Array;
}

/** SigLIP aus drei Dateien. `calibration` muss für genau diese Modelldateien gemessen sein. */
export async function createSiglipEmbedder(rt: OrtRuntime, files: SiglipFiles, opts: ImageModelOptions & { id: string; calibration: VectorCalibration }): Promise<ImageEmbedder> {
  const text = await open(rt, files.text, opts);
  const vision = await open(rt, files.vision, opts);
  const dim = localModels.SIGLIP_DIM;
  const runner: localModels.SiglipRunner = {
    text: (ids, dims) => text.run(async () => {
      const feeds: Record<string, unknown> = {};
      for (const n of text.session.inputNames) {
        // Manche Exporte verlangen zusätzlich eine Maske; SigLIP rechnet immer über alle 64 Plätze.
        feeds[n] = /mask/.test(n) ? new text.ort.Tensor("int64", new BigInt64Array(ids.length).fill(1n), [...dims]) : new text.ort.Tensor("int64", ids, [...dims]);
      }
      return pooled(await text.session.run(feeds), text.session.outputNames, dim, "image model (text)");
    }),
    image: (pixels, dims) => vision.run(async () => {
      const name = vision.session.inputNames[0];
      if (!name) throw new Error("image model has no input");
      return pooled(await vision.session.run({ [name]: new vision.ort.Tensor("float32", pixels, [...dims]) }), vision.session.outputNames, dim, "image model (vision)");
    }),
  };
  const tokenizer = new localModels.UnigramTokenizer(new TextDecoder().decode(files.tokenizer));
  return new localModels.SiglipEmbedder(tokenizer, runner, imageDecoder, { id: opts.id, calibration: opts.calibration });
}

export interface OcrFiles {
  detect: Uint8Array;
  recognize: Uint8Array;
  /** `inference.yml` des Lesemodells (enthält die Zeichenliste). */
  recognizeConfig: Uint8Array;
}

/** PP-OCRv5 (Zeilen finden + lesen) aus den Dateien beider Modelle. */
export async function createOcrReader(rt: OrtRuntime, files: OcrFiles, opts: ImageModelOptions & { id: string }): Promise<ImageTextReader> {
  const det = await open(rt, files.detect, opts);
  const rec = await open(rt, files.recognize, opts);
  const characters = localModels.parseCharacterDict(new TextDecoder().decode(files.recognizeConfig));
  const one = (m: Awaited<ReturnType<typeof open>>, what: string) => (pixels: Float32Array, dims: readonly [number, number, number, number]) => m.run(async () => {
    const input = m.session.inputNames[0], output = m.session.outputNames[0];
    if (!input || !output) throw new Error(`${what} has no input or output`);
    const out = (await m.session.run({ [input]: new m.ort.Tensor("float32", pixels, [...dims]) }))[output];
    return { data: floats(out, what), dims: out!.dims };
  });
  return new localModels.PaddleOcrReader({ detect: one(det, "text detection"), recognize: one(rec, "text recognition") }, imageDecoder, { id: opts.id, characters });
}
