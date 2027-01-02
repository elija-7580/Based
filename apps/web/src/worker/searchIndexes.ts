// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { fold, isSkeletonBlock, isTaskTracker, libraryTypeFor, pageAncestors, titleOf, keyOf, parseKey, SearchIndex, searchDeltaFrom, type Block, type RecordKeyString, type SearchDelta, type SearchHit, type StoreChange, type WorkspaceStore, type Work } from "@based/core";

import type { QuickFindHit } from "./protocol.js";

const INDEX_BLOCKS = 250, CHANGES_PER_STEP = 200;

interface IndexState {
  index: SearchIndex;
  steps: Work<void> | undefined;
  dirty: Set<RecordKeyString>;
}

const backlog = ({ index, dirty }: IndexState) => dirty.size > Math.max(5000, index.blocks.size / 4);

function titleBlock(b: Block): Block {
  if (b.type === "page" || b.type === "databasePage") return b;
  // Vorfahren zählen für den Ort, aber ihr Inhalt gehört nicht in die Titelsuche.
  const { databaseID, tracker, isTemplate } = b.props ?? {};
  return { ...b, text: undefined, values: undefined, props: { databaseID, tracker, isTemplate } };
}

/** Je Gerüstblock die Kette bis zum nächsten Gerüstblock, samt fehlender Eltern. */
class TitlePaths {
  private readonly paths = new Map<string, Set<RecordKeyString>>();
  readonly rootsByKey = new Map<RecordKeyString, Set<string>>();

  constructor(private readonly store: WorkspaceStore) {}

  update(id: string, blocks: Set<string>) {
    const root = this.store.blocks.peek(id);
    const old = this.paths.get(id);
    if (!old && (!root || !isSkeletonBlock(root))) return;
    blocks.add(id);
    for (const key of old ?? []) {
      const roots = this.rootsByKey.get(key)!;
      roots.delete(id);
      if (roots.size === 0) this.rootsByKey.delete(key);
      if (key.startsWith("block:")) blocks.add(key.slice(6));
    }
    if (!root || !isSkeletonBlock(root)) { this.paths.delete(id); return; }

    const path = new Set<RecordKeyString>();
    const add = (key: RecordKeyString) => {
      if (path.has(key)) return false;
      path.add(key);
      let roots = this.rootsByKey.get(key);
      if (!roots) this.rootsByKey.set(key, (roots = new Set()));
      roots.add(id);
      return true;
    };
    let parent = root.parent;
    while (parent !== "w") {
      let parentID: string | undefined = parent.slice(2);
      if (parent.startsWith("d:")) {
        if (!add(keyOf("database", parentID))) break;
        parentID = this.store.databases.get(parentID)?.blockID;
      }
      if (parentID === undefined || parentID === id || !add(keyOf("block", parentID))) break;
      blocks.add(parentID);
      const b = this.store.blocks.get(parentID);
      if (!b || isSkeletonBlock(b)) break;
      parent = b.parent;
    }
    if (path.size) this.paths.set(id, path);
    else this.paths.delete(id);
  }

  block(id: string): Block | undefined {
    const b = this.store.blocks.peek(id);
    if (b && (isSkeletonBlock(b) || this.rootsByKey.has(keyOf("block", id)))) return titleBlock(b);
    return undefined;
  }
}

export class SearchIndexes {
  private titleState: (IndexState & { paths: TitlePaths }) | undefined;
  private contentState: IndexState | undefined;

  constructor(private readonly store: WorkspaceStore) {}

  get needsPreparation(): boolean {
    return this.store.isPartial ? !!this.titleState?.dirty.size : (this.contentState?.dirty.size ?? 0) > 500;
  }

  /** Höchstens eine Portion fehlt noch: Dann kommt die Antwort in einem Stück statt in zweien. */
  get contentReady(): boolean {
    return !!this.contentState && !this.contentState.steps && this.contentState.dirty.size <= CHANGES_PER_STEP;
  }

  get contentBuilding(): boolean {
    return this.contentState?.steps !== undefined;
  }

  note(change: StoreChange): void {
    const title = this.titleState;
    for (const key of change.keys) {
      const { kind, id } = parseKey(key);
      if (kind !== "block" && kind !== "database") continue;
      this.contentState?.dirty.add(key);
      if (!title || !this.store.isPartial) continue;
      const b = this.store.blocks.peek(id);
      if (kind === "database" || title.steps || title.paths.rootsByKey.has(key) || title.index.blocks.has(id) || (b && isSkeletonBlock(b))) {
        title.dirty.add(key);
      }
    }
  }

  titleStep(): boolean {
    if (this.titleState && !this.titleState.steps && backlog(this.titleState)) this.titleState = undefined;
    if (!this.titleState) {
      const index = new SearchIndex(), paths = new TitlePaths(this.store);
      this.titleState = { index, paths, steps: this.buildTitles(index, paths), dirty: new Set() };
    }
    const state = this.titleState;
    try {
      return this.step(state, keys => this.titleDelta(state, keys));
    } catch (e) {
      this.titleState = undefined;
      throw e;
    }
  }

  private *buildTitles(index: SearchIndex, paths: TitlePaths): Work<void> {
    const blocks = new Map<string, Block>();
    const included = new Set<string>();
    let n = 0;
    for (const b of this.store.skeletonBlocks()) {
      paths.update(b.id, included);
      for (const id of included) {
        if (blocks.has(id)) continue;
        const entry = paths.block(id);
        if (entry) blocks.set(id, entry);
      }
      included.clear();
      if (++n % INDEX_BLOCKS === 0) yield;
    }
    yield* index.loadSteps({ blocks, databases: this.store.databases }, INDEX_BLOCKS);
  }

  private titleDelta({ paths, index }: IndexState & { paths: TitlePaths }, keys: RecordKeyString[]): SearchDelta {
    const blocks = new Set<string>(), roots = new Set<string>(), databases: RecordKeyString[] = [];
    for (const key of keys) {
      const { kind, id } = parseKey(key);
      if (kind === "database") {
        databases.push(key);
        // Gleicher Ort: Die Wege ihrer Zeilen bleiben, neue Spalten arbeitet der Index selbst ein.
        const now = this.store.databases.get(id), old = index.databases.get(id);
        if (now && old && now.blockID === old.blockID) continue;
      } else {
        blocks.add(id);
        roots.add(id);
        const b = this.store.blocks.peek(id);
        // Wer am Gerüst endet, muss nur bei einem Wechsel der Zugehörigkeit weiterlaufen.
        const old = index.blocks.get(id);
        if (b && old && isSkeletonBlock(b) && isSkeletonBlock(old)) continue;
      }
      for (const root of paths.rootsByKey.get(key) ?? []) roots.add(root);
    }
    for (const id of roots) paths.update(id, blocks);
    const delta = searchDeltaFrom(this.store, { keys: databases, origin: "local" });
    for (const id of blocks) {
      const b = paths.block(id);
      if (b) delta.upserts.push({ kind: "block", data: b });
      else delta.deletions.push(keyOf("block", id));
    }
    return delta;
  }

  private startContent(): IndexState {
    if (!this.contentState) {
      const index = new SearchIndex();
      const steps = this.store.isPartial ? this.scanContent(index) : index.loadSteps(this.store, INDEX_BLOCKS);
      this.contentState = { index, steps, dirty: new Set() };
    }
    return this.contentState;
  }

  private *scanContent(index: SearchIndex): Work<void> {
    const blocks = new Map<string, Block>();
    yield* this.store.scanSteps([], b => blocks.set(b.id, b));
    yield* index.loadSteps({ blocks, databases: this.store.databases }, INDEX_BLOCKS);
  }

  contentStep(): boolean {
    const state = this.contentState;
    if (state && (!state.steps || !this.store.isPartial) && backlog(state)) this.dropContent();
    return this.advanceContent(this.startContent(), CHANGES_PER_STEP);
  }

  private advanceContent(state: IndexState, limit: number): boolean {
    try {
      return this.step(state, keys => searchDeltaFrom(this.store, { keys, origin: "local" }), limit);
    } catch (e) {
      if (state.steps) this.dropContent();
      throw e;
    }
  }

  private step(state: IndexState, delta: (keys: RecordKeyString[]) => SearchDelta, limit = CHANGES_PER_STEP): boolean {
    if (state.steps) {
      if (!state.steps.next().done) return false;
      state.steps = undefined;
    }
    if (state.dirty.size > 0) {
      const keys: RecordKeyString[] = [];
      for (const key of state.dirty) {
        keys.push(key);
        if (keys.length >= limit) break;
      }
      state.index.apply(delta(keys));
      for (const key of keys) state.dirty.delete(key);
    }
    return state.dirty.size === 0;
  }

  titles(): SearchIndex {
    while (!this.titleStep()) { /* weiter */ }
    return this.titleState!.index;
  }

  content(): SearchIndex {
    const state = this.startContent();
    while (!this.advanceContent(state, Infinity)) { /* weiter */ }
    return state.index;
  }

  dropContent(): void {
    this.contentState = undefined;
  }
}

/**
 * Wo eine Seite liegt (Titel der Seiten über ihr). Zeilen einer Pipeline haben keine Seite über sich: Dort steht der
 * Name der Pipeline, sonst sieht der Deal „Berger“ in Suche und @-Menü aus wie eine lose Seite neben der Firma „Berger“.
 */
export function placeOf(store: WorkspaceStore, id: string): string[] {
  const above = pageAncestors(store, id).map((x) => titleOf(store, x));
  if (above.length) return above;
  const parent = store.blocks.get(id)?.parent;
  const db = parent?.startsWith("d:") ? store.databases.get(parent.slice(2)) : undefined;
  return db ? [titleOf(store, db.blockID)] : above;
}

export function quickFindHits(store: WorkspaceStore, found: SearchHit[], query: string, skip: (id: string) => boolean, blocks: ReadonlyMap<string, Block> = store.blocks): QuickFindHit[] {
  const terms = fold(query.trim()).split(" ").filter(Boolean);
  return found.filter((h) => !skip(h.pageID)).map((h) => {
    const b = store.blocks.get(h.pageID);
    const path = placeOf(store, h.pageID);
    if (b?.parent === "w" && b.props?.teamspace) {
      const t = store.workspace.teamspaces?.find((x) => x.id === b.props?.teamspace);
      if (t) path.unshift(t.name);
    }
    const hit: QuickFindHit = {
      pageID: h.pageID,
      title: titleOf(store, h.pageID),
      path: path.join(" / "),
      kind: b?.type === "databasePage" ? "database" : b?.parent.startsWith("d:") ? "row" : "page",
    };
    const libraryType = libraryTypeFor(store, b);
    if (libraryType) hit.libraryType = libraryType;
    if (hit.kind === "row" && isTaskTracker(store.blocks.get(store.databases.get(b?.parent.slice(2) ?? "")?.blockID ?? ""))) hit.task = true;
    if (h.snippet) hit.snippet = h.snippet;
    if (h.approx) hit.approx = true;
    if (h.blockID && h.blockID !== h.pageID && blocks.has(h.blockID)) {
      const title = fold(hit.title);
      if (!terms.every((t) => title.includes(t))) hit.blockID = h.blockID;
    }
    return hit;
  });
}

type MentionRequests = { ids: number[]; pageID: string };

/**
 * Wartende Anfragen zu derselben Seite teilen sich den Durchlauf. Der laufende nimmt keine mehr an: Er sucht den Titel
 * vom Beginn, und wer jetzt fragt, hat die Seite vielleicht gerade umbenannt.
 */
export class UnlinkedQueue {
  private readonly waiting = new Map<string, MentionRequests>();
  private active: MentionRequests | undefined;

  constructor(private readonly cancel: (id: number) => void) {}

  add(pageID: string, id: number): void {
    const group = this.waiting.get(pageID) ?? { ids: [], pageID };
    group.ids.push(id);
    this.waiting.delete(pageID);
    this.waiting.set(pageID, group);
    if (this.waiting.size > 4) {
      const oldest = this.waiting.values().next().value!;
      this.waiting.delete(oldest.pageID);
      for (const id of oldest.ids) this.cancel(id);
    }
  }

  get waitingForScan(): boolean { return this.waiting.size > 0 && !this.active; }

  async scan<T>(run: (pageID: string) => Promise<T>, reply: (ids: number[], result: T) => void, fail: (ids: number[], error: unknown) => void): Promise<void> {
    const group = this.waiting.values().next().value;
    if (!group || this.active) return;
    this.waiting.delete(group.pageID);
    this.active = group;
    try {
      const result = await run(group.pageID);
      reply(group.ids, result);
    } catch (e) {
      fail(group.ids, e);
    } finally { this.active = undefined; }
  }

  stop(): void {
    for (const group of [...this.waiting.values(), ...(this.active ? [this.active] : [])]) {
      for (const id of group.ids.splice(0)) this.cancel(id);
    }
    this.waiting.clear();
  }
}
