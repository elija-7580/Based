// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Bilder im Abruf auf dem Server: Dateien aus dem Asset-Speicher, gelesene Schrift fließt in den Text-Index,
// Bildinhalt in einen eigenen Index; beides übersteht einen Neustart, ohne neu zu rechnen. Modelle sind Doppel:
// die Bytes eines „Bildes“ sagen, was darauf zu sehen („sees:“) und zu lesen („says:“) ist.
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPage, makeBlock, type WorkspaceStore } from "@based/core";
import { Recall, type EmbedKind, type ImageEmbedder, type ImageTextReader, type TextEmbedder } from "@based/brain";
import { createApp, type App } from "../src/index.js";
import { TOKEN } from "./helpers.js";

const GROUPS = [["dog", "hund", "terrier"], ["beach", "strand"], ["error", "fehler", "stack trace"], ["invoice", "rechnung"]];
const vec = (t: string) => {
  const v = new Float32Array(32).fill(-0.02);
  const s = t.toLowerCase();
  GROUPS.forEach((g, i) => { if (g.some((w) => s.includes(w))) v[i] = 1; });
  return v;
};
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
class FakeText implements TextEmbedder {
  readonly id = "fake@1";
  async embed(texts: readonly string[], _s?: AbortSignal, _k: EmbedKind = "passage"): Promise<Float32Array[]> {
    return texts.map(vec);
  }
}
class FakeClip implements ImageEmbedder {
  readonly id = "fake-clip@1";
  readonly dim = 32;
  readonly calibration = { floor: 0.5, span: 0.4 };
  images = 0;
  async embedImage(image: Uint8Array): Promise<Float32Array> {
    this.images += 1;
    return vec(/sees: ([^|]*)/.exec(dec(image))?.[1] ?? "");
  }
  async embedQuery(text: string): Promise<Float32Array> {
    return vec(text);
  }
}
class FakeOcr implements ImageTextReader {
  readonly id = "fake-ocr@1";
  reads = 0;
  async read(image: Uint8Array): Promise<string> {
    this.reads += 1;
    return /says: ([^|]*)/.exec(dec(image))?.[1] ?? "";
  }
}

let cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

const hashOf = (content: string) => createHash("sha256").update(content).digest("hex");
async function upload(app: App, content: string): Promise<string> {
  const bytes = Buffer.from(content);
  const hash = hashOf(content);
  await app.assets.write(hash, 0, bytes.length, bytes);
  return hash;
}
let n = 0;
function imageBlock(store: WorkspaceStore, page: string, hash: string, name: string): string {
  const id = `img-${++n}`;
  store.transact("img", (tx) => tx.put({ kind: "block", data: makeBlock({ id, type: "image", parent: "b:" + page, sk: "z" + String(n).padStart(3, "0"), props: { asset: { id: hash, name, mime: "image/png" } } }, store.now()) }));
  return id;
}

describe("ImageIndex", () => {
  it("ohne Modell: nichts läuft, recall bleibt wie bisher", async () => {
    const app = createApp({ token: TOKEN });
    cleanup.push(() => app.close());
    await app.images.start();
    expect(app.images.state()).toEqual({ text: false, content: false, read: 0, images: 0, pending: 0, missing: 0 });
    expect(app.pages.images?.()).toBeUndefined();
  });

  it("findet Fotos nach Inhalt und Screenshots nach ihrer Schrift; fehlende Dateien werden nachgeholt; Neustart rechnet nichts neu", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-images-"));
    const db = join(dir, "based.sqlite");
    const files = { textsFile: join(dir, "based.imagetext"), vectorsFile: join(dir, "based.imgvectors") };
    const clip = new FakeClip(), ocr = new FakeOcr();
    const app = createApp({ token: TOKEN, db, brain: { indexFile: join(dir, "based.vectors"), embedder: async () => new FakeText(), pauseMs: 0 }, images: { ...files, reader: async () => ocr, embedder: async () => clip, pauseMs: 0 } });
    const store = app.pages.store;
    const trip = createPage(store, { title: "June" });
    const log = createPage(store, { title: "Deploy log" });
    const photo = imageBlock(store, trip, await upload(app, "sees: terrier on the beach"), "IMG_1.jpg");
    const shot = imageBlock(store, log, await upload(app, "says: TypeError stack trace in sync.ts"), "shot.png");
    // Block ist schon da, die Datei kommt erst später (Upload vom Handy).
    const late = "sees: invoice on a desk";
    imageBlock(store, log, hashOf(late), "late.jpg");
    await app.brain.start();
    await app.images.start();
    await app.images.idle();
    await app.brain.idle();
    expect(app.images.state()).toMatchObject({ text: true, content: true, read: 2, images: 2, pending: 0, missing: 1 });

    const run = async (q: string) => app.pages.recall().run(q);
    const dog = await run("Hund am Strand");
    expect(dog.images).toBe(true);
    expect(dog.pages[0]).toMatchObject({ id: trip, snippet: "Image: IMG_1.jpg", blockID: photo });
    const err = await run("fehler");
    expect(err.pages[0]).toMatchObject({ id: log, snippet: "TypeError stack trace in sync.ts", blockID: shot });
    expect(Recall.format(err)).toContain("Deploy log");
    expect((await run("rechnung")).pages).toEqual([]);

    await upload(app, late);
    app.images.retry();
    await app.images.idle();
    expect(app.images.state()).toMatchObject({ images: 3, missing: 0 });
    expect((await run("rechnung")).pages[0]).toMatchObject({ id: log, snippet: "Image: late.jpg" });

    await app.close();
    expect(existsSync(files.textsFile)).toBe(true);
    expect(existsSync(files.vectorsFile)).toBe(true);

    const clip2 = new FakeClip(), ocr2 = new FakeOcr();
    const again = createApp({ token: TOKEN, db, brain: { indexFile: join(dir, "based.vectors"), embedder: async () => new FakeText(), pauseMs: 0 }, images: { ...files, reader: async () => ocr2, embedder: async () => clip2, pauseMs: 0 } });
    cleanup.push(() => again.close());
    await again.brain.start();
    await again.images.start();
    await again.images.idle();
    await again.brain.idle();
    expect([clip2.images, ocr2.reads]).toEqual([0, 0]);
    expect((await again.pages.recall().run("terrier")).pages[0]).toMatchObject({ id: trip });
    expect((await again.pages.recall().run("stack trace fehler")).pages[0]).toMatchObject({ id: log });
  });
});
