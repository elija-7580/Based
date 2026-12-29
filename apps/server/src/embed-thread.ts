// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Das Embedding-Modell rechnet in einem eigenen Thread. ONNX gibt den Prozess während eines Aufrufs nicht frei, ein
// Abschnitt dauert rund 200 ms, und `await` zwischen zwei Aufrufen lässt keine Anfrage dazwischen: Beim Aufbau des
// Index stand der Server so sekundenlang für alle still. Tokenizer und Index bleiben im Server.
// Der Thread läuft als Text wie in pdf.ts: So gibt es ihn auch im Bündel und in der Beilage der Mac-App.
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import type { localModels } from "@based/brain";

export type RuntimeKind = "native" | "wasm";

export interface EmbedThread {
  runner: localModels.OnnxRunner;
  kind: RuntimeKind;
  close(): void;
}

/** Der Reihe nach: onnxruntime-node (schneller, wenn installiert), sonst onnxruntime-web (WebAssembly). */
const RUNTIMES = [["onnxruntime-node", "native"], ["onnxruntime-web", "wasm"]] as const;

// Eine Sitzung rechnet immer nur einen Aufruf. Das Modell kommt als Nachricht, nicht als `workerData`: dort bliebe es
// neben der Kopie der Laufzeit für immer im Speicher.
const THREAD = `const { parentPort, workerData } = require("node:worker_threads");
let ort, kind, session, queue = Promise.resolve();
for (const r of workerData.runtimes) { try { ort = require(r.file); kind = r.kind; break; } catch {} }
parentPort.on("message", (m) => {
  queue = queue.then(async () => {
    try {
      if (m.model) {
        if (!ort) throw new Error("the ONNX runtime could not be loaded");
        if (kind === "wasm" && ort.env && ort.env.wasm) { ort.env.wasm.numThreads = workerData.threads; ort.env.wasm.proxy = false; }
        session = await ort.InferenceSession.create(m.model, kind === "native" ? { intraOpNumThreads: workerData.threads } : {});
        m.model = undefined;
        parentPort.postMessage({ id: 0, kind });
        return;
      }
      const t = (d) => new ort.Tensor("int64", d, m.dims);
      const out = (await session.run({ input_ids: t(m.input_ids), attention_mask: t(m.attention_mask), token_type_ids: t(m.token_type_ids) })).last_hidden_state;
      if (!out) throw new Error("embedding model has no last_hidden_state");
      parentPort.postMessage({ id: m.id, data: out.data, dims: [...out.dims] });
    } catch (e) { parentPort.postMessage({ id: m.id || 0, error: String(e && e.message || e) }); }
  });
});`;

interface Reply { id: number; kind?: RuntimeKind; data?: Float32Array; dims?: number[]; error?: string }

/**
 * Modell in einem Thread öffnen; `model` geht an ihn über. `undefined`: neben dem Server liegt keine Laufzeit.
 * `ended`: der Thread ist von selbst weg (z. B. kein Speicher mehr); offene Aufrufe sind dann schon abgelehnt.
 * `signal`: beendet den Thread sofort, auch mitten im Öffnen.
 */
export async function openEmbedThread(model: Uint8Array, o: { threads: number; ended?: (error: Error) => void; signal?: AbortSignal }): Promise<EmbedThread | undefined> {
  const req = createRequire(import.meta.url);
  const runtimes = RUNTIMES.flatMap(([name, kind]) => { try { return [{ file: req.resolve(name), kind }]; } catch { return []; } });
  if (!runtimes.length) return undefined;
  const worker = new Worker(THREAD, { eval: true, execArgv: [], workerData: { runtimes, threads: o.threads } });
  const waiting = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>();
  let last = 0, gone: Error | undefined;
  const end = (e: Error, own = false) => {
    if (gone) return;
    gone = e;
    for (const w of waiting.values()) w.reject(e);
    waiting.clear();
    if (!own) o.ended?.(e);
  };
  const ask = (id: number, message: object, transfer: ArrayBuffer[] = []) => new Promise<Reply>((resolve, reject) => {
    if (gone) return reject(gone);
    waiting.set(id, { resolve, reject });
    worker.postMessage(message, transfer);
  });
  worker.on("message", (r: Reply) => {
    const w = waiting.get(r.id);
    waiting.delete(r.id);
    if (r.error !== undefined) w?.reject(new Error(r.error)); else w?.resolve(r);
  });
  worker.on("error", (e) => end(e instanceof Error ? e : new Error(String(e))));
  worker.on("exit", () => end(new Error("The embedding model stopped unexpectedly.")));
  // Erst nach den Zuhörern: `on("message")` hält den Prozess sonst wieder am Leben.
  worker.unref();
  const close = () => { end(new Error("The embedding model is closed."), true); void worker.terminate(); };
  o.signal?.addEventListener("abort", close, { once: true });
  if (o.signal?.aborted) close();
  try {
    const { kind } = await ask(0, { model }, [model.buffer as ArrayBuffer]);
    return {
      kind: kind!, close,
      runner: { run: async (f) => { const id = ++last, r = await ask(id, { id, ...f }); return { data: r.data!, dims: r.dims! }; } },
    };
  } catch (e) { close(); throw e; }
}
