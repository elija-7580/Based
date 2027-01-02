// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Offene Kommentare aus Notion (#900): läuft nach dem Seitenimport weiter, auch wenn der Dialog zu ist. Es sind kleine
// JSON-Antworten, deshalb ohne eigenen Worker; geschrieben wird im Store-Worker. Der Stand liegt lokal auf diesem Gerät.
import { NotionAPIError, NotionClient, runNotionComments, type NotionCommentScope, type NotionCommentsState, type NotionCommentsTarget, type NotionTransport } from "@based/core";
import type { StoreClient } from "./client.js";
import { ImportStateSlot, importStorage, type ImportStateStorage } from "./importState.js";
import { hybridImport, type HybridStatus } from "./notionHybridClient.js";
import { activeSlot, type Slot } from "../shell/localWorkspace.js";

export const COMMENTS_STATE_KEY = "based:notion-comments:v2";
const COMMENTS_OLD_KEY = "based:notion-comments:v1";
/** Gewünschter Umfang, solange der Seitenimport noch nicht fertig ist. */
const COMMENTS_WANTED_KEY = "based:notion-comments:scope";
const COMMENTS_OLD_WANTED_KEY = "based:notion-comments:wanted";

export interface CommentsStatus {
  /** `paused`: angehalten oder unterbrochen. `blocked`: Der Integration fehlt das Recht, Kommentare zu lesen. */
  k: "idle" | "running" | "paused" | "blocked" | "done" | "error";
  state?: NotionCommentsState;
  error?: unknown;
  /** Der Stand passte nicht aufs Gerät: Nach einem Neustart ginge es nicht weiter. */
  unsaved?: true;
}

export interface CommentsStart {
  client: StoreClient;
  token: string;
  transport: NotionTransport;
  baseURL?: string | undefined;
  requestsPerSecond?: number | undefined;
  /** Neu beginnen; ohne geht es beim gespeicherten Stand weiter. */
  begin?: { scope: NotionCommentScope; pageIDs?: readonly string[] } | undefined;
}

interface HybridSource { subscribe(fn: () => void): () => void; getStatus(): HybridStatus }

const isState = (s: unknown): s is NotionCommentsState => typeof s === "object" && s !== null && (s as NotionCommentsState).version === 1 && Array.isArray((s as NotionCommentsState).todo);

export class NotionCommentsManager {
  private listeners = new Set<() => void>();
  private abort: AbortController | undefined;
  private waiting: (() => void) | undefined;
  private current: Promise<void> | undefined;
  private status: CommentsStatus;

  private readonly stored: ImportStateSlot;
  private readonly storedWish: ImportStateSlot;

  constructor(storage: () => ImportStateStorage | undefined = importStorage, private readonly hybrid: HybridSource = hybridImport, slot: Slot = activeSlot) {
    this.stored = new ImportStateSlot(storage, COMMENTS_STATE_KEY, COMMENTS_OLD_KEY, slot);
    this.storedWish = new ImportStateSlot(storage, COMMENTS_WANTED_KEY, COMMENTS_OLD_WANTED_KEY, slot);
    // Nach einem Neustart: Was nicht fertig wurde, wartet auf „Continue“.
    const state = this.saved();
    this.status = state && state.phase !== "done" ? { k: state.phase === "blocked" ? "blocked" : "paused", state } : { k: "idle" };
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getStatus = () => this.status;
  private set(next: CommentsStatus) { this.status = next; for (const fn of [...this.listeners]) fn(); }

  private saved(): NotionCommentsState | undefined {
    try {
      const raw = this.stored.read(), s: unknown = raw ? JSON.parse(raw) : undefined;
      return isState(s) ? s : undefined;
    } catch { return undefined; }
  }

  get wanted(): NotionCommentScope | undefined {
    const w = this.storedWish.read();
    return w === "pages" || w === "blocks" ? w : undefined;
  }
  want(scope: NotionCommentScope | undefined) {
    if (!scope) { this.storedWish.clear(); return; }
    this.storedWish.write(scope); // ohne Ablage gilt die Wahl nur in diesem Dialog
  }

  /** Beginnen, sobald der laufende Hybridimport ganz fertig ist. Hält er an, bleibt der Wunsch für „Continue“ gemerkt. */
  afterHybrid(s: CommentsStart): void {
    this.waiting?.();
    const stop = this.hybrid.subscribe(() => {
      const k = this.hybrid.getStatus().k;
      if (k === "running" || k === "stopping") return;
      stop();
      this.waiting = undefined;
      if (k === "done") void this.start(s);
    });
    this.waiting = stop;
  }

  /** Läuft schon etwas, hält ein neuer Import es an und nimmt die offenen Seiten mit. */
  async start(s: CommentsStart): Promise<void> {
    if (this.current && !s.begin) return this.current;
    while (this.current) { this.abort?.abort(); await this.current; }
    this.current = this.run(s);
    try { await this.current; } finally { this.current = undefined; }
  }

  private async run(s: CommentsStart): Promise<void> {
    const abort = new AbortController();
    this.abort = abort;
    const before = this.status.state ?? this.saved(), open = before && before.phase !== "done" ? before : undefined;
    const begin = s.begin ? { ...s.begin, scope: open?.scope === "blocks" ? "blocks" as const : s.begin.scope } : undefined;
    this.set({ k: "running", ...(before && !begin ? { state: before } : {}) });
    let lost: Pick<CommentsStatus, "unsaved"> = {};
    const store = <T,>(call: Parameters<typeof commentsAction>[0]) => s.client.agents<T>(commentsAction(call));
    const target: NotionCommentsTarget = {
      pages: async (ids) => {
        const found = await store<{ pageIDs: string[]; rows: number; missing?: string[] }>({ k: "pages", ...(ids ? { ids } : {}) });
        const gone = new Set(found.missing);
        return { ...found, pageIDs: [...new Set([...(open?.todo ?? []), ...found.pageIDs])].filter((id) => !gone.has(id)) };
      },
      page: (id, withBlocks) => store({ k: "page", id, withBlocks }),
      write: (pageID, comments) => store({ k: "write", pageID, comments }),
      load: () => Promise.resolve(before ?? this.saved()),
      save: (state) => {
        lost = this.stored.write(JSON.stringify(state)) ? {} : { unsaved: true };
        this.set({ k: "running", state, ...lost });
        return Promise.resolve();
      },
    };
    try {
      const client = new NotionClient(s.token, s.transport, { signal: abort.signal, ...(s.baseURL ? { baseURL: s.baseURL } : {}), ...(s.baseURL && s.requestsPerSecond !== undefined ? { requestsPerSecond: s.requestsPerSecond } : {}) });
      const state = await runNotionComments(client, target, { start: begin });
      if (state.phase === "done") this.want(undefined);
      this.set({ k: state.phase === "blocked" ? "blocked" : "done", state, ...lost });
    } catch (error) {
      const state = this.status.state, kept = state ? { state, ...lost } : {};
      this.set(abort.signal.aborted || (error instanceof NotionAPIError && error.kind === "cancelled") ? { k: "paused", ...kept } : { k: "error", error, ...kept });
    } finally { if (this.abort === abort) this.abort = undefined; }
  }

  /** Anhalten; fertige Seiten bleiben fertig. */
  pause() { this.abort?.abort(); }

  /** Den Hinweis wegklicken und einen offenen Rest verwerfen. Übernommene Kommentare bleiben. */
  dismiss() {
    if (this.status.k === "running") return;
    this.stored.clear();
    this.want(undefined);
    this.set({ k: "idle" });
  }
}

type CommentsCall = { k: "pages"; ids?: readonly string[] } | { k: "page"; id: string; withBlocks: boolean } | { k: "write"; pageID: string; comments: Parameters<NotionCommentsTarget["write"]>[1] };
const commentsAction = (call: CommentsCall) => ({ op: "notionComments" as const, call });

export const notionComments = new NotionCommentsManager();
