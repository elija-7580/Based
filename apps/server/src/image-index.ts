// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Bilder im Abruf auf dem Server (Erweiterung von ADR 0018, packages/brain/src/recall/images.ts): liest die Schrift
// in Bildern und legt Bild-Vektoren an, damit `recall` Fotos und Screenshots findet. Die Dateien kommen aus dem
// Asset-Speicher. Beides ist abgeleitet – `<db>.imagetext` und `<db>.imgvectors`, nie synchronisiert, jederzeit neu
// berechenbar. Ohne Modell (`reader` / `embedder`) passiert nichts; welche Modelle es werden, ist noch offen.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { ImageIndexer, ImageTexts, VectorIndex, type ImageEmbedder, type ImageTextReader } from "@based/brain";
import type { WorkspaceStore } from "@based/core";
import type { AssetStore } from "./assets.js";
import type { Logger } from "./log.js";
import type { Pages } from "./pages.js";

/** Größere Bilddateien werden übersprungen (ein Modell sieht ohnehin nur eine verkleinerte Fassung). */
export const MAX_IMAGE_BYTES = 30 << 20;

export interface ImageIndexOptions {
  store: WorkspaceStore;
  pages: Pages;
  assets: AssetStore;
  log: Logger;
  /** Texterkennung (Tests: Doppel). Ohne: Schrift in Bildern wird nicht gelesen. */
  reader?: (() => Promise<ImageTextReader | undefined>) | undefined;
  /** Modell für Bildinhalt (Tests: Doppel). Ohne: keine Bild-Vektoren. */
  embedder?: (() => Promise<ImageEmbedder | undefined>) | undefined;
  /** Datei der gelesenen Texte (`<db>.imagetext`); ohne: nur im Arbeitsspeicher. */
  textsFile?: string | undefined;
  /** Datei der Bild-Vektoren (`<db>.imgvectors`); ohne: nur im Arbeitsspeicher. */
  vectorsFile?: string | undefined;
  /** Hashes aller Dateien, die Records noch zeigen – gelesener Text zu anderen wird verworfen. */
  referenced?: (() => ReadonlySet<string>) | undefined;
  /** Auf einer Seite wurde Schrift gelesen: ihre Abschnitte neu einbetten (`BrainIndex.reindexPage`). */
  onText?: ((pageID: string) => void) | undefined;
  pauseMs?: number | undefined;
  /** Wie oft Seiten nachgeholt werden, deren Dateien noch fehlten (Standard 60 s). */
  retryMs?: number | undefined;
}

export class ImageIndex {
  private texts: ImageTexts | undefined;
  private index: VectorIndex | undefined;
  private embedder: ImageEmbedder | undefined;
  private indexer: ImageIndexer | undefined;
  private unfollow: (() => void) | undefined;
  private unobserve: (() => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setInterval> | undefined;
  private running = false;
  private starting: Promise<void> | undefined;
  private closed = false;
  private pruned = false;
  private lastSave = 0;
  private lastError: string | undefined;

  constructor(private readonly o: ImageIndexOptions) {
    o.pages.images = () => (this.index && this.embedder ? { index: this.index, embedder: this.embedder } : undefined);
  }

  /** Gelesene Schrift zu einer Bilddatei – dieselbe Quelle für den Text-Index und für Auszüge in `recall`. */
  readonly imageText = (hash: string): string | undefined => this.texts?.get(hash) || undefined;

  state() {
    return {
      text: this.texts !== undefined,
      content: this.index !== undefined && this.embedder !== undefined,
      read: this.texts?.size ?? 0,
      images: this.index?.size ?? 0,
      pending: this.indexer?.pending ?? 0,
      missing: this.indexer?.missing ?? 0,
      ...(this.lastError ? { error: this.lastError } : {}),
    };
  }

  private async load(hash: string): Promise<Uint8Array | undefined> {
    const at = this.o.assets.locate(hash);
    if (!at || at.size === 0 || at.size > MAX_IMAGE_BYTES) return undefined;
    try {
      return new Uint8Array(readFileSync(at.path));
    } catch {
      return undefined;
    }
  }

  start(): Promise<void> {
    return (this.starting ??= (async () => {
      if (this.closed || (!this.o.reader && !this.o.embedder)) return;
      try {
        const reader = await this.o.reader?.();
        const embedder = await this.o.embedder?.();
        if (this.closed || (!reader && !embedder)) return;
        if (reader) {
          const file = this.o.textsFile;
          this.texts = (file && existsSync(file) ? ImageTexts.deserialize(new Uint8Array(readFileSync(file)), { reader: reader.id }) : undefined) ?? new ImageTexts(reader.id);
        }
        if (embedder) {
          const file = this.o.vectorsFile;
          this.index = (file && existsSync(file) ? VectorIndex.deserialize(new Uint8Array(readFileSync(file)), { dim: embedder.dim, model: embedder.id }) : undefined) ?? new VectorIndex(embedder.dim, embedder.id);
          this.embedder = embedder;
        }
        const indexer = new ImageIndexer(this.o.store, {
          load: (hash) => this.load(hash),
          ...(reader && this.texts ? { text: { reader, texts: this.texts } } : {}),
          ...(embedder && this.index ? { vectors: { embedder, index: this.index } } : {}),
          onText: (id) => this.o.onText?.(id),
        });
        this.indexer = indexer;
        indexer.enqueueAll(); // schon Gelesenes und Gerechnetes kostet nur den Vergleich
        this.unfollow = indexer.follow();
        this.unobserve = this.o.store.observe(() => this.kick());
        this.retryTimer = setInterval(() => {
          if (indexer.missing === 0) return;
          indexer.retry();
          this.kick();
        }, this.o.retryMs ?? 60_000);
        this.retryTimer.unref?.();
        this.o.log.info("image index started", { reader: reader?.id ?? "", embedder: embedder?.id ?? "", images: this.index?.size ?? 0, read: this.texts?.size ?? 0, pending: indexer.pending });
        this.kick();
      } catch (e) {
        this.starting = undefined;
        this.lastError = e instanceof Error ? e.message : String(e);
        this.o.log.warning("image index failed to start", { message: this.lastError });
      }
    })());
  }

  private kick(): void {
    if (this.running || this.closed || !this.indexer || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.work();
    }, this.o.pauseMs ?? 50);
    this.timer.unref?.();
  }

  private async work(): Promise<void> {
    const indexer = this.indexer;
    if (!indexer || this.running || this.closed) return;
    this.running = true;
    try {
      const left = await indexer.step(2);
      if (left === 0 && !this.pruned && this.texts && this.o.referenced) {
        // Einmal je Lauf, wenn alles gelesen ist: Text zu Dateien, die keine Seite mehr zeigt, fällt weg.
        this.texts.keep(this.o.referenced());
        this.pruned = true;
      }
      if ((this.index?.dirty || this.texts?.dirty) && (left === 0 || Date.now() - this.lastSave > 30_000)) this.save();
    } catch (e) {
      // Namen und Inhalte von Dateien gehören nicht ins Log.
      this.o.log.warning("image index step failed", { message: e instanceof Error ? e.name : "error" });
    } finally {
      this.running = false;
    }
    if (indexer.pending > 0) this.kick();
  }

  /** Warten, bis nichts mehr vorgemerkt ist (Tests). */
  async idle(): Promise<void> {
    await this.starting;
    while (this.indexer && !this.closed && (this.indexer.pending > 0 || this.running || this.timer)) await new Promise((r) => setTimeout(r, 5));
  }

  /** Fehlende Dateien jetzt nachholen (Tests; sonst läuft das über `retryMs`). */
  retry(): void {
    this.indexer?.retry();
    this.kick();
  }

  private save(): void {
    const write = (file: string | undefined, data: () => Uint8Array) => {
      if (!file) return;
      const tmp = file + ".tmp";
      writeFileSync(tmp, data());
      renameSync(tmp, file);
    };
    try {
      if (this.texts?.dirty) write(this.o.textsFile, () => this.texts!.serialize());
      if (this.index?.dirty) write(this.o.vectorsFile, () => this.index!.serialize());
      this.lastSave = Date.now();
    } catch (e) {
      this.o.log.warning("image index not saved", { message: e instanceof Error ? e.message : String(e) });
    }
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.retryTimer) clearInterval(this.retryTimer);
    this.timer = this.retryTimer = undefined;
    this.unfollow?.();
    this.unobserve?.();
    this.unfollow = this.unobserve = undefined;
    if (this.index?.dirty || this.texts?.dirty) this.save();
  }
}

export const defaultImageTextsFile = (db: string | undefined) => (db && db !== ":memory:" ? db.replace(/(\.sqlite)?$/, ".imagetext") : undefined);
export const defaultImageVectorsFile = (db: string | undefined) => (db && db !== ":memory:" ? db.replace(/(\.sqlite)?$/, ".imgvectors") : undefined);
