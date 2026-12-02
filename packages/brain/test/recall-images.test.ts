// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Bilder im Abruf: Schrift im Bild fließt in die Abschnitte, Bildinhalt in einen eigenen Vektor-Index. Die „Modelle“
// hier sind Doppel: die Bytes eines Bildes sind ein kurzer Text, der sagt, was darauf zu sehen bzw. zu lesen ist.
import { attachSearchIndex, createPage, keyOf, makeBlock, trashPages, type WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  AgentBrain, ImageIndexer, ImageTexts, IMAGE_TEXT_CHARS, pageImages, pageSections, Recall, RelationGraph, SemanticIndexer, VectorIndex,
  type EmbedKind, type ImageEmbedder, type ImageTextReader, type TextEmbedder,
} from "../src/index.js";
import { memoryStore } from "./helpers.js";

const CONCEPTS: string[][] = [["dog", "hund", "terrier"], ["beach", "strand", "sea", "meer"], ["invoice", "rechnung"], ["whiteboard", "tafel", "diagram"], ["error", "fehler", "stack trace", "exception"]];
const conceptVector = (t: string, dim = 32) => {
  const v = new Float32Array(dim).fill(-0.02);
  const s = t.toLowerCase();
  CONCEPTS.forEach((words, i) => { if (words.some((w) => s.includes(w))) v[i] = 1; });
  return v;
};
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

/** Bytes „sees: …“ = Bildinhalt, „says: …“ = Schrift im Bild. */
class FakeImageEmbedder implements ImageEmbedder {
  readonly id = "fake-clip@1";
  readonly dim = 32;
  readonly calibration = { floor: 0.5, span: 0.4 };
  images = 0;
  async embedImage(image: Uint8Array): Promise<Float32Array | undefined> {
    const s = dec(image);
    if (s.startsWith("broken")) return undefined;
    this.images += 1;
    return conceptVector(/sees: ([^|]*)/.exec(s)?.[1] ?? "");
  }
  async embedQuery(text: string): Promise<Float32Array> {
    return conceptVector(text);
  }
}
class FakeReader implements ImageTextReader {
  readonly id = "fake-ocr@1";
  reads = 0;
  async read(image: Uint8Array): Promise<string> {
    this.reads += 1;
    return /says: ([^|]*)/.exec(dec(image))?.[1] ?? "";
  }
}
class ConceptEmbedder implements TextEmbedder {
  readonly id = "concepts@1";
  texts: string[] = [];
  async embed(texts: readonly string[], _s?: AbortSignal, _k: EmbedKind = "passage"): Promise<Float32Array[]> {
    this.texts.push(...texts);
    return texts.map((t) => conceptVector(t));
  }
}

const hashOf = (n: number) => n.toString(16).padStart(64, "0");

function setup() {
  const store = memoryStore();
  const files = new Map<string, Uint8Array>();
  let n = 0;
  /** Bildblock ans Ende der Seite; `content` sind die „Bytes“. Ohne `content` fehlt die Datei noch. */
  const image = (page: string, name: string, content?: string, caption?: string): { block: string; hash: string } => {
    n += 1;
    const hash = hashOf(n);
    if (content !== undefined) files.set(hash, new TextEncoder().encode(content));
    const block = `img-${n}`;
    store.transact("img", (tx) => tx.put({ kind: "block", data: makeBlock({ id: block, type: "image", parent: "b:" + page, sk: "z" + String(n).padStart(3, "0"), props: { asset: { id: hash, name, mime: "image/jpeg" }, ...(caption ? { caption } : {}) } }, store.now()) }));
    return { block, hash };
  };
  const load = async (hash: string) => files.get(hash);
  return { store, files, image, load };
}

function recallWith(store: WorkspaceStore, deps: Partial<ConstructorParameters<typeof Recall>[2]>) {
  const { index } = attachSearchIndex(store);
  const { graph } = RelationGraph.attach(store);
  return new Recall(store, new AgentBrain(store), { search: () => index, graph: () => graph, ...deps });
}

describe("Bilder im Abruf", () => {
  it("pageImages: Bilder der Seite mit Datei, in Lesereihenfolge, ohne Unterseiten", () => {
    const { store, image } = setup();
    const page = createPage(store, { title: "Trip" });
    const sub = createPage(store, { title: "Day 2", parent: page });
    const a = image(page, "a.jpg", "x", "At the sea");
    const b = image(page, "b.jpg", "x");
    image(sub, "c.jpg", "x");
    store.transact("ext", (tx) => tx.put({ kind: "block", data: makeBlock({ id: "ext", type: "image", parent: "b:" + page, sk: "zzz", props: { url: "https://example.com/x.png" } }, store.now()) }));
    expect(pageImages(store, page)).toEqual([
      { blockID: a.block, hash: a.hash, mime: "image/jpeg", name: "a.jpg", caption: "At the sea" },
      { blockID: b.block, hash: b.hash, mime: "image/jpeg", name: "b.jpg", caption: "" },
    ]);
  });

  it("Bildinhalt: ein Foto ohne jeden Text wird über die Anfrage gefunden; Unverändertes wird nicht neu gerechnet", async () => {
    const { store, image, load } = setup();
    const trip = createPage(store, { title: "Notes from June" });
    const office = createPage(store, { title: "Office" });
    const dog = image(trip, "IMG_0412.jpg", "sees: terrier on the beach");
    image(office, "IMG_0500.jpg", "sees: whiteboard with a diagram", "Planning");
    image(office, "IMG_0501.jpg", "broken");
    const embedder = new FakeImageEmbedder();
    const index = new VectorIndex(embedder.dim, embedder.id);
    const indexer = new ImageIndexer(store, { load, vectors: { embedder, index } });
    indexer.enqueueAll();
    await indexer.drain();
    expect(index.size).toBe(2);
    expect(embedder.images).toBe(2);

    const recall = recallWith(store, { images: () => ({ index, embedder }) });
    const r = await recall.run("Hund am Strand");
    expect(r.images).toBe(true);
    expect(r.pages[0]).toMatchObject({ id: trip, snippet: "Image: IMG_0412.jpg", blockID: dog.block });
    expect(r.pages.map((p) => p.id)).not.toContain(office);
    const w = await recall.run("tafel");
    expect(w.pages[0]).toMatchObject({ id: office, snippet: "Image: Planning" });
    expect((await recall.run("invoice")).pages).toEqual([]);

    // Nichts geändert → nichts neu gerechnet; ein weiteres Bild kostet genau eine Rechnung.
    indexer.enqueueAll();
    await indexer.drain();
    expect(embedder.images).toBe(2);
    image(trip, "IMG_0413.jpg", "sees: invoice on a desk");
    indexer.touch([keyOf("block", "img-4")]);
    await indexer.drain();
    expect(embedder.images).toBe(3);
    expect(index.size).toBe(3);
    expect((await recall.run("rechnung")).pages[0]).toMatchObject({ id: trip, snippet: "Image: IMG_0413.jpg" });

    // Seite im Papierkorb: ihre Bilder fallen aus dem Index.
    trashPages(store, [office]);
    indexer.touch([keyOf("block", office)]);
    await indexer.drain();
    expect(index.has(office)).toBe(false);
  });

  it("Datei fehlt noch (Block gesynct, Upload läuft): die Seite wartet und wird mit `retry` nachgeholt", async () => {
    const { store, files, image, load } = setup();
    const page = createPage(store, { title: "Phone upload" });
    const im = image(page, "photo.jpg");
    const embedder = new FakeImageEmbedder();
    const index = new VectorIndex(embedder.dim, embedder.id);
    const indexer = new ImageIndexer(store, { load, vectors: { embedder, index } });
    indexer.enqueueAll();
    await indexer.drain();
    expect([index.size, indexer.missing, indexer.pending]).toEqual([0, 1, 0]);
    files.set(im.hash, new TextEncoder().encode("sees: dog"));
    indexer.retry();
    await indexer.drain();
    expect([index.size, indexer.missing]).toEqual([1, 0]);
  });

  it("Schrift im Bild: gelesener Text gehört zum Abschnitt des Bildes und wird nach Bedeutung gefunden", async () => {
    const { store, image, load } = setup();
    const log = createPage(store, { title: "Deploy 2 December" });
    const shot = image(log, "Screenshot.png", "says: TypeError: stack trace at sync.ts:42", "Console");
    image(log, "Photo.png", "says: ");
    const reader = new FakeReader();
    const texts = new ImageTexts(reader.id);
    const textEmbedder = new ConceptEmbedder();
    const vectors = new VectorIndex(32, textEmbedder.id);
    const imageText = (hash: string) => texts.get(hash);
    const semantic = new SemanticIndexer(store, textEmbedder, vectors, { imageText });
    const indexer = new ImageIndexer(store, { load, text: { reader, texts }, onText: (id) => semantic.enqueue(id) });
    semantic.enqueueAll();
    await semantic.drain();
    const recall = recallWith(store, { vectors: () => ({ index: vectors, embedder: textEmbedder, calibration: { floor: 0.5, span: 0.4 }, imageText }) });
    expect((await recall.run("fehler")).pages).toEqual([]);

    indexer.enqueueAll();
    await indexer.drain();
    expect(reader.reads).toBe(2);
    expect(texts.get(shot.hash)).toBe("TypeError: stack trace at sync.ts:42");
    expect(semantic.pending).toBe(1);
    await semantic.drain();
    expect(pageSections(store, log, undefined, imageText).map((s) => s.body)).toEqual(["Console – TypeError: stack trace at sync.ts:42"]);
    const r = await recall.run("fehler");
    expect(r.pages[0]).toMatchObject({ id: log, snippet: "Console – TypeError: stack trace at sync.ts:42", blockID: shot.block });

    // Schon Gelesenes (auch „keine Schrift“) wird nicht noch einmal gelesen.
    indexer.enqueueAll();
    await indexer.drain();
    expect(reader.reads).toBe(2);
    expect(semantic.pending).toBe(0);
  });

  it("ImageTexts: kürzt, übersteht Speichern und Laden, verwirft bei anderem Modell und räumt Unbenutztes weg", () => {
    const t = new ImageTexts("ocr@1");
    t.set(hashOf(1), "  Hello\n world  ");
    t.set(hashOf(2), "x".repeat(IMAGE_TEXT_CHARS + 50));
    expect(t.get(hashOf(1))).toBe("Hello world");
    expect(t.get(hashOf(2))).toHaveLength(IMAGE_TEXT_CHARS);
    expect(t.dirty).toBe(true);
    const data = t.serialize();
    expect(t.dirty).toBe(false);
    expect(ImageTexts.deserialize(data, { reader: "ocr@2" })).toBeUndefined();
    expect(ImageTexts.deserialize(new Uint8Array([1, 2, 3]), { reader: "ocr@1" })).toBeUndefined();
    const back = ImageTexts.deserialize(data, { reader: "ocr@1" })!;
    expect(back.get(hashOf(1))).toBe("Hello world");
    back.keep(new Set([hashOf(2)]));
    expect([back.size, back.has(hashOf(1)), back.dirty]).toEqual([1, false, true]);
  });

  it("Index und Modell müssen zusammenpassen", () => {
    const { store, load } = setup();
    const embedder = new FakeImageEmbedder();
    expect(() => new ImageIndexer(store, { load, vectors: { embedder, index: new VectorIndex(32, "other@1") } })).toThrow(/built with other@1/);
    expect(() => new ImageIndexer(store, { load, vectors: { embedder, index: new VectorIndex(64, embedder.id) } })).toThrow(/64 dimensions/);
    expect(() => new ImageIndexer(store, { load, text: { reader: new FakeReader(), texts: new ImageTexts("old@1") } })).toThrow(/read with old@1/);
  });
});
