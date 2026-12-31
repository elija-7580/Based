// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { isPageLike, isTrashed, parseKey, plainText, type StoreChange, type WorkspaceStore } from "@based/core";
import type { AgentBrain } from "../agentbrain/store.js";
import { MAIN_AGENT_ID } from "../agents/basics.js";
import type { LocalModelStore } from "../localmodels/index.js";
import { textHash, VectorIndex } from "../recall/vectors.js";
import type { TextEmbedder } from "../semantic/index.js";
import type { MemoryRecord } from "./suggestions.js";

// The workspace's local model directory is outside records, backups and sync.
// One disposable file per Memories DB. Never persist the query or passage text.
export type MemoryVectorStore = () => Promise<LocalModelStore>;

function passage(m: MemoryRecord): string {
  // UUIDs and the repeated author line can outweigh a short fact in E5.
  const body = m.body.split("\n")
    .filter(line => !/^Saved by: \[[^\]]*\]\(based:\/\/agent\/[^)\s]+\)$/.test(line.trim()))
    .join("\n").trim().replace(/\]\(based:\/\/page\/[^)\s]+\)/g, "]");
  return (m.title + " " + body).trim();
}

interface Entry {
  text: string;
  hash: number;
}

const BATCH = 8;

/** Local session index. Automatic callers supply their own eligible IDs before top-k selection. */
export class MemoryVectors {
  private pending = Promise.resolve();
  private controller = new AbortController();
  private loaded?: { index: VectorIndex; path: string; disk: LocalModelStore | undefined };
  private cleanup: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly store: WorkspaceStore,
    private readonly brain: AgentBrain,
    private readonly allowed: () => boolean,
    private readonly open?: MemoryVectorStore,
  ) {}

  private path() {
    const db = this.brain.find()?.memoriesDB;
    return db ? "memory/" + encodeURIComponent(db) + ".bvx" : undefined;
  }

  private entries(): Map<string, Entry> {
    const entries = new Map<string, Entry>();
    for (const m of this.brain.activeMemories()) {
      const b = this.store.blocks.get(m.id);
      if (!b || !isPageLike(b) || isTrashed(this.store, m.id)) continue;
      const text = passage(m);
      if (text) entries.set(m.id, { text, hash: textHash(JSON.stringify([m.title, m.body, m.kind, m.by])) });
    }
    return entries;
  }

  // Single writer, including delete. A pending OPFS write cannot undo Revoke.
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = this.pending.then(job);
    this.pending = result.then(() => {}, () => {});
    return result;
  }

  clear(): Promise<void> {
    this.controller.abort();
    this.controller = new AbortController();
    clearTimeout(this.cleanup);
    this.cleanup = undefined;
    const path = this.loaded?.path ?? this.path();
    delete this.loaded;
    return this.enqueue(async () => {
      if (path && this.open) await (await this.open()).delete(path);
    });
  }

  /** Prune after edits and sync even when there isn't another query. Never
   * start the model or touch a cold index on an ordinary workspace edit. */
  noteChange(change?: StoreChange) {
    if (!this.loaded || this.cleanup || !this.allowed()) return;
    if (change) {
      const { index } = this.loaded;
      const db = this.brain.find()?.memoriesDB;
      if (db && !change.keys.some(key => {
        const { kind, id } = parseKey(key);
        if (kind !== "block") return kind === "database" || kind === "property" || kind === "workspace";
        // A permission change, a removed source or moving a page under a restricted
        // path can revoke access without changing the saved memory itself.
        const block = this.store.blocks.get(id);
        if (id === MAIN_AGENT_ID || index.has(id) || !block) return true;
        if (isPageLike(block)) {
          const before = change.before?.get(key);
          if (block.trashedAt !== undefined || change.moved?.includes(key) ||
              (before?.kind === "block" && plainText(before.data.text) !== plainText(block.text))) return true;
        }
        const owner = this.store.containingPage(id);
        return !!owner && index.has(owner);
      })) return;
    }
    this.cleanup = setTimeout(() => {
      this.cleanup = undefined;
      void this.enqueue(async () => {
        if (!this.loaded || !this.allowed()) return;
        this.prune(this.loaded.index, this.entries());
        await this.save();
      }).catch(() => {});
    }, 300);
  }

  private prune(index: VectorIndex, entries: Map<string, Entry>) {
    for (const id of index.indexedPageIDs()) {
      const entry = entries.get(id);
      if (!entry || index.hashesOf(id)[0] !== entry.hash) index.removePage(id);
    }
  }

  private async save() {
    const loaded = this.loaded;
    if (!loaded?.disk || !loaded.index.dirty || !this.allowed()) return;
    const { disk, path, index } = loaded;
    try {
      if (index.size) await disk.put(path, index.serialize());
      else { await disk.delete(path); index.dirty = false; }
    } catch {
      // No disk space, private window, etc. Keep matching in memory and retry later.
      index.dirty = true;
      await disk.delete(path).catch(() => {});
    }
  }

  /** Start after explicit consent, outside the worker request queue. No dummy
   * query is needed when the local model's output width is already known. */
  async prepare(model: TextEmbedder, width: number) {
    await this.sync(model, { width });
  }

  search(model: TextEmbedder, query: string, skip: Set<string>, limit: number, eligible?: ReadonlySet<string>) {
    return this.sync(model, { query, skip, limit, eligible });
  }

  private sync(model: TextEmbedder, request: { width: number } | { query: string; skip: Set<string>; limit: number; eligible: ReadonlySet<string> | undefined }) {
    const { signal } = this.controller;
    return this.enqueue(async () => {
      const path = this.path();
      if (!path || !this.allowed() || signal.aborted) return [];
      const user = this.store.userID;
      const check = () => {
        signal.throwIfAborted();
        if (!this.allowed() || user !== this.store.userID || path !== this.path()) throw new Error("Memory scope changed");
      };
      const q = "query" in request ? (await model.embed([request.query], signal, "query"))[0] : undefined;
      check();
      const width = "width" in request ? request.width : q?.length;
      if (!width) return [];
      // VectorIndex packs signs into 32-bit words. Zero padding keeps cosine
      // invariant for alternative models with non-aligned widths.
      const dim = Math.ceil(width / 32) * 32;
      const padded = (v: Float32Array) => {
        if (v.length !== width || !v.every(Number.isFinite)) throw new Error("Invalid memory vector");
        if (v.length === dim) return v;
        const out = new Float32Array(dim);
        out.set(v);
        return out;
      };
      const key = JSON.stringify(["memory-v1", path, user, model.id, width]);
      if (this.loaded?.index.model !== key) {
        const disk = await this.open?.().catch(() => undefined);
        check();
        const bytes = await disk?.get(path).catch(() => undefined);
        check();
        const existing = bytes && VectorIndex.deserialize(bytes, { dim, model: key });
        const index = existing ?? new VectorIndex(dim, key);
        if (!existing && bytes) index.dirty = true;
        this.loaded = { path, disk, index };
      }
      const index = this.loaded.index;
      let revision = this.store.revision;
      let active = this.entries();
      this.prune(index, active);
      const refresh = () => {
        check();
        if (revision === this.store.revision) return;
        revision = this.store.revision;
        active = this.entries();
        this.prune(index, active);
      };
      const missing = [...active.keys()].filter(id => !index.has(id));
      for (let i = 0; i < missing.length; i += BATCH) {
        // Yield to edits, search and revocation between local inference batches.
        if (i) await new Promise(resolve => setTimeout(resolve, 0));
        refresh();
        const batch = missing.slice(i, i + BATCH).flatMap(id => {
          const entry = active.get(id);
          return entry ? [{ id, entry }] : [];
        });
        if (!batch.length) continue;
        const vectors = await model.embed(batch.map(b => b.entry.text), signal, "passage");
        refresh();
        batch.forEach(({ id, entry }, j) => {
          if (active.get(id)?.hash === entry.hash) index.setPage(id, [entry.hash], [padded(vectors[j]!)]);
        });
      }
      await this.save();
      refresh();
      if (!q || !("query" in request)) return [];
      return index.search(padded(q), request.limit, {
        ...(request.eligible ? { pageIDs: request.eligible } : {}),
        filter: id => active.has(id) && !request.skip.has(id),
      });
    });
  }
}
