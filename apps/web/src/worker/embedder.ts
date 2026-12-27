// BSD-231 Teil 3b: Lokales Embedding-Modell (multilingual-e5-small) für den Store-Worker. Nur wenn es per Opt-in geladen
// wurde (Dateien im OPFS, Größe und SHA-256 geprüft); sonst gibt es keins und die Suche bleibt bei TF-IDF. Gerechnet wird
// in einem eigenen Worker (embed.worker.ts), der beim ersten Gebrauch startet.
import type { EmbedKind, localModels, TextEmbedder } from "@based/brain";
import { openEmbedModel, type EmbedModelFiles, type OrtLike } from "./embedModel.js";
import { nextMessage } from "./nextMessage.js";
export type { OrtLike } from "./embedModel.js";

export type EmbedRequest = { id: number } & ({ type: "open"; files: EmbedModelFiles } | { type: "embed"; text: string; kind: EmbedKind });
export type EmbedReply = { id: number } & ({ ok: true; vector?: Float32Array } | { ok: false; error: string });

/** Was embedder.ts von einem Worker braucht (Tests: Doppel). */
export type EmbedWorker = Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror">;

export interface EmbedderLoaderOptions {
  manager: () => Promise<localModels.LocalModelManager>;
  catalog: () => readonly localModels.LocalModelSpec[];
  /** Gilt das Modell als installiert? (Host-Cache; ändert sich bei Laden/Entfernen.) */
  installed: (id: string) => Promise<boolean>;
  /** Laufzeit (Tests: Doppel); damit rechnet das Modell in diesem Thread. */
  runtime?: () => Promise<OrtLike>;
  /** Eigener Worker (Tests: Doppel); `undefined`: hier gibt es keinen. */
  startWorker?: () => EmbedWorker | undefined;
}

const defaultWorker = (): EmbedWorker | undefined =>
  typeof Worker === "undefined" ? undefined : new Worker(new URL("./embed.worker.ts", import.meta.url), { type: "module", name: "based-embed" });

/** Ein offenes Modell; `close` gibt seinen Speicher frei (rund 120 MB). */
interface OpenModel { embedder: TextEmbedder; close(): void }

/** Text für Text statt im Paket: dazwischen kommen andere Aufrufer dran, und ein Abbruch greift sofort. */
const oneByOne = (id: string, one: (text: string, kind: EmbedKind) => Promise<Float32Array>): TextEmbedder => ({
  id,
  async embed(texts, signal, kind = "passage") {
    const out: Float32Array[] = [];
    for (const text of texts) {
      signal?.throwIfAborted();
      out.push(await one(text, kind));
    }
    return out;
  },
});

/** Kein eigener Worker möglich: in diesem Thread, mit einer Pause nach jedem Text. */
async function openHere(files: EmbedModelFiles, runtime?: () => Promise<OrtLike>): Promise<OpenModel> {
  const model = await openEmbedModel(files, runtime);
  return {
    embedder: oneByOne(files.id, async (text, kind) => {
      const [vector] = await model.embed([text], undefined, kind);
      await nextMessage();
      return vector!;
    }),
    close: () => undefined,
  };
}

/** `failed`: der Worker ist ausgefallen (z. B. kein Speicher mehr), das Modell wird beim nächsten Mal neu geöffnet. */
async function openInWorker(worker: EmbedWorker, files: EmbedModelFiles, failed: () => void): Promise<OpenModel> {
  const waiting = new Map<number, { resolve: (v: Float32Array | undefined) => void; reject: (e: Error) => void }>();
  let next = 1, open = false, closed: Error | undefined;
  const close = (why = new Error("The embedding model was closed.")) => {
    closed ??= why;
    worker.terminate();
    for (const w of waiting.values()) w.reject(why);
    waiting.clear();
  };
  worker.onmessage = (e: MessageEvent<EmbedReply>) => {
    const m = e.data, w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.ok) w?.resolve(m.vector);
    else w?.reject(new Error(m.error));
  };
  worker.onerror = (e) => {
    close(new Error(e.message || "The embedding worker stopped."));
    if (open) failed();
  };
  const ask = (m: EmbedRequest extends infer R ? R extends { id: number } ? Omit<R, "id"> : never : never) => new Promise<Float32Array | undefined>((resolve, reject) => {
    if (closed) return reject(closed);
    const id = next++;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ ...m, id });
  });
  try {
    await ask({ type: "open", files });
  } catch (e) {
    close();
    throw e;
  }
  open = true;
  return { embedder: oneByOne(files.id, async (text, kind) => (await ask({ type: "embed", text, kind }))!), close: () => close() };
}

/** Liefert den Embedder, sobald das Modell installiert ist (sonst `undefined`); lädt einmal, danach aus dem Speicher. */
export function localEmbedderLoader(o: EmbedderLoaderOptions): () => Promise<TextEmbedder | undefined> {
  let loading: Promise<OpenModel | undefined> | undefined;
  let loadedFor: string | undefined;
  const drop = () => {
    void loading?.then((m) => m?.close(), () => undefined);
    loading = undefined;
    loadedFor = undefined;
  };
  return async () => {
    const spec = o.catalog().find((s) => s.purpose === "embeddings");
    if (!spec || !(await o.installed(spec.id))) {
      drop();
      return undefined;
    }
    if (!loading || loadedFor !== spec.id) {
      drop();
      loadedFor = spec.id;
      const mine: Promise<OpenModel | undefined> = open(spec, () => { if (loading === mine) loading = undefined; });
      loading = mine;
      // Dateien unvollständig oder verändert, Modell nicht zu öffnen: beim nächsten Mal neu prüfen.
      const forget = () => { if (loading === mine) loading = undefined; };
      mine.then((m) => { if (!m) forget(); }, forget);
    }
    return (await loading)?.embedder;
  };

  async function open(spec: localModels.LocalModelSpec, failed: () => void): Promise<OpenModel | undefined> {
    const m = await o.manager();
    const tokenizer = await m.file(spec, "tokenizer.json");
    const path = spec.files.find((f) => f.path.endsWith(".onnx"))?.path;
    const model = path && (await m.file(spec, path));
    if (!tokenizer || !model) return undefined;
    const files: EmbedModelFiles = { id: `${spec.id}@${spec.version}`, tokenizer, model };
    if (o.runtime) return openHere(files, o.runtime);
    try {
      const worker = (o.startWorker ?? defaultWorker)();
      if (worker) return await openInWorker(worker, files, failed);
    } catch {
      // hier nicht erlaubt oder nicht geladen: in diesem Thread weiter
    }
    return openHere(files);
  }
}
