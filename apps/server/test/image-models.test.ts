// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Bildmodelle an der ONNX-Laufzeit (ADR 0018, Nachtrag „Bilder im Abruf“): mit einer nachgestellten Laufzeit wird
// geprüft, dass Ein-/Ausgänge nach Namen und Form gefunden werden und echte PNG-Dateien bis zum Modell kommen.
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import type { OrtRuntime } from "../src/brain-index.js";
import { createOcrReader, createSiglipEmbedder } from "../src/image-models.js";

class Tensor {
  constructor(readonly type: string, readonly data: BigInt64Array | Float32Array, readonly dims: number[]) {}
}

type Run = (feeds: Record<string, Tensor>) => Record<string, { data: Float32Array; dims: number[] }>;

/** Laufzeit-Doppel: das erste Byte der „Modelldatei“ wählt das Verhalten. */
function runtime(models: Record<number, { inputs: string[]; outputs: string[]; run: Run }>, seen: Record<string, Tensor>[]): OrtRuntime {
  return {
    kind: "native",
    ort: {
      Tensor,
      InferenceSession: {
        create: async (model: Uint8Array) => {
          const m = models[model[0]!]!;
          return { inputNames: m.inputs, outputNames: m.outputs, run: async (feeds: Record<string, Tensor>) => { seen.push(feeds); return m.run(feeds); } };
        },
      },
    } as never,
  };
}

function png(w: number, h: number): Uint8Array {
  const p = new PNG({ width: w, height: h });
  p.data.fill(255);
  return new Uint8Array(PNG.sync.write(p));
}

const vec = (n: number, at: number) => { const v = new Float32Array(n); v[at] = 2; return v; };

describe("Bildmodelle an der Laufzeit", () => {
  it("SigLIP: gepoolter Ausgang nach Form gewählt, Maske gefüllt, Vektoren der Länge 1", async () => {
    const seen: Record<string, Tensor>[] = [];
    const rt = runtime({
      1: { inputs: ["input_ids", "attention_mask"], outputs: ["last_hidden_state", "pooler_output"], run: () => ({ last_hidden_state: { data: new Float32Array(64 * 768), dims: [1, 64, 768] }, pooler_output: { data: vec(768, 3), dims: [1, 768] } }) },
      2: { inputs: ["pixel_values"], outputs: ["last_hidden_state", "pooler_output"], run: () => ({ last_hidden_state: { data: new Float32Array(256 * 768), dims: [1, 256, 768] }, pooler_output: { data: vec(768, 5), dims: [1, 768] } }) },
    }, seen);
    const tokenizer = new TextEncoder().encode(JSON.stringify({
      added_tokens: [{ id: 1, content: "</s>", special: true }],
      pre_tokenizer: { type: "Metaspace", replacement: "▁", prepend_scheme: "always" },
      post_processor: { type: "TemplateProcessing", single: [{ Sequence: { id: "A", type_id: 0 } }, { SpecialToken: { id: "</s>", type_id: 0 } }] },
      model: { type: "Unigram", unk_id: 2, vocab: [["<pad>", 0], ["</s>", 0], ["<unk>", 0], ["▁tür", -1]] },
    }));
    const e = await createSiglipEmbedder(rt, { tokenizer, text: Uint8Array.of(1), vision: Uint8Array.of(2) }, { id: "siglip@test", calibration: { floor: 0.05, span: 0.1 } });
    expect([e.id, e.dim]).toEqual(["siglip@test", 768]);
    const q = await e.embedQuery("Tür");
    expect(q[3]).toBe(1);
    expect(seen[0]!.input_ids!.dims).toEqual([1, 64]);
    expect([...(seen[0]!.input_ids!.data as BigInt64Array).slice(0, 3)]).toEqual([3n, 1n, 1n]);
    expect((seen[0]!.attention_mask!.data as BigInt64Array).every((x) => x === 1n)).toBe(true);
    const v = await e.embedImage(png(40, 20), "image/png");
    expect(v![5]).toBe(1);
    expect(seen[1]!.pixel_values!.dims).toEqual([1, 3, 256, 256]);
    expect(seen[1]!.pixel_values!.data[0]).toBeCloseTo(1, 5);
    expect(await e.embedImage(new TextEncoder().encode("kein Bild"), "image/png")).toBeUndefined();
  });

  it("Texterkennung: Zeichenliste aus der yml, Zeile gefunden und gelesen", async () => {
    const seen: Record<string, Tensor>[] = [];
    const rt = runtime({
      3: { inputs: ["x"], outputs: ["fetch_name_0"], run: (f) => {
        const [, , h, w] = f.x!.dims as [number, number, number, number];
        const data = new Float32Array(h * w);
        for (let y = 100; y < 140; y++) for (let x = 100; x < 500; x++) data[y * w + x] = 0.9;
        return { fetch_name_0: { data, dims: [1, 1, h, w] } };
      } },
      // Klassen: 0 leer, 1 „o“, 2 „k“, 3 Leerzeichen
      4: { inputs: ["x"], outputs: ["fetch_name_0"], run: () => ({ fetch_name_0: { data: Float32Array.from([0, 0.9, 0, 0, 0, 0, 0.9, 0, 0.9, 0, 0, 0]), dims: [1, 3, 4] } }) },
    }, seen);
    const yml = new TextEncoder().encode("PostProcess:\n  name: CTCLabelDecode\n  character_dict:\n  - o\n  - k\n");
    const reader = await createOcrReader(rt, { detect: Uint8Array.of(3), recognize: Uint8Array.of(4), recognizeConfig: yml }, { id: "ocr@test" });
    expect(reader.id).toBe("ocr@test");
    expect(await reader.read(png(400, 200), "image/png")).toBe("ok");
    expect(seen[0]!.x!.dims).toEqual([1, 3, 480, 960]);
    expect(seen[1]!.x!.dims[2]).toBe(48);
  });
});
