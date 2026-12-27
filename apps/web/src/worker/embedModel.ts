// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Das lokale Embedding-Modell selbst: Tokenizer und onnxruntime-web (MIT). Läuft im eigenen Worker (embed.worker.ts),
// ersatzweise im Store-Worker. Die .wasm-Datei liefert die App selbst aus (kein Netz).
import { E5Embedder, UnigramTokenizer, type OnnxRunner } from "@based/brain/localmodels";

/** onnxruntime-web, so weit es hier gebraucht wird (die Typen des Pakets sind für den Worker zu breit). */
export interface OrtLike {
  env: { wasm: { numThreads?: number; proxy?: boolean; wasmPaths?: string | { wasm?: string } } };
  InferenceSession: { create(model: Uint8Array): Promise<{ run(feeds: Record<string, unknown>): Promise<Record<string, { data: unknown; dims: readonly number[] }>> }> };
  Tensor: new (type: "int64", data: BigInt64Array, dims: number[]) => unknown;
}

const defaultRuntime = async (): Promise<OrtLike> => {
  const ort = (await import("onnxruntime-web")) as unknown as OrtLike;
  ort.env.wasm.numThreads = 1; // ohne SharedArrayBuffer (keine Cross-Origin-Isolation nötig)
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = { wasm: new URL("../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm", import.meta.url).href };
  return ort;
};

export interface EmbedModelFiles { id: string; tokenizer: Uint8Array; model: Uint8Array }

export async function openEmbedModel(files: EmbedModelFiles, runtime: () => Promise<OrtLike> = defaultRuntime): Promise<E5Embedder> {
  const ort = await runtime();
  const session = await ort.InferenceSession.create(files.model);
  const runner: OnnxRunner = {
    async run(f) {
      const t = (d: BigInt64Array) => new ort.Tensor("int64", d, [...f.dims]);
      const r = await session.run({ input_ids: t(f.input_ids), attention_mask: t(f.attention_mask), token_type_ids: t(f.token_type_ids) });
      const out = r.last_hidden_state;
      if (!out) throw new Error("embedding model has no last_hidden_state");
      return { data: out.data as Float32Array, dims: out.dims };
    },
  };
  return new E5Embedder(new UnigramTokenizer(new TextDecoder().decode(files.tokenizer)), runner, { id: files.id });
}
