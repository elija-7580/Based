// BSD-73: wann Seiten eine Version bekommen (Port von legacy/App/Shared/History/PageHistory.swift); die Ablage ist
// VersionHistory aus @based/core (git-artig, dedupliziert), im Worker auf history.sqlite (OPFS) bzw. im Speicher.
//
// * beim Öffnen einer Seite (der Stand vor deinen Änderungen ist immer da),
// * beim Bearbeiten: höchstens alle 10 Minuten und sobald du eine Minute pausierst, beim Schließen der Seite,
// * vor und nach dem Wiederherstellen, und bevor die Liste gezeigt wird.
//
// Nur lokale Änderungen zählen (Editor, Befehle, Undo/Redo); Sync-Änderungen erzeugen keine Versionen.
import {
  type Block,
  type RecordKeyString,
  type WireRecord,
  isPageLike,
  parseKey,
  restoreVersion,
  subtree,
  titleOf,
  versionBlocks,
  type HistoryStats,
  type HistoryVersion,
  type StoreChange,
  runAtOnce,
  type VersionHistory,
  type Work,
  type WorkspaceStore,
} from "@based/core";
import type { HistoryContent, HistoryList, HistoryRestoreResult } from "./protocol.js";

interface OpenedState { blocks: Block[]; title: string; at: number }

export interface PageHistoryOptions {
  /** Unix-Millisekunden (Tests: fest). */
  now?: () => number;
  idleMs?: number;
  maxMs?: number;
}

export class PageHistory {
  /** Seite → Zeit der letzten Änderung, die noch in keiner Version steht. */
  private dirty = new Map<string, number>();
  /** Seite → wann ihre letzte Version entstand (diese Sitzung). */
  private lastVersion = new Map<string, number>();
  /** Block → Seite (für gelöschte Blöcke, die keinen Elternverweis mehr haben). */
  private pageOf = new Map<string, string>();
  private readonly now: () => number;
  private readonly idleMs: number;
  private readonly maxMs: number;
  /** Letzter Fehler beim Speichern einer Version (wird in der Liste gezeigt, nie verschluckt). */
  lastError: string | undefined;

  constructor(readonly store: WorkspaceStore, readonly history: VersionHistory, opts: PageHistoryOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.idleMs = opts.idleMs ?? 60_000;
    this.maxMs = opts.maxMs ?? 10 * 60_000;
  }

  // MARK: Auslöser

  /** Nach jeder Transaktion des Stores. */
  onChange(change: StoreChange) {
    if (change.origin === "remote" || change.origin === "load") return;
    const t = this.now();
    for (const key of change.keys) {
      const { kind, id } = parseKey(key);
      if (kind !== "block") continue;
      const page = this.store.blocks.has(id) ? this.containingPage(id) : this.pageOf.get(id);
      if (page) {
        this.finishOpened(page);
        this.dirty.set(page, t);
      }
    }
  }

  private containingPage(id: string): string | undefined {
    // Eine Seite gehört zu ihrer Elternseite (dort ist sie ein Block wie ein Link) und hat ihren eigenen Verlauf.
    const b = this.store.blocks.get(id);
    if (!b) return undefined;
    const parent = b.parent.startsWith("b:") ? b.parent.slice(2) : undefined;
    let page: string | undefined;
    if (isPageLike(b)) {
      this.dirty.set(id, this.now());
      page = parent ? this.containingPage(parent) : undefined;
    } else page = this.store.containingPage(id);
    if (page) this.pageOf.set(id, page);
    return page;
  }

  /** Eine Seite wurde geöffnet: ihr aktueller Stand wird eine Version (ohne Änderung keine). */
  pageOpened(pageID: string) {
    if (this.hasOpenedVersion(pageID)) this.snapshot(pageID, "opened");
  }

  private hasOpenedVersion(pageID: string): boolean {
    const b = this.store.blocks.get(pageID);
    return b !== undefined && (b.type === "page" || b.parent.startsWith("d:"));
  }

  /** Geöffnete Seiten, deren Version noch entsteht. */
  private opened = new Map<string, Work<unknown>>();
  /** Stände geöffneter Seiten, deren Speichern scheiterte: Sie kommen in den Verlauf, bevor ein neuerer es tut. */
  private unsaved = new Map<string, OpenedState>();

  /**
   * Gleich wird gespeichert (`WorkspaceStore.beforeWrite`), auch was vom Server oder an `edit` vorbei kommt: Die Version
   * der geöffneten Seite, die das betrifft, muss vorher stehen. Sonst gäbe es den alten Stand nach einem Absturz nirgends.
   */
  beforeWrite(before: ReadonlyMap<string, WireRecord | undefined>) {
    if (this.opened.size === 0) return;
    const finish = (id: string) => {
      this.finishOpened(id);
      const page = this.pageOf.get(id);
      if (page) this.finishOpened(page);
    };
    for (const [key, old] of before) {
      const { kind, id } = parseKey(key as RecordKeyString);
      if (kind !== "block") continue;
      finish(id);
      const now = this.store.blocks.peek(id);
      for (const b of [old?.kind === "block" ? old.data : undefined, now]) if (b?.parent.startsWith("b:")) finish(b.parent.slice(2));
    }
  }

  /**
   * Wie `pageOpened`, ohne die Seite warten zu lassen: Der Stand wird hier festgehalten, gerechnet und gespeichert wird
   * mit `openedSteps` – spätestens vor der ersten Änderung an der Seite (`finishOpened`).
   */
  pageOpenedLater(pageID: string) {
    this.finishOpened(pageID);
    if (this.hasOpenedVersion(pageID)) this.opened.set(pageID, this.snapshotSteps(pageID, "opened"));
    this.opened.get(pageID)?.next();
  }

  /** Entsteht noch eine Version für eine geöffnete Seite? */
  get opening(): boolean {
    return this.opened.size > 0;
  }

  /** Was `pageOpenedLater` übrig ließ, in Stücken. */
  *openedSteps(): Work<void> {
    for (let next; (next = this.opened.entries().next().value); ) {
      const [pageID, work] = next;
      if (work.next().done && this.opened.get(pageID) === work) this.opened.delete(pageID);
      yield;
    }
  }

  /** Die Version einer eben geöffneten Seite (ohne Angabe: aller) jetzt fertigstellen. */
  finishOpened(pageID?: string) {
    for (const id of pageID === undefined ? [...this.opened.keys()] : [pageID]) {
      const work = this.opened.get(id);
      if (!work) continue;
      this.opened.delete(id);
      runAtOnce(work);
    }
  }

  /** Seite geschlossen: was noch fehlt, wird jetzt eine Version. */
  pageClosed(pageID: string) {
    if (this.dirty.has(pageID)) this.snapshot(pageID, "edit");
  }

  /**
   * Alle ~20 s: Seiten nach einer Minute Pause oder spätestens alle 10 Minuten. Höchstens `maxPerTick` Seiten auf
   * einmal (nach Massenänderungen wie einem Import blockiert der Worker sonst spürbar); der Rest folgt im nächsten Takt.
   */
  tick(maxPerTick = 25) {
    const t = this.now();
    let n = 0;
    for (const [page, edited] of [...this.dirty]) {
      if (n >= maxPerTick) break;
      const since = this.lastVersion.get(page) ?? 0;
      if (t - edited >= this.idleMs || t - since >= this.maxMs) {
        this.snapshot(page, "edit");
        n += 1;
      }
    }
  }

  /** Warten Seiten auf eine Version? (Sonst braucht es keinen Takt.) */
  get pending(): boolean {
    return this.dirty.size > 0;
  }

  /** Alles, was noch in keiner Version steht. */
  flush() {
    this.finishOpened();
    for (const page of [...this.dirty.keys()]) this.snapshot(page, "edit");
  }

  private snapshot(pageID: string, reason: string): HistoryVersion | null {
    this.finishOpened(pageID);
    return runAtOnce(this.snapshotSteps(pageID, reason));
  }

  /** Der Stand gilt ab dem ersten Schritt; danach darf sich die Seite ändern. */
  private *snapshotSteps(pageID: string, reason: string): Work<HistoryVersion | null> {
    this.dirty.delete(pageID);
    const blocks = versionBlocks(this.store, pageID);
    if (blocks.length === 0 || blocks[0]!.trashedAt !== undefined) return null;
    for (const b of blocks) this.pageOf.set(b.id, pageID);
    this.lastVersion.set(pageID, this.now());
    const state = { blocks, title: titleOf(this.store, pageID), at: this.now() / 1000 };
    yield;
    try {
      yield* this.saveOpened(pageID);
      const v = yield* this.history.recordSteps(pageID, state.blocks, state.title, reason, state.at);
      this.lastError = undefined;
      return v;
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e);
      this.dirty.set(pageID, this.now()); // später noch einmal versuchen
      if (reason === "opened" && !this.unsaved.has(pageID)) this.unsaved.set(pageID, state);
      return null;
    }
  }

  /** Den Stand vom Öffnen nachholen, wenn sein Speichern gescheitert war; wirft, wenn es wieder scheitert. */
  private *saveOpened(pageID: string): Work<void> {
    const s = this.unsaved.get(pageID);
    if (!s) return;
    yield* this.history.recordSteps(pageID, s.blocks, s.title, "opened", s.at);
    if (this.unsaved.get(pageID) === s) this.unsaved.delete(pageID);
  }

  // MARK: Lesen und Wiederherstellen

  list(pageID: string): HistoryList {
    this.finishOpened(pageID);
    if (this.dirty.has(pageID)) this.snapshot(pageID, "edit");
    const out: HistoryList = { versions: this.history.versions(pageID), stats: this.stats() };
    if (this.lastError) out.error = this.lastError;
    return out;
  }

  private stats(): HistoryStats | undefined {
    try {
      return this.history.stats();
    } catch {
      return undefined;
    }
  }

  private find(pageID: string, versionID: number): HistoryVersion {
    const v = this.history.versions(pageID).find((x) => x.id === versionID);
    if (!v) throw new Error("This version no longer exists.");
    return v;
  }

  content(pageID: string, versionID: number): HistoryContent {
    return this.history.blocksOf(this.find(pageID, versionID));
  }

  /**
   * Stellt eine Version als ein Undo-Schritt wieder her. Vorher wird die aktuelle Fassung eine Version („before
   * restore“), nichts geht verloren; scheitert das Speichern, wird nicht wiederhergestellt.
   */
  restore(pageID: string, versionID: number): HistoryRestoreResult {
    const v = this.find(pageID, versionID);
    const { blocks, missing } = this.history.blocksOf(v);
    if (missing.length) throw new Error(`This version is incomplete (${missing.length} missing ${missing.length === 1 ? "object" : "objects"}); nothing was changed.`);
    const title = () => titleOf(this.store, pageID);
    this.finishOpened(pageID);
    // wirft bei einem Schreibfehler: dann bleibt die Seite, wie sie ist
    runAtOnce(this.saveOpened(pageID));
    this.history.record(pageID, structuredClone(versionBlocks(this.store, pageID)), title(), "before restore", this.now() / 1000);
    this.dirty.delete(pageID);
    const r = restoreVersion(this.store, pageID, blocks);
    if (!r) throw new Error("This page can't be restored.");
    if (this.store.isReadOnly) throw new Error("read-only: " + (this.store.writeFailure?.message ?? ""));
    this.snapshot(pageID, "restored");
    return { restored: r.restored, removed: r.removed, copied: Object.keys(r.copied).length, trashed: r.trashed.length };
  }

  /** Diese Seiten und ihre Unterseiten (vor dem endgültigen Löschen fragen, danach `forget`). */
  pagesOf(ids: readonly string[]): string[] {
    const pages = new Set<string>();
    for (const id of ids) {
      pages.add(id);
      for (const d of subtree(this.store, id)) if (isPageLike(this.store.blocks.get(d))) pages.add(d);
    }
    return [...pages];
  }

  /** Endgültig gelöschte Seiten: Ihr Verlauf geht mit. Was es noch gibt (das Löschen ist gescheitert), behält ihn. */
  forget(ids: readonly string[]) {
    if (this.store.isReadOnly) return;
    const pages = new Set(ids.filter((id) => !this.store.blocks.has(id)));
    for (const p of pages) {
      this.dirty.delete(p);
      this.opened.get(p)?.return(undefined); // gibt frei, was die angefangene Version vor dem Aufräumen schützt
      this.opened.delete(p);
      this.unsaved.delete(p);
    }
    try {
      this.history.forgetAll(pages);
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e);
    }
  }

  /** Alte Versionen ausdünnen und unbenutzte Objekte wegräumen. */
  maintain(): { removed: number; swept: number } {
    return runAtOnce(this.maintainSteps());
  }

  *maintainSteps(): Work<{ removed: number; swept: number }> {
    try {
      const removed = this.history.prune(this.now() / 1000);
      yield;
      return { removed, swept: yield* this.history.collectGarbageSteps() };
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e);
      return { removed: 0, swept: 0 };
    }
  }
}
