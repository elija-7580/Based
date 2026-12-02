// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Bilder im Abruf (Erweiterung von ADR 0018): zwei Wege, beide abgeleitet und nie synchronisiert.
//   1. Schrift im Bild: ein `ImageTextReader` (Texterkennung) liefert Text je Bilddatei. Er liegt in `ImageTexts`
//      (Schlüssel = Hash der Datei) und fließt über `pageSections` in die Abschnitte der Seite – die vorhandene
//      Bedeutungssuche findet ihn dann wie jeden anderen Text.
//   2. Bildinhalt: ein `ImageEmbedder` (Modell mit gemeinsamem Raum für Bild und Text) legt je Bild einen Vektor in
//      einen eigenen `VectorIndex`; die Anfrage wird mit dem Text-Teil desselben Modells eingebettet.
// Records ändern sich dabei nicht (docs/data-format.md, „Abgeleitetes ist kein Format“). Welche Modelle dahinter
// stehen, entscheidet der Host; hier stehen nur die Schnittstellen und der Ablauf.
import { containingPage, isPageLike, isTrashed, parseKey, plainText, type RecordKeyString, type WorkspaceStore } from "@based/core";
import type { VectorCalibration } from "./recall.js";
import { textHash, type VectorIndex } from "./vectors.js";

/** Ein Bild einer Seite, dessen Datei im Workspace liegt (keine fremden Adressen). */
export interface PageImage {
  blockID: string;
  /** SHA-256 der Datei (Schlüssel im Asset-Speicher). */
  hash: string;
  mime: string;
  name: string;
  caption: string;
}

const ASSET_HASH = /^[0-9a-f]{64}$/;

/** Bilder einer Seite in Lesereihenfolge. Unterseiten gehören nicht dazu (eigene Seiten). */
export function pageImages(store: WorkspaceStore, pageID: string): PageImage[] {
  const out: PageImage[] = [];
  const walk = (parent: string, depth: number) => {
    if (depth > 40) return;
    for (const id of store.children("b:" + parent)) {
      const b = store.blocks.get(id);
      if (!b || b.trashedAt !== undefined || isPageLike(b)) continue;
      const asset = b.type === "image" ? b.props?.asset : undefined;
      if (asset && ASSET_HASH.test(asset.id)) {
        out.push({ blockID: b.id, hash: asset.id, mime: asset.mime ?? "", name: asset.name, caption: b.props?.caption ? plainText(b.props.caption).trim() : "" });
      }
      walk(id, depth + 1);
    }
  };
  walk(pageID, 0);
  return out;
}

/** Texterkennung: liest die Schrift in einem Bild. Leerer Text heißt „keine Schrift“. */
export interface ImageTextReader {
  /** Name des Modells; ein Wechsel verwirft das Gelesene. */
  readonly id: string;
  read(image: Uint8Array, mime: string, signal?: AbortSignal): Promise<string>;
}

/** Modell mit gemeinsamem Raum für Bild und Text. */
export interface ImageEmbedder {
  readonly id: string;
  readonly dim: number;
  /** Ab welchem Kosinus ein Bild zur Anfrage passt – je Modell gemessen, nicht geraten. */
  readonly calibration: VectorCalibration;
  /** `undefined`: die Datei ist kein lesbares Bild. */
  embedImage(image: Uint8Array, mime: string, signal?: AbortSignal): Promise<Float32Array | undefined>;
  embedQuery(text: string, signal?: AbortSignal): Promise<Float32Array>;
}

/** Längster gelesener Text je Bild (ein abfotografiertes Dokument soll eine Seite nicht fluten). */
export const IMAGE_TEXT_CHARS = 2000;

/** Gelesene Schrift je Bilddatei. Abgeleitet: Datei `<db>.imagetext`, jederzeit neu berechenbar. */
export class ImageTexts {
  private readonly texts = new Map<string, string>();
  dirty = false;

  constructor(readonly reader: string) {}

  get size(): number {
    return this.texts.size;
  }

  has(hash: string): boolean {
    return this.texts.has(hash);
  }

  /** Gelesener Text; `undefined`, solange das Bild noch nicht gelesen wurde. */
  get(hash: string): string | undefined {
    return this.texts.get(hash);
  }

  set(hash: string, text: string): void {
    const t = text.replace(/\s+/g, " ").trim().slice(0, IMAGE_TEXT_CHARS);
    if (this.texts.get(hash) === t) return;
    this.texts.set(hash, t);
    this.dirty = true;
  }

  /** Behält nur, was noch gebraucht wird (Dateien, die keine Seite mehr zeigt, fallen weg). */
  keep(hashes: ReadonlySet<string>): void {
    for (const h of [...this.texts.keys()]) {
      if (hashes.has(h)) continue;
      this.texts.delete(h);
      this.dirty = true;
    }
  }

  serialize(): Uint8Array {
    this.dirty = false;
    return new TextEncoder().encode(JSON.stringify({ v: 1, reader: this.reader, texts: Object.fromEntries(this.texts) }));
  }

  /** `undefined`, wenn die Datei unlesbar ist oder von einem anderen Modell stammt. */
  static deserialize(data: Uint8Array, expect: { reader: string }): ImageTexts | undefined {
    try {
      const o = JSON.parse(new TextDecoder().decode(data)) as { v?: unknown; reader?: unknown; texts?: unknown };
      if (o.v !== 1 || o.reader !== expect.reader || !o.texts || typeof o.texts !== "object") return undefined;
      const out = new ImageTexts(expect.reader);
      for (const [k, v] of Object.entries(o.texts as Record<string, unknown>)) if (ASSET_HASH.test(k) && typeof v === "string") out.texts.set(k, v);
      return out;
    } catch {
      return undefined;
    }
  }
}

export interface ImageIndexerParts {
  /** Bytes einer Datei; `undefined`, solange sie (noch) nicht da ist – z. B. Block schon gesynct, Upload läuft. */
  load: (hash: string) => Promise<Uint8Array | undefined>;
  text?: { reader: ImageTextReader; texts: ImageTexts } | undefined;
  vectors?: { embedder: ImageEmbedder; index: VectorIndex } | undefined;
  include?: ((pageID: string) => boolean) | undefined;
  /** Neuer Text auf einer Seite gelesen: ihre Abschnitte müssen neu eingebettet werden. */
  onText?: ((pageID: string) => void) | undefined;
}

/** Hält gelesene Schrift und Bild-Vektoren zum Workspace aktuell – in kleinen Schritten, wie `SemanticIndexer`. */
export class ImageIndexer {
  private readonly queue = new Set<string>();
  /** Seiten mit Bildern, deren Datei noch fehlte (`retry` merkt sie wieder vor). */
  private readonly waiting = new Set<string>();
  private unobserve: (() => void) | undefined;

  constructor(private readonly store: WorkspaceStore, private readonly parts: ImageIndexerParts) {
    const v = parts.vectors;
    if (v && v.index.model !== v.embedder.id) throw new Error(`image index was built with ${v.index.model}, embedder is ${v.embedder.id}`);
    if (v && v.index.dim !== v.embedder.dim) throw new Error(`image index has ${v.index.dim} dimensions, embedder has ${v.embedder.dim}`);
    if (parts.text && parts.text.texts.reader !== parts.text.reader.id) throw new Error(`image texts were read with ${parts.text.texts.reader}, reader is ${parts.text.reader.id}`);
  }

  get pending(): number {
    return this.queue.size;
  }

  /** Seiten, die auf eine Datei warten. */
  get missing(): number {
    return this.waiting.size;
  }

  private wanted(id: string): boolean {
    const b = this.store.blocks.get(id);
    return !!b && isPageLike(b) && !isTrashed(this.store, id) && (this.parts.include?.(id) ?? true);
  }

  enqueueAll(): void {
    const seen = new Set<string>();
    const walk = (key: string) => {
      for (const id of this.store.children(key)) {
        if (seen.has(id)) continue;
        seen.add(id);
        const b = this.store.blocks.get(id);
        if (!b || b.trashedAt !== undefined) continue;
        if (isPageLike(b)) this.queue.add(id);
        walk("b:" + id);
        const db = b.props?.databaseID;
        if (typeof db === "string" && (b.type === "databasePage" || b.type === "databaseInline")) walk("d:" + db);
      }
    };
    walk("w");
  }

  follow(): () => void {
    this.unobserve ??= this.store.observe((change) => this.touch(change.keys));
    return () => {
      this.unobserve?.();
      this.unobserve = undefined;
    };
  }

  touch(keys: Iterable<RecordKeyString>): void {
    for (const key of keys) {
      const { kind, id } = parseKey(key);
      if (kind !== "block") continue;
      const b = this.store.blocks.get(id);
      if (!b) {
        this.parts.vectors?.index.removePage(id);
        this.waiting.delete(id);
        continue;
      }
      const page = isPageLike(b) ? b.id : containingPage(this.store, id);
      if (page) this.queue.add(page);
    }
  }

  /** Seiten, deren Dateien zuletzt fehlten, wieder vormerken (der Host ruft das gelegentlich auf). */
  retry(): void {
    for (const id of this.waiting) this.queue.add(id);
    this.waiting.clear();
  }

  /** Eine Seite nachführen. Gibt zurück, wie viele Bilder neu gelesen bzw. eingebettet wurden. */
  async indexPage(pageID: string, signal?: AbortSignal): Promise<number> {
    this.queue.delete(pageID);
    this.waiting.delete(pageID);
    const { text, vectors, load } = this.parts;
    if (!this.wanted(pageID)) {
      vectors?.index.removePage(pageID);
      return 0;
    }
    const images = pageImages(this.store, pageID);
    const known = new Map<number, number>();
    for (const h of vectors?.index.hashesOf(pageID) ?? []) known.set(h, (known.get(h) ?? 0) + 1);
    const hashes: number[] = [];
    const vecs: (Float32Array | undefined)[] = [];
    let work = 0, absent = false, newText = false;
    for (const im of images) {
      signal?.throwIfAborted();
      const key = textHash(im.hash);
      const have = (known.get(key) ?? 0) > 0;
      const needVector = !!vectors && !have;
      const needText = !!text && !text.texts.has(im.hash);
      let bytes: Uint8Array | undefined;
      if (needVector || needText) {
        bytes = await load(im.hash);
        if (!bytes) absent = true;
      }
      if (needText && bytes) {
        const read = await text.reader.read(bytes, im.mime, signal);
        text.texts.set(im.hash, read);
        if (text.texts.get(im.hash)) newText = true;
        work += 1;
      }
      if (!vectors) continue;
      if (have) {
        known.set(key, known.get(key)! - 1);
        hashes.push(key);
        vecs.push(undefined);
      } else if (bytes) {
        const v = await vectors.embedder.embedImage(bytes, im.mime, signal);
        if (v) {
          hashes.push(key);
          vecs.push(v);
          work += 1;
        }
      }
    }
    // Zwischen Lesen und Rechnen kann die Seite verschwunden sein.
    if (!this.wanted(pageID)) {
      vectors?.index.removePage(pageID);
      return 0;
    }
    if (vectors) {
      if (hashes.length) vectors.index.setPage(pageID, hashes, vecs);
      else vectors.index.removePage(pageID);
    }
    if (absent) this.waiting.add(pageID);
    if (newText) this.parts.onText?.(pageID);
    return work;
  }

  async step(maxPages = 4, signal?: AbortSignal): Promise<number> {
    let n = 0;
    for (const id of [...this.queue]) {
      if (n >= maxPages) break;
      signal?.throwIfAborted();
      await this.indexPage(id, signal);
      n += 1;
    }
    return this.queue.size;
  }

  async drain(signal?: AbortSignal): Promise<void> {
    while ((await this.step(32, signal)) > 0) { /* weiter */ }
  }
}

/** Das Bild zu einem Treffer im Bild-Index (`chunk` = Platz in `index.hashesOf(pageID)`). */
export function imageOfHit(store: WorkspaceStore, index: VectorIndex, pageID: string, chunk: number): PageImage | undefined {
  const key = index.hashesOf(pageID)[chunk];
  return key === undefined ? undefined : pageImages(store, pageID).find((im) => textHash(im.hash) === key);
}
