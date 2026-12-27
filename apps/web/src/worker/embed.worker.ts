/// <reference lib="webworker" />
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Eigener Worker für das lokale Embedding-Modell: Es rechnet je Abschnitt am Stück, und im Store-Worker warteten so lange
// alle Anfragen der Oberfläche. Gestartet und beendet von embedder.ts.
import { openEmbedModel } from "./embedModel.js";
import type { EmbedReply, EmbedRequest } from "./embedder.js";

declare const self: DedicatedWorkerGlobalScope;

const post = (m: EmbedReply, transfer: Transferable[] = []) => self.postMessage(m, transfer);
let model: ReturnType<typeof openEmbedModel> | undefined;

self.addEventListener("message", (e: MessageEvent<EmbedRequest>) => {
  const m = e.data;
  const run = async () => {
    if (m.type === "open") {
      await (model = openEmbedModel(m.files));
      return post({ id: m.id, ok: true });
    }
    if (!model) throw new Error("embedding model is not open");
    const [vector] = await (await model).embed([m.text], undefined, m.kind);
    post({ id: m.id, ok: true, vector: vector! }, [vector!.buffer]);
  };
  run().catch((err: unknown) => post({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) }));
});
