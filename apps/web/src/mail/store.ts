// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail in der App (Elija 11.12.2026): ein Speicher über der `MailApi` des Based-Servers. Er hält, was die Oberfläche
// zeigt – Konten, Ordner, Auswahl, die Liste der Unterhaltungen, die offene Unterhaltung, Entwürfe dieser Sitzung –
// und nichts davon dauerhaft: Mails liegen auf dem Server, nie im Workspace. Änderungen (gelesen, markiert, Archiv,
// Papierkorb) gelten sofort und werden zurückgenommen, wenn der Server sie ablehnt. Neues kommt über den Long-Poll
// `wait`. Die Seitenleiste (MailSidebar) und der Bildschirm (MailScreen) lesen beide nur diesen Speicher.
import type { ToolHost } from "@based/brain";
import { formatAddress, httpMailApi, mailAttachmentPath, mailToolHost, MailError, replyDraft, type MailAccount, type MailAccountInput, type MailAccountPatch, type MailApi, type MailEvent, type MailFolder, type MailMessage, type MailSendInput, type MailThread, type MailThreadQuery, type MailThreadSummary } from "@based/brain/mail";
import { localServer } from "../desktop/localServer.js";
import { syncConfig } from "../shell/storage.js";

export type MailAvailability = "loading" | "ready" | "no-server" | "server-too-old";
/** Ansicht der Liste: eine Rolle, „flagged“ (markierte im Posteingang) oder der IMAP-Pfad eines anderen Ordners. */
export type MailView = string;
export interface MailSelection {
  /** Ohne: alle Konten („All inboxes“). */
  accountId?: string | undefined;
  view: MailView;
  unreadOnly: boolean;
  q: string;
}
export type ComposeMode = "new" | "reply" | "replyAll" | "forward";
/** Ein angefangener Text. Adressen als Text, wie getippt; geprüft wird erst beim Senden. */
export interface MailDraft {
  mode: ComposeMode;
  accountId: string;
  to: string;
  cc: string;
  bcc: string;
  showCc: boolean;
  subject: string;
  text: string;
  /** Kennung der Nachricht, auf die geantwortet wird. */
  replyTo?: string | undefined;
  /** Vorbereiteter Text (Zitat, Weiterleitungsblock): solange `text` so aussieht, ist nichts geschrieben. */
  initial: string;
  /** Signatur des Absenderkontos anhängen; fehlt die Angabe, gilt „ja“. */
  signature?: boolean | undefined;
}
export interface MailToast { id: number; text: string; kind: "info" | "error"; undo?: boolean }
export type AccountDialog = { mode: "add" } | { mode: "edit"; id: string };

export interface MailState {
  availability: MailAvailability;
  /** Mac-App: der lokale Server ist aus und lässt sich hier einschalten. */
  localOff: boolean;
  serverStarting: boolean;
  /** Konten oder Liste ließen sich nicht laden (Server nicht erreichbar). */
  error?: string | undefined;
  accounts: MailAccount[];
  folders: MailFolder[];
  selection: MailSelection;
  threads: MailThreadSummary[];
  more: boolean;
  /** Der Server antwortet gerade nicht; gezeigt wird der letzte Stand. */
  offline: boolean;
  /** Die Liste wird zum ersten Mal für diese Auswahl geholt (Platzhalter zeigen). */
  listLoading: boolean;
  loadingMore: boolean;
  /** Zeile mit dem Tastatur-Zeiger. */
  cursor?: string | undefined;
  /** Mehrfachauswahl (x, ⌘-Klick, ⇧-Klick): Sammelaktionen wirken auf diese Unterhaltungen. */
  picked?: readonly string[] | undefined;
  openId?: string | undefined;
  open?: MailThread | undefined;
  openLoading: boolean;
  openError?: string | undefined;
  /** Nachrichten, deren Bilder aus dem Netz geladen werden dürfen. */
  images: ReadonlySet<string>;
  /** Entwürfe dieser Sitzung: je Unterhaltung, „new“ für eine neue Mail. */
  drafts: Readonly<Record<string, MailDraft>>;
  /** Welcher Entwurf gerade offen ist (Schlüssel in `drafts`). */
  composing?: string | undefined;
  sending: boolean;
  sendError?: string | undefined;
  toast?: MailToast | undefined;
  /** Laufende, noch nicht bestätigte Änderungen. */
  pending: number;
  accountDialog?: AccountDialog | undefined;
  /** Konto, dessen Signatur gerade bearbeitet wird. */
  signatureDialog?: string | undefined;
}

export const NEW_DRAFT = "new";
export const PAGE_SIZE = 50;
const BACKOFF_MS = [1000, 2000, 5000, 15_000, 30_000, 60_000];
const WAIT_SECONDS = 25;

type TestHook = { __based?: { mailApi?: MailApi; mailDownload?: (messageId: string, attachmentId: string) => Promise<Blob> } };
type Server = { url: string; token: string };

/**
 * Welcher Server Mail- und Kalenderkonten hält: der eingestellte Sync-Server, sonst der lokale Server der Mac-App.
 * Vorher galt der lokale zuerst; dann landeten Konten in der Mac-App auf dem Mac, obwohl sie mit dem eigenen Server
 * synchronisiert, und Agenten auf dem Server sahen sie nie (Befund 12.12.2026).
 */
export function pickServer(sync: Server | undefined, local: Server | undefined): Server | undefined {
  const s = sync?.url ? sync : local;
  return s?.url ? { url: s.url, token: s.token } : undefined;
}

export async function serverAccess(): Promise<Server | undefined> {
  const sync = syncConfig.get();
  if (sync?.url) return pickServer(sync, undefined);
  return pickServer(undefined, await localServer().syncConfig().catch(() => undefined));
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isAbort = (e: unknown) => e instanceof Error && e.name === "AbortError";
/** HTTP-Status und betroffenes Feld eines Fehlers der Schnittstelle (auch von einer Attrappe ohne die Klasse `MailError`). */
export const errorStatus = (e: unknown): number | undefined => { const v = (e as { status?: unknown } | null)?.status; return typeof v === "number" ? v : undefined; };
export const errorField = (e: unknown): MailError["field"] => { const v = (e as { field?: unknown } | null)?.field; return v === "email" || v === "user" || v === "password" || v === "imap" || v === "smtp" ? v : undefined; };

/** Was die Liste beim Server fragt. „flagged“ sind die markierten im Posteingang. */
export function queryFor(sel: MailSelection): MailThreadQuery {
  return {
    ...(sel.accountId ? { accountId: sel.accountId } : {}),
    folder: sel.view === "flagged" ? "inbox" : sel.view,
    ...(sel.view === "flagged" ? { flagged: true } : {}),
    ...(sel.unreadOnly ? { unread: true } : {}),
    ...(sel.q.trim() ? { q: sel.q.trim() } : {}),
  };
}

/** Ordner, aus dem die Liste stammt – dorthin führt „Undo“ zurück. */
const originOf = (sel: MailSelection) => (sel.view === "flagged" ? "inbox" : sel.view);

export interface MailStoreOptions {
  /** Feste Schnittstelle (Tests). Sonst: Test-Haken `__based.mailApi`, lokaler Server der Mac-App, eingestellter Server. */
  api?: MailApi | undefined;
  /** Wartezeit zwischen Versuchen (Tests: sofort). */
  sleep?: ((ms: number, signal: AbortSignal) => Promise<void>) | undefined;
  hidden?: (() => boolean) | undefined;
  onVisibility?: ((fn: () => void) => () => void) | undefined;
}

const defaultSleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const t = setTimeout(done, ms);
  function done() { clearTimeout(t); signal.removeEventListener("abort", done); resolve(); }
  signal.addEventListener("abort", done);
});

interface Overlay { unread?: boolean; flagged?: boolean; removed?: boolean }

export class MailStore {
  private state: MailState = {
    availability: "loading", localOff: false, serverStarting: false, accounts: [], folders: [],
    selection: { view: "inbox", unreadOnly: false, q: "" }, threads: [], more: false, offline: false, listLoading: false, loadingMore: false,
    openLoading: false, images: new Set(), drafts: {}, sending: false, pending: 0,
  };
  private listeners = new Set<() => void>();
  private eventListeners = new Set<(e: MailEvent) => void>();
  private api: MailApi | undefined;
  private server: Server | undefined;
  private starting: Promise<void> | undefined;
  /** Stand vom Server ohne die laufenden Änderungen; `state.threads` ist dieser Stand plus `overlay`. */
  private serverThreads: MailThreadSummary[] = [];
  private overlay = new Map<string, Overlay>();
  private listRun = 0;
  private openRun = 0;
  private toastSeq = 0;
  private undoAction: (() => Promise<void>) | undefined;
  private holders = 0;
  private loop: AbortController | undefined;
  private unwatchLocal: (() => void) | undefined;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly opts: MailStoreOptions = {}) {}

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  serverURL = () => this.server?.url;
  getState = (): MailState => this.state;

  private set(patch: Partial<MailState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  // MARK: Server finden

  /** Schnittstelle zum Server finden und Konten, Ordner und Liste laden. Mehrfach aufrufbar; `force` fängt neu an. */
  init(force = false): Promise<void> {
    if (force) { this.starting = undefined; this.api = undefined; }
    return (this.starting ??= this.resolve());
  }

  private async resolve(): Promise<void> {
    const hook = (globalThis as TestHook).__based?.mailApi;
    this.server = undefined;
    if (this.opts.api) this.api = this.opts.api;
    else if (hook) this.api = hook;
    else {
      this.watchLocal();
      this.server = await serverAccess();
      this.api = this.server ? httpMailApi(this.server) : undefined;
    }
    if (!this.api) {
      // Außerhalb der Mac-App meldet der lokale Server „unavailable“; dort hilft nur ein eingestellter Server.
      const local = localServer().getState();
      this.starting = undefined; // beim nächsten Aufruf neu suchen (Server inzwischen eingestellt?)
      this.set({ availability: "no-server", localOff: local.status !== "unavailable", serverStarting: local.status === "starting", error: local.status === "failed" ? local.error : undefined });
      return;
    }
    this.set({ availability: this.state.availability === "ready" ? "ready" : "loading", localOff: false, serverStarting: false, error: undefined });
    try {
      const accounts = await this.api.accounts();
      this.set({ availability: "ready", accounts });
    } catch (e) {
      this.starting = undefined;
      if (errorStatus(e) === 404) this.set({ availability: "server-too-old", error: undefined });
      else this.set({ availability: "ready", error: message(e) });
      return;
    }
    if (this.state.accounts.length) await Promise.all([this.loadFolders(), this.loadList()]);
    this.runLoop();
  }

  /** Mac-App: sobald der lokale Server läuft (oder stoppt), neu suchen. */
  private watchLocal() {
    if (this.unwatchLocal) return;
    let last = localServer().getState().status;
    this.unwatchLocal = localServer().subscribe(() => {
      const now = localServer().getState().status;
      if (now === last) return;
      last = now;
      if (now === "running" || this.state.availability === "no-server") void this.init(true);
    });
  }

  /** Mac-App: den lokalen Server einschalten (bleibt eingeschaltet) und dann weitermachen. */
  async startServer(): Promise<void> {
    this.set({ serverStarting: true, error: undefined });
    try {
      await localServer().setEnabled(true);
    } catch (e) {
      this.set({ serverStarting: false, error: message(e) });
      return;
    }
    // Der Server meldet sich über `watchLocal`, sobald er läuft; scheitert der Start, steht der Grund im Zustand.
    await this.init(true);
  }

  /** Die Schnittstelle für anderen Code (Werkzeuge, Routinen); `undefined` ohne Server. */
  async mailApi(): Promise<MailApi | undefined> {
    await this.init();
    return this.api;
  }

  /**
   * Vor einem Turn von Chat oder Agent: kurz auf den Server warten (höchstens `ms`), damit die Mail-Werkzeuge dabei
   * sind. Ohne Server oder bei langsamer Antwort geht der Turn ohne sie weiter.
   */
  async ready(ms = 2000): Promise<void> {
    await Promise.race([this.init().catch(() => undefined), new Promise<void>((r) => setTimeout(r, ms))]);
  }

  /** Werkzeuge `mail_list` … `mail_send` für Chat und Agenten – nur, wenn ein Konto verbunden ist. */
  tools(): ToolHost | undefined {
    return this.api && this.state.accounts.length ? mailToolHost(this.api) : undefined;
  }

  // MARK: Laden

  private async loadAccounts() {
    if (!this.api) return;
    try { this.set({ accounts: await this.api.accounts() }); } catch { /* der alte Stand bleibt stehen */ }
  }

  private async loadFolders() {
    if (!this.api) return;
    try { this.set({ folders: await this.api.folders() }); } catch { /* der alte Stand bleibt stehen */ }
  }

  private publishThreads(patch: Partial<MailState> = {}) {
    const threads = this.serverThreads.flatMap((t) => {
      const o = this.overlay.get(t.id);
      if (!o) return [t];
      if (o.removed) return [];
      return [{ ...t, ...(o.unread !== undefined ? { unread: o.unread } : {}), ...(o.flagged !== undefined ? { flagged: o.flagged } : {}) }];
    });
    const cursor = patch.cursor ?? this.state.cursor;
    const picked = (patch.picked ?? this.state.picked)?.filter((id) => threads.some((t) => t.id === id));
    this.set({ ...patch, threads, cursor: cursor && threads.some((t) => t.id === cursor) ? cursor : undefined, picked: picked?.length ? picked : undefined });
  }

  /** Liste für die Auswahl holen. `quiet`: im Hintergrund auffrischen (kein Platzhalter, Geblättertes bleibt). */
  private async loadList(quiet = false): Promise<void> {
    if (!this.api) return;
    const run = ++this.listRun;
    // A superseded page request cannot clear its own flag after the generation changes.
    if (this.state.loadingMore) this.set({ loadingMore: false });
    if (!quiet) { this.serverThreads = []; this.publishThreads({ listLoading: true, more: false, error: undefined }); }
    try {
      const page = await this.api.threads({ ...queryFor(this.state.selection), limit: PAGE_SIZE });
      if (run !== this.listRun) return;
      if (quiet && this.serverThreads.length > page.threads.length && page.more) {
        // Weiter unten Geladenes behalten: alles, was älter ist als die frische erste Seite.
        const ids = new Set(page.threads.map((t) => t.id));
        const oldest = page.threads.at(-1);
        this.serverThreads = [...page.threads, ...this.serverThreads.filter((t) => oldest && (t.date < oldest.date || (t.date === oldest.date && t.id > oldest.id)) && !ids.has(t.id))];
        this.publishThreads({ listLoading: false, error: undefined });
      } else {
        this.serverThreads = page.threads;
        this.publishThreads({ listLoading: false, more: page.more, error: undefined });
      }
    } catch (e) {
      if (run !== this.listRun) return;
      // Im Hintergrund bleibt die Liste stehen; der Long-Poll versucht es wieder.
      if (quiet) return;
      this.publishThreads({ listLoading: false, error: message(e) });
    }
  }

  async loadMore(): Promise<void> {
    const s = this.state;
    const last = this.serverThreads[this.serverThreads.length - 1];
    if (!this.api || !s.more || s.loadingMore || s.listLoading || !last) return;
    const run = this.listRun;
    this.set({ loadingMore: true });
    try {
      const page = await this.api.threads({ ...queryFor(s.selection), before: last.date, beforeId: last.id, limit: PAGE_SIZE });
      if (run !== this.listRun) return;
      const have = new Set(this.serverThreads.map((t) => t.id));
      this.serverThreads = [...this.serverThreads, ...page.threads.filter((t) => !have.has(t.id))];
      this.publishThreads({ loadingMore: false, more: page.more });
    } catch (e) {
      if (run !== this.listRun) return;
      this.set({ loadingMore: false });
      this.toast(`More conversations could not be loaded. ${message(e)}`, "error");
    }
  }

  /** Alles neu holen (Knopf „Try again“, nach einer Änderung an den Konten). */
  async refresh(): Promise<void> {
    if (!this.api) return this.init(true);
    if (this.state.error) this.set({ listLoading: true, error: undefined });
    await this.loadAccounts();
    await Promise.all([this.loadFolders(), this.loadList(this.serverThreads.length > 0), this.reloadOpen()]);
  }

  private async reloadOpen() {
    const id = this.state.openId;
    if (!this.api || !id || this.state.openLoading) return;
    const run = this.openRun;
    try {
      const thread = await this.api.thread(id);
      if (run === this.openRun && this.state.openId === id) this.set({ open: this.withOverlay(thread) });
    } catch { /* die offene Unterhaltung bleibt, wie sie ist */ }
  }

  private withOverlay(thread: MailThread): MailThread {
    const o = this.overlay.get(thread.id);
    if (!o || (o.unread === undefined && o.flagged === undefined)) return thread;
    const flags = { ...(o.unread !== undefined ? { unread: o.unread } : {}), ...(o.flagged !== undefined ? { flagged: o.flagged } : {}) };
    return { ...thread, ...flags, messages: thread.messages.map((m) => ({ ...m, ...flags })) };
  }

  // MARK: Auswahl

  select(patch: Partial<MailSelection>) {
    const selection = { ...this.state.selection, ...patch };
    // Ein anderer Ordner oder ein anderes Konto: Suche und offene Unterhaltung gehören zur alten Liste.
    const moved = selection.view !== this.state.selection.view || selection.accountId !== this.state.selection.accountId;
    if (moved && patch.q === undefined) selection.q = "";
    this.openRun++;
    this.set({ selection, picked: undefined, ...(moved ? { openId: undefined, open: undefined, openLoading: false, openError: undefined, composing: undefined, cursor: undefined } : {}) });
    void this.loadList();
  }

  /** Suche: die Eingabe steht sofort im Feld, gefragt wird kurz danach. */
  search(q: string) {
    this.set({ selection: { ...this.state.selection, q } });
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.loadList(), 200);
  }

  /** Eine Unterhaltung in die Mehrfachauswahl nehmen oder wieder heraus. */
  togglePick(id: string) {
    const now = this.state.picked ?? [];
    const picked = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
    this.set({ picked: picked.length ? picked : undefined });
  }

  /** Von der zuletzt gewählten Zeile (oder dem Zeiger) bis `id` alles auswählen (⇧-Klick, ⇧J/⇧K). */
  pickRange(id: string) {
    const { threads, picked = [], cursor } = this.state;
    const from = threads.findIndex((t) => t.id === (picked[picked.length - 1] ?? cursor));
    const to = threads.findIndex((t) => t.id === id);
    if (to < 0) return;
    const [a, b] = from < 0 ? [to, to] : from < to ? [from, to] : [to, from];
    const range = threads.slice(a, b + 1).map((t) => t.id).filter((x) => !picked.includes(x));
    // Die angeklickte Zeile kommt zuletzt: der nächste ⇧-Klick setzt dort an.
    this.set({ picked: [...picked, ...range.filter((x) => x !== id), id].filter((x, i, all) => all.indexOf(x) === i) });
  }

  clearPicks() { if (this.state.picked) this.set({ picked: undefined }); }

  setCursor(id: string | undefined) {
    if (id !== this.state.cursor) this.set({ cursor: id });
  }

  /** Zeiger um eine Zeile bewegen; am Ende der Liste wird nachgeladen. Gibt die neue Zeile zurück. */
  moveCursor(delta: 1 | -1): string | undefined {
    const { threads, cursor, openId } = this.state;
    if (!threads.length) return undefined;
    const at = threads.findIndex((t) => t.id === (cursor ?? openId));
    const next = at < 0 ? (delta > 0 ? 0 : threads.length - 1) : Math.min(threads.length - 1, Math.max(0, at + delta));
    if (next >= threads.length - 3) void this.loadMore();
    const id = threads[next]!.id;
    this.setCursor(id);
    return id;
  }

  showAccountDialog(d: AccountDialog | undefined) { this.set({ accountDialog: d }); }
  showSignatureDialog(accountId: string | undefined) { this.set({ signatureDialog: accountId }); }

  // MARK: Unterhaltung

  /** Unterhaltung öffnen; sie gilt damit als gelesen. */
  async open(id: string): Promise<void> {
    if (!this.api) return;
    const run = ++this.openRun;
    const keep = this.state.open?.id === id ? this.state.open : undefined;
    this.set({ openId: id, cursor: id, open: keep, openLoading: !keep, openError: undefined, composing: this.state.drafts[id] ? id : undefined, sendError: undefined });
    try {
      const thread = await this.api.thread(id);
      if (run !== this.openRun) return;
      this.set({ open: this.withOverlay(thread), openLoading: false });
      if (thread.messages.some((m) => m.unread)) void this.setUnread(id, false);
    } catch (e) {
      if (run !== this.openRun) return;
      this.set({ openLoading: false, openError: message(e) });
    }
  }

  close() {
    this.openRun++;
    this.set({ openId: undefined, open: undefined, openLoading: false, openError: undefined, composing: undefined, sendError: undefined });
  }

  allowImages(messageId: string) { this.set({ images: new Set([...this.state.images, messageId]) }); }

  private summary(id: string): MailThreadSummary | undefined {
    return this.serverThreads.find((t) => t.id === id) ?? (this.state.open?.id === id ? this.state.open : undefined);
  }

  /** Nachrichten, auf die eine Änderung wirkt: alle der offenen Unterhaltung, sonst die aus der Liste. */
  private messageIds(id: string): string[] {
    const open = this.state.open;
    if (open?.id === id && open.messages.length) return open.messages.map((m) => m.id);
    return [...(this.summary(id)?.messageIds ?? [])];
  }

  private patchOverlay(id: string, patch: Overlay): () => void {
    const before = this.overlay.get(id);
    this.overlay.set(id, { ...before, ...patch });
    return () => { if (before) this.overlay.set(id, before); else this.overlay.delete(id); };
  }

  /** Zähler der Ordner und Konten sofort mitziehen (nur Posteingang zählt im Konto). */
  private bumpUnread(t: MailThreadSummary, delta: number) {
    const view = originOf(this.state.selection);
    const folders = this.state.folders.map((f) => (f.accountId === t.accountId && (f.role === view || f.path === view) ? { ...f, unread: Math.max(0, f.unread + delta) } : f));
    const accounts = view === "inbox" ? this.state.accounts.map((a) => (a.id === t.accountId ? { ...a, unread: Math.max(0, a.unread + delta) } : a)) : this.state.accounts;
    return { folders, accounts };
  }

  private async optimistic(id: string, patch: Overlay, call: (api: MailApi, ids: string[]) => Promise<void>, failed: string, extra: Partial<MailState> = {}): Promise<boolean> {
    const api = this.api;
    const ids = this.messageIds(id);
    if (!api || !ids.length) return false;
    const before = { folders: this.state.folders, accounts: this.state.accounts, open: this.state.open };
    const rollback = this.patchOverlay(id, patch);
    const open = this.state.open?.id === id ? this.withOverlay(this.state.open) : this.state.open;
    this.publishThreads({ ...extra, open, pending: this.state.pending + 1 });
    try {
      await call(api, ids);
      // Der Server kennt die Änderung jetzt: den eigenen Stand angleichen, die Überlagerung fällt weg.
      this.serverThreads = this.serverThreads.flatMap((t) => (t.id !== id ? [t] : patch.removed ? [] : [{ ...t, ...patch }]));
      this.overlay.delete(id);
      this.publishThreads({ pending: this.state.pending - 1 });
      return true;
    } catch (e) {
      rollback();
      const still = this.state.open?.id === id;
      this.publishThreads({ pending: this.state.pending - 1, folders: before.folders, accounts: before.accounts, ...(still ? { open: before.open } : {}) });
      this.toast(`${failed} ${message(e)}`, "error");
      return false;
    }
  }

  setUnread(id: string, unread: boolean): Promise<boolean> {
    const t = this.summary(id);
    if (!t) return Promise.resolve(false);
    const was = this.overlay.get(id)?.unread ?? t.unread;
    return this.optimistic(id, { unread }, (api, ids) => api.setFlags(ids, { unread }), unread ? "Could not mark as unread." : "Could not mark as read.", was === unread ? {} : this.bumpUnread(t, unread ? 1 : -1));
  }

  toggleUnread(id: string) {
    const t = this.state.threads.find((x) => x.id === id) ?? this.state.open;
    return t ? this.setUnread(id, !t.unread) : Promise.resolve(false);
  }

  toggleFlag(id: string) {
    const t = this.state.threads.find((x) => x.id === id) ?? this.state.open;
    if (!t) return Promise.resolve(false);
    const flagged = !t.flagged;
    return this.optimistic(id, { flagged }, (api, ids) => api.setFlags(ids, { flagged }), flagged ? "Could not flag the conversation." : "Could not remove the flag.");
  }

  archive(id: string) { return this.move(id, "archive", "Archived"); }
  trash(id: string) { return this.move(id, "trash", "Moved to Trash"); }

  /**
   * Unterhaltung verschieben: sie verschwindet sofort aus der Liste, der Zeiger geht zur nächsten. Der Hinweis bietet
   * „Undo“ an – das verschiebt zurück in den Ordner, aus dem die Liste stammt.
   */
  async move(id: string, to: string, done: string): Promise<boolean> {
    const back = await this.moveOne(id, to);
    if (!back) return false;
    this.undoAction = () => back(false);
    this.toast(done, "info", true);
    void this.loadFolders();
    return true;
  }

  /**
   * Mehrere Unterhaltungen auf einmal verschieben (Mehrfachauswahl): ein Hinweis für alle, ein „Undo“ legt alle
   * zurück. Gibt zurück, wie viele verschoben wurden.
   */
  async moveMany(ids: readonly string[], to: string, done: (n: number) => string): Promise<number> {
    if (ids.length === 1) return (await this.move(ids[0]!, to, done(1))) ? 1 : 0;
    const backs = (await Promise.all(ids.map((id) => this.moveOne(id, to)))).filter((b): b is (quiet: boolean) => Promise<void> => !!b);
    if (!backs.length) return 0;
    this.undoAction = async () => {
      await Promise.all(backs.map((b) => b(true)));
      this.toast(backs.length === 1 ? "Moved back" : `Moved ${backs.length} back`, "info");
      await Promise.all([this.loadList(true), this.loadFolders(), this.loadAccounts()]);
    };
    this.toast(done(backs.length), "info", true);
    void this.loadFolders();
    return backs.length;
  }

  /** Mehrere als gelesen oder ungelesen markieren. */
  async setUnreadMany(ids: readonly string[], unread: boolean): Promise<void> {
    await Promise.all(ids.map((id) => this.setUnread(id, unread)));
  }

  /** Mehrere markieren oder die Markierung entfernen. */
  async setFlaggedMany(ids: readonly string[], flagged: boolean): Promise<void> {
    await Promise.all(ids.map((id) => {
      const t = this.state.threads.find((x) => x.id === id);
      if (!t || t.flagged === flagged) return Promise.resolve(false);
      return this.optimistic(id, { flagged }, (api, mids) => api.setFlags(mids, { flagged }), flagged ? "Could not flag the conversation." : "Could not remove the flag.");
    }));
  }

  /** Eine Unterhaltung verschieben, ohne Hinweis; gibt den Rückweg zurück (oder nichts, wenn es scheiterte). */
  private async moveOne(id: string, to: string): Promise<((quiet: boolean) => Promise<void>) | undefined> {
    const t = this.summary(id);
    const origin = originOf(this.state.selection);
    if (!t || to === origin) return undefined;
    const at = this.state.threads.findIndex((x) => x.id === id);
    const next = this.state.threads[at + 1] ?? this.state.threads[at - 1];
    const wasOpen = this.state.openId === id;
    const moved = this.messageIds(id);
    if (wasOpen) this.openRun++;
    const ok = await this.optimistic(id, { removed: true }, (api, ids) => api.move(ids, to), "Could not move the conversation.", {
      ...(t.unread ? this.bumpUnread(t, -1) : {}),
      ...(wasOpen ? { openId: undefined, open: undefined, openLoading: false, composing: undefined } : {}),
      cursor: next?.id,
    });
    return ok ? (quiet) => this.moveBack(t, moved, to, origin, quiet) : undefined;
  }

  /** Nach dem Verschieben haben die Nachrichten neue Kennungen: die Unterhaltung holen und die im Zielordner zurücklegen. */
  private async moveBack(t: MailThreadSummary, oldIds: string[], to: string, origin: string, quiet = false) {
    const api = this.api;
    if (!api) return;
    try {
      const target = this.state.folders.find((f) => f.accountId === t.accountId && (f.role === to || f.path === to))?.path;
      let ids = oldIds;
      const now = await api.thread(t.id).catch(() => undefined);
      if (now) {
        const there = now.messages.filter((m) => (target ? m.folder === target : !oldIds.includes(m.id) || m.folder === to));
        if (there.length) ids = there.map((m) => m.id);
      }
      await api.move(ids, origin);
      if (quiet) return;
      this.toast("Moved back", "info");
      await Promise.all([this.loadList(true), this.loadFolders(), this.loadAccounts()]);
    } catch (e) {
      this.toast(`Could not move the conversation back. ${message(e)}`, "error");
    }
  }

  // MARK: Hinweis

  /** Hinweis unten (einer zur Zeit); auch für Fehler, die außerhalb des Speichers auffallen (Anhang laden). */
  notify(text: string, kind: MailToast["kind"] = "info") { this.toast(text, kind); }
  private toast(text: string, kind: MailToast["kind"], undo = false) {
    if (!undo) this.undoAction = undefined;
    this.set({ toast: { id: ++this.toastSeq, text, kind, ...(undo ? { undo: true } : {}) } });
  }
  dismissToast = () => { if (this.state.toast) this.set({ toast: undefined }); };
  undo(): Promise<void> {
    const run = this.undoAction;
    this.undoAction = undefined;
    this.set({ toast: undefined });
    return run ? run() : Promise.resolve();
  }

  // MARK: Schreiben

  /** Copy only a plain draft from the connected sender. The original stays in IMAP. */
  canReview(m: MailMessage): boolean {
    return this.state.folders.some((f) => f.accountId === m.accountId && f.role === "drafts" && f.path === m.folder)
      && this.state.accounts.some((a) => a.id === m.accountId && a.email.toLowerCase() === m.from.address.toLowerCase())
      && !m.hasAttachments && !m.attachments.length && !m.bcc.length && !m.cc.length && m.to.length === 1
      && /^[^\s<>,;@"\\]+@[^\s<>,;@"\\]+$/u.test(m.to[0]!.address);
  }

  reviewCopy(m: MailMessage) {
    if (!this.canReview(m) || this.state.sending) return;
    if (draftHasText(this.state.drafts[NEW_DRAFT])) { this.notify("Finish the current message first."); return; }
    const draft: MailDraft = { mode: "new", accountId: m.accountId, to: m.to[0]!.address, cc: "", bcc: "", showCc: false, subject: m.subject, text: m.text, initial: "", signature: false };
    this.set({ drafts: { ...this.state.drafts, [NEW_DRAFT]: draft }, composing: NEW_DRAFT, sendError: undefined });
  }

  private defaultAccount(): string {
    return this.state.selection.accountId ?? this.state.open?.accountId ?? this.state.accounts[0]?.id ?? "";
  }

  /** Neue Mail (Dialog) oder Antwort auf die letzte Nachricht der offenen Unterhaltung. Ein angefangener Text bleibt. */
  compose(mode: ComposeMode, messageId?: string) {
    if (!this.state.accounts.length) return;
    if (mode === "new") {
      const drafts = this.state.drafts[NEW_DRAFT] ? this.state.drafts : { ...this.state.drafts, [NEW_DRAFT]: { mode, accountId: this.defaultAccount(), to: "", cc: "", bcc: "", showCc: false, subject: "", text: "", initial: "" } };
      this.set({ drafts, composing: NEW_DRAFT, sendError: undefined });
      return;
    }
    const thread = this.state.open;
    const msg: MailMessage | undefined = thread?.messages.find((m) => m.id === messageId) ?? thread?.messages[thread.messages.length - 1];
    if (!thread || !msg) return;
    const existing = this.state.drafts[thread.id];
    if (existing?.mode === mode) { this.set({ composing: thread.id, sendError: undefined }); return; }
    const account = this.state.accounts.find((a) => a.id === msg.accountId) ?? this.state.accounts[0]!;
    const d = replyDraft(msg, mode, account.email);
    const list = (a: readonly { name?: string | undefined; address: string }[]) => a.map(formatAddress).join(", ");
    const draft: MailDraft = { mode, accountId: account.id, to: list(d.to), cc: list(d.cc ?? []), bcc: "", showCc: (d.cc ?? []).length > 0, subject: d.subject, text: d.text, initial: d.text, ...(d.replyTo ? { replyTo: d.replyTo } : {}) };
    this.set({ drafts: { ...this.state.drafts, [thread.id]: draft }, composing: thread.id, sendError: undefined });
  }

  updateDraft(key: string, patch: Partial<MailDraft>) {
    const d = this.state.drafts[key];
    if (d) this.set({ drafts: { ...this.state.drafts, [key]: { ...d, ...patch } }, ...(this.state.sendError ? { sendError: undefined } : {}) });
  }

  /** Schreibfeld schließen; der Text bleibt für diese Sitzung (außer mit `discard`). */
  closeComposer(discard = false) {
    const key = this.state.composing;
    if (!key) return;
    const drafts = { ...this.state.drafts };
    if (discard || !draftHasText(drafts[key])) delete drafts[key];
    this.set({ composing: undefined, drafts, sendError: undefined });
  }

  private dropDraft(key: string) {
    const drafts = { ...this.state.drafts };
    delete drafts[key];
    return drafts;
  }

  /** Senden. Bei einem Fehler bleibt der Entwurf, der Grund steht am Formular. */
  async send(key: string, input: MailSendInput, afterSend?: () => Promise<boolean>): Promise<boolean> {
    if (!this.api || this.state.sending) return false;
    this.set({ sending: true, sendError: undefined });
    try {
      await this.api.send(input);
      this.set({ sending: false, drafts: this.dropDraft(key), composing: this.state.composing === key ? undefined : this.state.composing });
      this.toast("Sent", "info");
      if (afterSend) {
        try {
          const updated = await afterSend();
          this.toast(updated ? "Sent · Task completed and contact updated" : "Sent · Check the task and contact", updated ? "info" : "error");
        } catch { this.toast("Sent · Task update failed. Do not send again.", "error"); }
      }
      void this.refresh();
      return true;
    } catch (e) {
      this.set({ sending: false, sendError: message(e) });
      return false;
    }
  }

  async saveDraft(key: string, input: MailSendInput): Promise<boolean> {
    if (!this.api || this.state.sending) return false;
    this.set({ sending: true, sendError: undefined });
    try {
      await this.api.saveDraft(input);
      this.set({ sending: false, drafts: this.dropDraft(key), composing: this.state.composing === key ? undefined : this.state.composing });
      this.toast("Saved to Drafts", "info");
      void this.loadFolders();
      return true;
    } catch (e) {
      this.set({ sending: false, sendError: message(e) });
      return false;
    }
  }

  // MARK: Konten

  private need(): MailApi {
    if (!this.api) throw new MailError("Mail needs a Based server.", 0);
    return this.api;
  }

  async addAccount(input: MailAccountInput): Promise<MailAccount> {
    const account = await this.need().addAccount(input);
    this.set({ accounts: [...this.state.accounts.filter((a) => a.id !== account.id), account] });
    void this.refresh().then(() => this.runLoop());
    return account;
  }

  async updateAccount(id: string, patch: MailAccountPatch): Promise<MailAccount> {
    const account = await this.need().updateAccount(id, patch);
    this.set({ accounts: this.state.accounts.map((a) => (a.id === id ? account : a)) });
    return account;
  }

  async removeAccount(id: string): Promise<void> {
    await this.need().removeAccount(id);
    this.set({ accounts: this.state.accounts.filter((a) => a.id !== id), folders: this.state.folders.filter((f) => f.accountId !== id) });
    if (this.state.selection.accountId === id) this.select({ accountId: undefined, view: "inbox" });
    else void this.refresh();
  }

  async syncAccount(id: string): Promise<void> {
    await this.need().syncAccount(id);
    await this.refresh();
  }

  /** Bytes eines Anhangs (mit dem Token des Servers geholt). */
  async attachment(messageId: string, attachmentId: string): Promise<Blob> {
    const hook = (globalThis as TestHook).__based?.mailDownload;
    if (hook) return hook(messageId, attachmentId);
    if (!this.server) throw new MailError("Attachments need a Based server.", 0);
    let res: Response;
    try {
      res = await fetch(this.server.url.replace(/\/+$/, "") + mailAttachmentPath(messageId, attachmentId), { headers: { Authorization: `Bearer ${this.server.token}` } });
    } catch {
      throw new MailError("The Based server could not be reached.", 0);
    }
    if (!res.ok) throw new MailError(res.status === 404 ? "The attachment is no longer on the server." : `The attachment could not be loaded (HTTP ${res.status}).`, res.status);
    return res.blob();
  }

  // MARK: Neues vom Server

  /** Solange jemand verbunden ist (Bildschirm, Seitenleiste), läuft der Long-Poll. Rückgabe: trennen. */
  connect(): () => void {
    this.holders++;
    void this.init();
    this.runLoop();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.holders--;
      if (!this.active()) this.stopLoop();
    };
  }

  /** Ereignis „neue Mail“ (für Routinen und Agenten). Hält den Long-Poll am Laufen, solange jemand zuhört. */
  onEvent(fn: (e: MailEvent) => void): () => void {
    this.eventListeners.add(fn);
    void this.init();
    this.runLoop();
    return () => {
      this.eventListeners.delete(fn);
      if (!this.active()) this.stopLoop();
    };
  }

  private active() { return this.holders > 0 || this.eventListeners.size > 0; }
  private stopLoop() { this.loop?.abort(); this.loop = undefined; }

  private runLoop() {
    const api = this.api;
    if (this.loop || !api || !this.active() || this.state.availability !== "ready") return;
    const ctrl = new AbortController();
    this.loop = ctrl;
    const sleep = this.opts.sleep ?? defaultSleep;
    const hidden = this.opts.hidden ?? (() => typeof document !== "undefined" && document.visibilityState === "hidden");
    const onVisibility = this.opts.onVisibility ?? ((fn: () => void) => {
      if (typeof document === "undefined") return () => undefined;
      document.addEventListener("visibilitychange", fn);
      return () => document.removeEventListener("visibilitychange", fn);
    });
    void (async () => {
      let seq = 0;
      let primed = false;
      let failures = 0;
      while (!ctrl.signal.aborted) {
        // Verdeckter Tab: nicht fragen, bis er wieder sichtbar ist.
        if (hidden()) {
          await new Promise<void>((resolve) => {
            const off = onVisibility(() => { if (!hidden()) finish(); });
            const finish = () => { off(); ctrl.signal.removeEventListener("abort", finish); resolve(); };
            ctrl.signal.addEventListener("abort", finish);
          });
          continue;
        }
        const turn = new AbortController();
        const stop = () => turn.abort();
        ctrl.signal.addEventListener("abort", stop);
        const off = onVisibility(() => { if (hidden()) turn.abort(); });
        const started = Date.now();
        try {
          // Nach einem Ausfall kurz fragen: sonst stünde „offline“ noch bis zum Ende der langen Anfrage da.
          const res = await api.wait(seq, { timeoutSeconds: primed && !this.state.offline ? WAIT_SECONDS : 1, signal: turn.signal });
          failures = 0;
          if (this.state.offline) { this.set({ offline: false }); if (this.holders > 0) void this.refresh(); }
          const changed = res.seq !== seq;
          seq = res.seq;
          if (!primed) {
            // Der erste Stand ist der Ausgangspunkt: was vorher geschah, ist kein neues Ereignis.
            primed = true;
          } else if (changed) {
            for (const e of res.events) for (const fn of this.eventListeners) { try { fn(e); } catch { /* ein Zuhörer hält die anderen nicht auf */ } }
            if (this.holders > 0) await this.refresh();
          } else if (Date.now() - started < 250) {
            // Ein Server, der sofort ohne Änderung antwortet, soll keine Dauerschleife auslösen.
            await sleep(1000, ctrl.signal);
          }
        } catch (e) {
          if (ctrl.signal.aborted) break;
          if (!(isAbort(e) && turn.signal.aborted)) {
            if (errorStatus(e) === 404) break; // Server ohne Mail: nicht weiterfragen
            failures++;
            if (failures >= 2 && !this.state.offline) this.set({ offline: true });
            await sleep(BACKOFF_MS[Math.min(failures - 1, BACKOFF_MS.length - 1)]!, ctrl.signal);
          }
        } finally {
          off();
          ctrl.signal.removeEventListener("abort", stop);
        }
      }
      if (this.loop === ctrl) this.loop = undefined;
    })();
  }

  /** Alles anhalten (Tests, Abmelden). */
  dispose() {
    this.stopLoop();
    clearTimeout(this.searchTimer);
    this.unwatchLocal?.();
    this.unwatchLocal = undefined;
    this.listeners.clear();
    this.eventListeners.clear();
    this.holders = 0;
  }
}

/** Steht im Entwurf etwas, das verloren ginge? (Die vorbereitete Anrede oder das Zitat zählt mit, sobald Text da ist.) */
export function draftHasText(d: MailDraft | undefined): boolean {
  if (!d) return false;
  return d.mode === "new" ? !!(d.text.trim() || d.subject.trim() || d.to.trim() || d.cc.trim() || d.bcc.trim()) : d.text.trim() !== d.initial.trim();
}

let shared: MailStore | undefined;
export const mailStore = (): MailStore => (shared ??= new MailStore());
/** Die `MailApi` des verbundenen Servers für anderen Code (Werkzeuge, Routinen); `undefined` ohne Server. */
export const mailApi = (): Promise<MailApi | undefined> => mailStore().mailApi();
