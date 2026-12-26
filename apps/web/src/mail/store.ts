// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail in der App (Elija 11.12.2026): ein Speicher über der `MailApi` des Based-Servers. Er hält, was die Oberfläche
// zeigt – Konten, Ordner, Auswahl, die Liste der Unterhaltungen, die offene Unterhaltung, Entwürfe dieser Sitzung –
// und nichts davon dauerhaft: Mails liegen auf dem Server, nie im Workspace. Änderungen (gelesen, markiert, Archiv,
// Papierkorb) gelten sofort und werden zurückgenommen, wenn der Server sie ablehnt. Neues kommt über den Long-Poll
// `wait`. Die Seitenleiste (MailSidebar) und der Bildschirm (MailScreen) lesen beide nur diesen Speicher.
import { offerUndo, type UndoOptions } from "../shell/pageUndo.js";
import type { Assignee, ToolHost } from "@based/brain";
import { deliveryDate, deliveryDraft, type DeliveryChoice } from "./delivery.js";
import { type DeliveryTiming, formatAddress, httpMailApi, mailAttachmentPath, mailSourcePath, mailToolHost, MailError, replyDraft, type MailAccount, type MailFlagColor, type MailInvite, type MailInviteAnswer, type MailAccountInput, type MailAccountPatch, type MailAddress, type MailApi, type MailEvent, type MailFolder, type MailMarkChange, type MailMessage, type MailReminderEvent, savedIDOf, savedView, type MailSavedInput, type MailSavedSearch, type MailSender, type MailSenderPatch, type MailSendInput, type MailThread, type MailThreadQuery, type MailThreadSummary, type DeliveryEntry } from "@based/brain/mail";
import { reopenRich } from "./richText.js";
import { whenText, type ReminderChoice } from "./remind.js";
import { imageDataUrl, recipientLine, remoteImageUrls } from "./body.js";
import { attachFiles, attachmentProblem } from "./attachments.js";
import { deviceDrafts, type DraftKeeper, type KeptDraft } from "./draftKeeper.js";
import { localServer } from "../desktop/localServer.js";
import { syncConfig } from "../shell/storage.js";

export type MailAvailability = "loading" | "ready" | "no-server" | "server-too-old";
/** Ansicht der Liste: eine Rolle, „flagged“ oder „vip“ (im Posteingang), „reminders“ (woran Based noch erinnert) oder der IMAP-Pfad eines anderen Ordners. */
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
  delivery?: DeliveryChoice;
  restoredHTML?: string | undefined;
  /** Eigener Teil mit Formatierung (bereinigtes HTML aus `RichBody`); fehlt es, ist die Nachricht reiner Text. `text` hält immer die Textfassung. */
  html?: string | undefined;
  files?: readonly File[];
  original?: { id: string; files: import("@based/brain/mail").MailAttachment[] };
  included?: readonly string[];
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
  /** Entwurf im Postfach, der hier weitergeschrieben wird. Er bleibt, bis dieser gesendet oder neu gesichert ist. */
  savedAs?: string | undefined;
  /** Vorbereiteter Text (Zitat, Weiterleitungsblock): solange `text` so aussieht, ist nichts geschrieben. */
  initial: string;
  /** Signatur des Absenderkontos anhängen; fehlt die Angabe, gilt „ja“. */
  signature?: boolean | undefined;
  signatureSlot?: import("@based/brain/mail").SignatureSlot | undefined;
}
export interface MailToast { id: number; text: string; kind: "info" | "error"; undo?: boolean; undoUntil?: number; /** Wer die Mail bekommt, für den Rückweg vor dem Senden. */ to?: string }
export type AccountDialog = { mode: "add" } | { mode: "edit"; id: string };

/** Ein Ordner, den man selbst angelegt hat: anlegen in einem Konto, sonst der Ordner, um den es geht. */
export type MailboxDialog =
  | { mode: "new"; accountId: string }
  | { mode: "rename" | "delete"; accountId: string; path: string; name: string; total: number };

export type MailImageMode = "auto" | "ask";
const IMAGE_MODE_KEY = "based.mail.images";
/** So viele Adressen nimmt der Server je Aufruf (`MAIL_IMAGE_COUNT`). */
const IMAGE_BATCH = 40;
/** Zeichen aller `data:`-Adressen einer Unterhaltung zusammen (etwa 24 MiB Bilder). */
const IMAGE_CHARS = 32 * 1024 * 1024;
function readImageMode(): MailImageMode {
  try { return globalThis.localStorage?.getItem(IMAGE_MODE_KEY) === "ask" ? "ask" : "auto"; } catch { return "auto"; }
}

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
  /** Der Mailserver sucht noch in älteren Mails; Treffer kommen von selbst dazu. */
  searching?: boolean | undefined;
  /** Zustellungen, die gescheitert oder ungewiss sind und auf den Menschen warten (Hinweis über der Liste). */
  deliveryIssues?: readonly DeliveryEntry[] | undefined;
  /** Konto, das gerade von Hand neu verbunden wird („Retry“ am Banner). */
  retrying?: string | undefined;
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
  /** Über den Server geholte Bilder je Nachricht (Adresse → `data:`-Adresse). */
  fetched: ReadonlyMap<string, Readonly<Record<string, string>>>;
  /** `auto`: Bilder laden von selbst über den Based-Server; `ask`: erst auf Knopfdruck. Je Gerät. */
  imageMode: MailImageMode;
  /** `false`, sobald der Server die Bilder nicht holen konnte (älterer Server). */
  imageProxy?: boolean | undefined;
  /** VIP, blockierte Absender und solche, deren Bilder immer geladen werden. */
  senders: readonly MailSender[];
  /** Gespeicherte Suchen; fehlt, solange der Server keine kennt. */
  saved?: readonly MailSavedSearch[] | undefined;
  /** Gespeicherte Suche, die gerade über der Liste angelegt (ohne `id`) oder geändert wird. */
  savedForm?: MailSavedInput | undefined;
  /** Anhang, der gerade statt der Unterhaltung zu sehen ist. */
  preview?: { messageId: string; attachmentId: string } | undefined;
  /** Angefangene Mails: je Unterhaltung, „new“ für eine neue Mail. Bleiben auf diesem Gerät (draftKeeper.ts). */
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
  /** Eigenen Ordner anlegen, umbenennen oder löschen (Dialog in `Mailbox.tsx`). */
  mailboxDialog?: MailboxDialog | undefined;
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

/** Ansichten, die nur einen Teil des Posteingangs zeigen. */
const INBOX_VIEWS = new Set(["flagged", "vip", "reminders"]);
/** Ordner, aus dem die Liste stammt – dorthin führt „Undo“ zurück. */
export const originOf = (sel: Pick<MailSelection, "view">) => (INBOX_VIEWS.has(sel.view) ? "inbox" : sel.view);
/** Platz einer Unterhaltung in der Liste: eine fällige Erinnerung steht nach ihrer Zeit, nicht nach dem Datum der Mail. */
const placeOf = (t: MailThreadSummary) => t.sortAt ?? t.date;

export interface MailStoreOptions {
  /** Feste Schnittstelle (Tests). Sonst: Test-Haken `__based.mailApi`, lokaler Server der Mac-App, eingestellter Server. */
  api?: MailApi | undefined;
  /** Wartezeit zwischen Versuchen (Tests: sofort). */
  sleep?: ((ms: number, signal: AbortSignal) => Promise<void>) | undefined;
  /** Wo angefangene Mails bleiben. Standard: IndexedDB, mit fester `api` nirgends. */
  drafts?: DraftKeeper | undefined;
  hidden?: (() => boolean) | undefined;
  onVisibility?: ((fn: () => void) => () => void) | undefined;
}

const defaultSleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const t = setTimeout(done, ms);
  function done() { clearTimeout(t); signal.removeEventListener("abort", done); resolve(); }
  signal.addEventListener("abort", done);
});

interface Overlay { unread?: boolean; flagged?: boolean; flagColor?: MailFlagColor | undefined; removed?: boolean }

/** Farbe und Flagge gehören zusammen: ohne Flagge gibt es keine Farbe, ohne Angabe ist sie rot wie in Apple Mail. */
const flagPatch = (o: Overlay) => (o.flagged === undefined ? {} : { flagged: o.flagged, flagColor: o.flagged ? o.flagColor ?? ("red" as const) : undefined });

export class MailStore {
  private state: MailState = {
    availability: "loading", localOff: false, serverStarting: false, accounts: [], folders: [],
    selection: { view: "inbox", unreadOnly: false, q: "" }, threads: [], more: false, offline: false, listLoading: false, loadingMore: false,
    openLoading: false, images: new Set(), fetched: new Map(), imageMode: readImageMode(), senders: [], drafts: {}, sending: false, pending: 0,
  };
  private listeners = new Set<() => void>();
  private eventListeners = new Set<(e: MailEvent | MailReminderEvent) => void>();
  private api: MailApi | undefined;
  private server: Server | undefined;
  private starting: Promise<void> | undefined;
  /** Stand vom Server ohne die laufenden Änderungen; `state.threads` ist dieser Stand plus `overlay`. */
  private serverThreads: MailThreadSummary[] = [];
  private overlay = new Map<string, Overlay>();
  private listRun = 0;
  private openRun = 0;
  private toastSeq = 0;
  /** Rückweg des Hinweises, der gerade steht; derselbe Schritt liegt in der gemeinsamen Liste für ⌘Z (shell/pageUndo.ts). */
  private undoAction: (() => Promise<void>) | undefined;
  private deliveryIDs = new WeakMap<MailDraft, string>();
  private holders = 0;
  private reviewHolders = 0;
  private loop: AbortController | undefined;
  private generation = 0;
  private unwatchSync: (() => void) | undefined;
  private unwatchLocal: (() => void) | undefined;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly keeper: DraftKeeper | undefined;

  constructor(private readonly opts: MailStoreOptions = {}) {
    this.keeper = opts.drafts ?? (opts.api ? undefined : deviceDrafts());
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  serverURL = () => this.server?.url;

  private async taskLink<T>(path: string, body?: object): Promise<T> {
    await this.init();
    const server = this.server;
    if (!server) throw new Error("Connect to the mail server to open or assign a task.");
    const response = await fetch(server.url.replace(/\/+$/, "") + "/mail/v1/" + path, {
      redirect: "error", cache: "no-store", credentials: "omit",
      headers: { Authorization: "Bearer " + server.token, "Content-Type": "application/json" },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      // 409: der Server nennt den Grund in Menschensprache („This can't be linked.“, „Restore the Tasks database first.“).
      const told = response.status === 409 ? await response.json().then((b: { error?: unknown }) => (typeof b.error === "string" ? b.error : ""), () => "") : "";
      throw new Error(told || (response.status === 404 && body && "targetID" in body ? "That item or conversation is gone." : "The mail server couldn’t verify this conversation or assignment."));
    }
    const value = await response.json() as T;
    if (server !== this.server) throw new Error("The mail server changed.");
    return value;
  }

  assignThread(accountID: string, threadID: string, input: { to: Assignee; text: string }) {
    return this.taskLink<{ rowID: string; runID: string }>("delegate", { accountID, threadID, ...input });
  }

  /** Abnahme D4: Unterhaltung mit Person, Seite, Aufgabe, Projekt oder Datei verbinden (der Server legt die Verbindung an). */
  linkThread(accountID: string, threadID: string, targetID: string) {
    return this.taskLink<{ sourceID: string; existed: boolean }>("link", { accountID, threadID, targetID });
  }
  /** Aufgabe aus einer Mail, ohne Agent: eine Zeile im Tracker (`createTask`), verbunden mit der Unterhaltung. */
  async taskFromThread(accountID: string, threadID: string, title: string): Promise<string> {
    return (await this.taskLink<{ rowID: string }>("task", { accountID, threadID, title })).rowID;
  }

  async resolveSource(sourceID: string) {
    const data = await this.taskLink<{ links: { sourceID: string; accountID: string; threadID: string }[] }>(
      "task-links?sourceID=" + encodeURIComponent(sourceID));
    const match = data.links.find(l => l.sourceID === sourceID && this.state.accounts.some(a => a.id === l.accountID));
    if (!match) throw new Error("This mail conversation is no longer available.");
    return match.threadID;
  }
  getState = (): MailState => this.state;

  private set(patch: Partial<MailState>) {
    const before = this.state;
    this.state = { ...before, ...patch };
    // Wer das Schreibfeld schließt, ist oft im Begriff zu gehen: dann sofort schreiben, nicht erst nach der Tipp-Pause.
    if (before.composing && !this.state.composing && this.keptFor) this.keepNow();
    else if (before.drafts !== this.state.drafts || before.composing !== this.state.composing) this.keepSoon();
    // Das erste Konto dieser Sitzung (eben angelegt oder beim Auffrischen gefunden): ab jetzt Entwürfe behalten.
    if (!before.accounts.length && this.state.accounts.length && !this.keptFor) void this.restoreDrafts(this.generation);
    for (const fn of this.listeners) fn();
  }

  // MARK: Entwürfe auf diesem Gerät behalten

  /** Wohin die Entwürfe gehören; erst gesetzt, wenn die behaltenen geladen sind (vorher überschriebe ein leerer Stand sie). */
  private keptFor: string | undefined;
  private kept: { drafts: MailState["drafts"]; composing: string | undefined } = { drafts: {}, composing: undefined };
  private keepTimer: ReturnType<typeof setTimeout> | undefined;
  private keeping: Promise<void> = Promise.resolve();
  private readonly keepNow = () => { void this.flushDrafts(); };

  private keepSoon() {
    if (!this.keptFor) return;
    // Gesendet, gesichert oder verworfen: sofort weg, sonst stünde der Text nach einem Absturz noch einmal da.
    if (Object.keys(this.kept.drafts).some((k) => !this.state.drafts[k])) { this.keepNow(); return; }
    this.keepTimer ??= setTimeout(this.keepNow, 300);
  }

  /** Geänderte Entwürfe jetzt schreiben. */
  flushDrafts(): Promise<void> {
    clearTimeout(this.keepTimer);
    this.keepTimer = undefined;
    const server = this.keptFor, keeper = this.keeper;
    if (!server || !keeper) return this.keeping;
    const before = this.kept, now = { drafts: this.state.drafts, composing: this.state.composing };
    this.kept = now;
    for (const key of new Set([...Object.keys(before.drafts), ...Object.keys(now.drafts)])) {
      const old = before.drafts[key], draft = now.drafts[key], open = now.composing === key;
      if (old === draft && (before.composing === key) === open) continue;
      const files = draft && old?.files !== draft.files ? draft.files ?? [] : undefined;
      const write = () => keeper.put(server, key, draft && draftHasText(draft) ? { draft, open } : undefined, files);
      // Ohne Platz oder im privaten Modus gilt der Entwurf wie bisher nur für diese Sitzung.
      // Sofort beginnen, nicht hinter dem vorigen Schreiben anstellen: wer gleich danach neu lädt, verlöre sonst den
      // letzten Stand (Fund 22.12.2026). Die Reihenfolge bleibt, weil jeder Aufruf seine Transaktion der Reihe nach öffnet.
      const earlier = this.keeping, writing = write().catch(() => undefined);
      this.keeping = earlier.then(() => writing);
    }
    return this.keeping;
  }

  private restoring: { server: string; done: Promise<void> } | undefined;

  /** Einmal je Server; ein zweiter Aufruf während des Ladens wartet auf den ersten. */
  private restoreDrafts(generation: number): Promise<void> {
    const server = this.server?.url ?? "local";
    if (!this.keeper || this.keptFor === server) return Promise.resolve();
    if (this.restoring?.server === server) return this.restoring.done;
    const done: Promise<void> = this.loadKept(server, this.keeper, generation).finally(() => { if (this.restoring?.done === done) this.restoring = undefined; });
    this.restoring = { server, done };
    return done;
  }

  private async loadKept(server: string, keeper: DraftKeeper, generation: number) {
    await this.keeping;
    const kept = await keeper.load(server).catch(() => ({} as Record<string, KeptDraft>));
    if (generation !== this.generation) return;
    const known = (d: MailDraft) => this.state.accounts.some((a) => a.id === d.accountId) ? d : { ...d, accountId: this.defaultAccount() };
    const drafts = Object.fromEntries(Object.entries(kept).map(([key, k]) => [key, known(k.draft)]));
    this.keptFor = server;
    this.kept = { drafts, composing: kept[NEW_DRAFT]?.open ? NEW_DRAFT : undefined };
    this.set({ drafts: { ...drafts, ...this.state.drafts }, composing: this.state.composing ?? this.kept.composing });
    globalThis.addEventListener?.("pagehide", this.keepNow);
  }

  // MARK: Server finden

  /** Schnittstelle zum Server finden und Konten, Ordner und Liste laden. Mehrfach aufrufbar; `force` fängt neu an. */
  init(force = false): Promise<void> {
    if (force) { this.stopLoop(); this.starting = undefined; this.api = undefined; }
    return (this.starting ??= this.resolve());
  }

  private async resolve(): Promise<void> {
    const generation = ++this.generation;
    const hook = (globalThis as TestHook).__based?.mailApi;
    this.server = undefined;
    if (this.opts.api) this.api = this.opts.api;
    else if (hook) this.api = hook;
    else {
      this.watchLocal();
      const server = await serverAccess();
      if (generation !== this.generation) return;
      this.server = server;
      this.api = server ? httpMailApi(server) : undefined;
    }
    if (!this.api) {
      // Außerhalb der Mac-App meldet der lokale Server „unavailable“; dort hilft nur ein eingestellter Server.
      const local = localServer().getState();
      this.starting = undefined; // beim nächsten Aufruf neu suchen (Server inzwischen eingestellt?)
      this.set({ availability: "no-server", localOff: local.status !== "unavailable", serverStarting: local.status === "starting", error: local.status === "failed" ? local.error : undefined });
      return;
    }
    const listed = this.listRun;
    this.set({ availability: this.state.availability === "ready" ? "ready" : "loading", localOff: false, serverStarting: false, error: undefined });
    try {
      const accounts = await this.api.accounts();
      if (generation !== this.generation) return;
      this.set({ availability: "ready", accounts });
    } catch (e) {
      if (generation !== this.generation) return;
      this.starting = undefined;
      if (errorStatus(e) === 404) this.set({ availability: "server-too-old", error: undefined });
      else this.set({ availability: "ready", error: message(e) });
      return;
    }
    if (this.state.accounts.length) {
      await this.restoreDrafts(generation);
      if (generation !== this.generation) return;
      // Mail wurde geöffnet, während die Entwürfe noch aus IndexedDB kamen: dann steht die Liste schon (`connect`), und
      // jemand kann schon auf einer Zeile sein. Nur auffrischen, sonst leert sie sich und Zeiger und Fokus gehen verloren.
      const shown = this.listRun !== listed && this.serverThreads.length > 0;
      await Promise.all([this.loadFolders(), this.loadList(shown), this.loadSenders(), this.loadSaved()]);
    }
    this.runLoop();
  }

  /** Mac-App: sobald der lokale Server läuft (oder stoppt), neu suchen. */
  private watchLocal() {
    if (this.unwatchLocal) return;
    this.unwatchSync = syncConfig.subscribe(() => {
      const selected = syncConfig.get();
      if (selected?.url === this.server?.url && selected?.token === this.server?.token && selected?.url) return;
      // Never present the previous server's mailbox as part of a newly paired workspace.
      // Drafts stay on this device under the server they were written for.
      this.keepNow(); this.keptFor = undefined;
      this.openRun++; this.listRun++;
      this.serverThreads = []; this.overlay.clear(); this.undoAction = undefined;
      clearTimeout(this.searchTimer);
      this.set({ availability: "loading", accounts: [], folders: [], threads: [], images: new Set(), fetched: new Map(), imageProxy: undefined, senders: [], saved: undefined, savedForm: undefined, preview: undefined,
        selection: { view: "inbox", q: "", unreadOnly: false }, picked: undefined, cursor: undefined,
        open: undefined, openId: undefined, openLoading: false, accountDialog: undefined, signatureDialog: undefined, mailboxDialog: undefined,
        composing: undefined, drafts: {}, sending: false, sendError: undefined, toast: undefined, offline: false, error: undefined });
      void this.init(true);
    });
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

  /**
   * Werkzeuge `mail_list` … `mail_send` für Chat und Agenten, sobald ein Based-Server da ist. Ohne Konto oder bei
   * abgelehnter Anmeldung sagen sie das selbst; ohne Werkzeuge müsste das Modell raten (25.12.2026).
   */
  tools(): ToolHost | undefined {
    return this.api && this.state.availability !== "server-too-old" ? mailToolHost(this.api, { pdf: async (bytes, from, max) => (await import("../drive/aiTools.js")).pdfText(bytes.slice().buffer as ArrayBuffer, from, max) }) : undefined;
  }

  // MARK: Laden

  private async loadAccounts() {
    if (!this.api) return;
    const api = this.api;
    try {
      const accounts = await api.accounts();
      if (api !== this.api) return;
      this.set({ accounts });
      void this.loadDeliveryIssues(accounts);
    } catch { /* der alte Stand bleibt stehen */ }
  }

  /** Was nach den Sekunden zum Abbrechen nicht hinausging (Abnahme D2): die Einträge für den Hinweis über der Liste. */
  private async loadDeliveryIssues(accounts: readonly MailAccount[]) {
    const queue = this.api?.delivery;
    const waiting = accounts.reduce((n, a) => n + (a.delivery?.attention ?? 0), 0);
    if (!queue || !waiting) { if (this.state.deliveryIssues?.length) this.set({ deliveryIssues: undefined }); return; }
    try {
      const entries = (await queue.list()).filter((e) => e.state === "failed" || e.state === "uncertain");
      if (queue !== this.api?.delivery) return;
      const before = this.state.deliveryIssues ?? [];
      if (entries.length !== before.length || entries.some((e, i) => e.id !== before[i]!.id || e.state !== before[i]!.state || e.reason !== before[i]!.reason)) this.set({ deliveryIssues: entries.length ? entries : undefined });
    } catch { /* der alte Stand bleibt stehen */ }
  }

  /** „Retry“ am Hinweis: dieselbe Nachricht geht noch einmal hinaus. */
  async retryDelivery(id: string): Promise<void> {
    const queue = this.api?.delivery;
    if (!queue?.retry) { this.toast("Update your Based server to send this again from here, or use Edit.", "error"); return; }
    try {
      await queue.retry(id);
      this.toast("Sending again", "info");
    } catch (e) { this.toast(message(e), "error"); }
    await this.loadAccounts();
  }
  /** „Edit“ am Hinweis: der Text kommt als Entwurf zurück; der Hinweis ist damit erledigt. */
  async editDelivery(id: string): Promise<void> {
    try {
      await this.restoreDelivery(id);
      await this.api?.delivery?.dismiss?.(id).catch(() => undefined);
    } catch (e) { this.toast(message(e), "error"); }
    await this.loadAccounts();
  }
  async dismissDelivery(id: string): Promise<void> {
    const queue = this.api?.delivery;
    if (!queue?.dismiss) { this.set({ deliveryIssues: this.state.deliveryIssues?.filter((e) => e.id !== id) }); return; }
    try { await queue.dismiss(id); } catch (e) { this.toast(message(e), "error"); }
    await this.loadAccounts();
  }

  /** „Retry“ am Verbindungs-Banner: jetzt neu verbinden, nicht erst beim nächsten Versuch des Servers. */
  async retryAccount(id: string): Promise<void> {
    const api = this.api;
    if (!api || this.state.retrying) return;
    this.set({ retrying: id });
    try {
      await api.syncAccount(id);
      if (api === this.api) this.toast("Connected again", "info");
    } catch (e) {
      if (api === this.api) this.toast(message(e), "error");
    } finally {
      if (api === this.api) { this.set({ retrying: undefined }); await this.refresh(); }
    }
  }

  private async loadFolders() {
    if (!this.api) return;
    const api = this.api;
    try { const folders = await api.folders(); if (api === this.api) this.set({ folders }); } catch { /* der alte Stand bleibt stehen */ }
  }

  private publishThreads(patch: Partial<MailState> = {}) {
    const threads = this.serverThreads.flatMap((t) => {
      const o = this.overlay.get(t.id);
      if (!o) return [t];
      if (o.removed) return [];
      return [{ ...t, ...(o.unread !== undefined ? { unread: o.unread } : {}), ...flagPatch(o) }];
    });
    const cursor = patch.cursor ?? this.state.cursor;
    const picked = (patch.picked ?? this.state.picked)?.filter((id) => threads.some((t) => t.id === id));
    this.set({ ...patch, threads, cursor: cursor && threads.some((t) => t.id === cursor) ? cursor : undefined, picked: picked?.length ? picked : undefined });
  }

  /** Bricht die Anfragen der gezeigten Liste ab: eine überholte Suche soll am Server nicht weiterlaufen. */
  private listRequest: AbortController | undefined;

  /** Liste für die Auswahl holen. `quiet`: im Hintergrund auffrischen (kein Platzhalter, Geblättertes bleibt). */
  private async loadList(quiet = false): Promise<void> {
    if (!this.api) return;
    const api = this.api, run = ++this.listRun;
    this.listRequest?.abort();
    const { signal } = (this.listRequest = new AbortController());
    // A superseded page request cannot clear its own flag after the generation changes.
    if (this.state.loadingMore) this.set({ loadingMore: false });
    if (!quiet) { this.serverThreads = []; this.publishThreads({ listLoading: true, more: false, error: undefined, searching: undefined }); }
    const query = { ...queryFor(this.state.selection), limit: PAGE_SIZE };
    // Eine Suche fragt auch den Mailserver, und der braucht oft Sekunden: erst zeigen, was der Based-Server schon hat.
    const search = !!query.q || !!savedIDOf(query.folder ?? "");
    let shown = false;
    try {
      const first = await api.threads(query, { signal, ...(search ? { atOnce: true } : {}) });
      if (run !== this.listRun) return;
      this.showPage(first, quiet);
      shown = true;
      if (!search || !first.searching) return;
      const page = await api.threads(query, { signal });
      if (run === this.listRun) this.showPage(page, true);
    } catch (e) {
      if (run !== this.listRun) return;
      // Die ersten Treffer bleiben stehen, auch wenn der Rest nicht kam.
      if (shown) { this.set({ searching: undefined }); return; }
      // Im Hintergrund bleibt die Liste stehen; der Long-Poll versucht es wieder.
      if (quiet) return;
      this.publishThreads({ listLoading: false, error: message(e) });
    }
  }

  private showPage(page: Awaited<ReturnType<MailApi["threads"]>>, quiet: boolean) {
    if (quiet && this.serverThreads.length > page.threads.length && page.more) {
      // Weiter unten Geladenes behalten: alles, was älter ist als die frische erste Seite.
      const ids = new Set(page.threads.map((t) => t.id));
      const oldest = page.threads.at(-1);
      this.serverThreads = [...page.threads, ...this.serverThreads.filter((t) => oldest && (placeOf(t) < placeOf(oldest) || (placeOf(t) === placeOf(oldest) && t.id > oldest.id)) && !ids.has(t.id))];
      this.publishThreads({ listLoading: false, error: undefined, searching: page.searching || undefined });
    } else {
      this.serverThreads = page.threads;
      this.publishThreads({ listLoading: false, more: page.more, error: undefined, searching: page.searching || undefined });
    }
  }

  async loadMore(): Promise<void> {
    const s = this.state;
    const last = this.serverThreads[this.serverThreads.length - 1];
    if (!this.api || !s.more || s.loadingMore || s.listLoading || !last) return;
    const run = this.listRun;
    this.set({ loadingMore: true });
    try {
      const page = await this.api.threads({ ...queryFor(s.selection), before: placeOf(last), beforeId: last.id, limit: PAGE_SIZE }, { signal: this.listRequest?.signal });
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
    // Ob der Server VIP und Erinnerungen kennt, steht an den Konten: ohne sie erst darauf warten.
    const accounts = this.loadAccounts();
    if (!this.state.accounts.length) await accounts;
    await Promise.all([accounts, this.loadFolders(), this.loadList(this.serverThreads.length > 0), this.reloadOpen(), this.loadSenders(), this.loadSaved()]);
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
    const flags = { ...(o.unread !== undefined ? { unread: o.unread } : {}), ...flagPatch(o) };
    return { ...thread, ...flags, messages: thread.messages.map((m) => ({ ...m, ...flags })) };
  }

  // MARK: Auswahl

  select(patch: Partial<MailSelection>) {
    const selection = { ...this.state.selection, ...patch };
    // Ein anderer Ordner oder ein anderes Konto: Suche und offene Unterhaltung gehören zur alten Liste.
    const moved = selection.view !== this.state.selection.view || selection.accountId !== this.state.selection.accountId;
    if (moved && patch.q === undefined) selection.q = "";
    this.openRun++;
    this.set({ selection, picked: undefined, preview: undefined, ...(moved ? { savedForm: undefined, openId: undefined, open: undefined, openLoading: false, openError: undefined, composing: undefined, cursor: undefined } : {}) });
    void this.loadList();
  }

  /** Suche: die Eingabe steht sofort im Feld, gefragt wird kurz danach. */
  search(q: string) {
    // Eine andere Suche ist eine andere Liste: Die offene Unterhaltung schließt, sonst antwortet man jemandem, nach dem
    // man gar nicht gesucht hat (Astra, 26.12.2026, Befund 5). Angefangenes bleibt auf dem Gerät.
    if (q.trim() && q.trim() !== this.state.selection.q?.trim() && this.state.openId) this.close();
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

  pickLoaded() {
    if (this.state.threads.length) this.set({ picked: this.state.threads.map(thread => thread.id) });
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
  showMailboxDialog(d: MailboxDialog | undefined) { this.set({ mailboxDialog: d }); }

  // MARK: Eigene Ordner (anlegen, umbenennen, löschen). Fehler gehen an den Dialog, der sie am Feld zeigt.

  private folderApi() {
    const api = this.api;
    if (!api?.createFolder || !api.renameFolder || !api.deleteFolder) throw new Error("Update your Based server to manage mailboxes from here.");
    return { api, create: api.createFolder.bind(api), rename: api.renameFolder.bind(api), remove: api.deleteFolder.bind(api) };
  }

  /** Legt den Ordner an und zeigt ihn. */
  async createMailbox(accountId: string, name: string): Promise<void> {
    const { api, create } = this.folderApi();
    const made = await create(accountId, name);
    if (api !== this.api) return;
    await this.loadFolders();
    this.select({ accountId, view: made.path });
  }

  /** Benennt um; war der Ordner gewählt, bleibt er es unter dem neuen Namen. */
  async renameMailbox(accountId: string, path: string, name: string): Promise<void> {
    const { api, rename } = this.folderApi();
    const made = await rename(accountId, path, name);
    if (api !== this.api) return;
    await this.loadFolders();
    if (this.state.selection.view === path) this.select({ accountId, view: made.path });
  }

  /** Löscht den Ordner samt Inhalt auf dem Mailserver; war er gewählt, steht danach der Posteingang da. */
  async deleteMailbox(accountId: string, path: string): Promise<void> {
    const { api, remove } = this.folderApi();
    await remove(accountId, path);
    if (api !== this.api) return;
    await this.loadFolders();
    if (this.state.selection.view === path) this.select({ view: "inbox" });
  }

  // MARK: Unterhaltung

  /** Unterhaltung öffnen; sie gilt damit als gelesen. */
  async open(id: string): Promise<void> {
    if (!this.api) return;
    const run = ++this.openRun;
    const keep = this.state.open?.id === id ? this.state.open : undefined;
    // Geholte Bilder gelten für die offene Unterhaltung: beim Wechsel verfallen sie, innerhalb bleibt jede Nachricht stehen
    // (nichts wird verdrängt und sofort neu geholt).
    if (!keep && this.state.fetched.size) this.set({ fetched: new Map() });
    this.set({ openId: id, cursor: id, preview: undefined, open: keep, openLoading: !keep, openError: undefined, composing: this.state.drafts[id] ? id : undefined, sendError: undefined });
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
    this.set({ preview: undefined, openId: undefined, open: undefined, openLoading: false, openError: undefined, composing: undefined, sendError: undefined });
  }

  allowImages(messageId: string) { this.set({ images: new Set([...this.state.images, messageId]) }); }

  /** Der Server kann Bilder holen (`MailApi.images`); ein älterer Server kann es nicht, dann bleibt es beim Hinweis. */
  canFetchImages(): boolean { return !!this.api?.images && this.state.imageProxy !== false; }
  setImageMode(mode: MailImageMode) {
    try { globalThis.localStorage?.setItem(IMAGE_MODE_KEY, mode); } catch { /* gilt bis zum Neuladen */ }
    this.set({ imageMode: mode });
  }
  /**
   * Bilder einer Nachricht über den Based-Server holen: das Gerät fragt nie beim Absender an, Zählpixel werden gar
   * nicht geholt. Was nicht lädt, bleibt als Alt-Text stehen.
   */
  async fetchImages(messageId: string, html: string): Promise<void> {
    const api = this.api;
    if (!api?.images || this.state.fetched.has(messageId) || this.fetching.has(messageId)) return;
    const urls = remoteImageUrls(html);
    this.fetching.add(messageId);
    // Eine Nachricht nach der anderen: viele aufgeklappte Mails lösen am Server nicht alle zugleich Abrufe aus.
    const before = this.imageQueue;
    let done!: () => void;
    this.imageQueue = new Promise<void>((r) => { done = r; });
    await before;
    try {
      const found: Record<string, string> = {};
      // Die Grenze gilt für die ganze Unterhaltung; ist sie erreicht, bleibt der Rest Alt-Text (Eintrag „schon versucht“).
      let size = 0;
      for (const got of this.state.fetched.values()) for (const data of Object.values(got)) size += data.length;
      try {
        for (let i = 0; i < urls.length && size < IMAGE_CHARS && api === this.api; i += IMAGE_BATCH) {
          for (const img of await api.images(urls.slice(i, i + IMAGE_BATCH))) {
            const data = imageDataUrl(img.type, img.data);
            if (!data || size + data.length > IMAGE_CHARS) continue;
            size += data.length;
            found[img.url] = data;
          }
        }
      } catch (e) {
        // Nur ein älterer Server ohne die Route (404) schaltet den Weg ab; dann steht der Hinweis mit „Load images“ wieder
        // da. Jeder andere Fehler (kein Netz, Server kurz weg) lässt den Schutz stehen: was fehlt, bleibt Alt-Text, und
        // beim nächsten Öffnen der Unterhaltung wird neu geholt. Das Gerät lädt deshalb nie still direkt beim Absender.
        if (e instanceof MailError && e.status === 404) { if (api === this.api) this.set({ imageProxy: false }); return; }
      }
      if (api !== this.api) return;
      const fetched = new Map(this.state.fetched);
      fetched.set(messageId, found);
      this.set({ fetched });
    } finally {
      this.fetching.delete(messageId);
      done();
    }
  }
  private readonly fetching = new Set<string>();
  private imageQueue: Promise<void> = Promise.resolve();

  // MARK: Gespeicherte Suchen

  private async loadSaved() {
    const api = this.api;
    if (!api?.searches) return;
    try { const saved = await api.searches(); if (api === this.api) this.set({ saved }); } catch { /* älterer Server oder gerade nicht erreichbar */ }
  }
  showSavedForm(savedForm: MailSavedInput | undefined) { this.set({ savedForm }); }

  /** Speichert und zeigt sie. Fehler gehen an das Formular, das sie am Feld zeigt. */
  async saveSearch(input: MailSavedInput): Promise<void> {
    const api = this.api;
    if (!api?.saveSearch) throw new Error("Update your Based server to save searches.");
    const made = await api.saveSearch(input);
    if (api !== this.api) return;
    await this.loadSaved();
    this.set({ savedForm: undefined });
    if (this.state.selection.view !== savedView(made.id)) this.select({ view: savedView(made.id) });
    else void this.loadList(true);
  }
  async deleteSearch(id: string): Promise<void> {
    const api = this.api, old = this.state.saved?.find((s) => s.id === id);
    if (!api?.deleteSearch || !api.saveSearch || !old) return;
    const save = api.saveSearch.bind(api);
    try { await api.deleteSearch(id); } catch (e) { this.toast(`“${old.name}” could not be deleted. ${message(e)}`, "error"); return; }
    if (this.state.selection.view === savedView(id)) this.select({ view: "inbox" });
    await this.loadSaved();
    this.offer(`Deleted “${old.name}”`, async () => {
      const { unread: _, ...input } = old;
      try { await save(input); await this.loadSaved(); this.select({ view: savedView(id) }); } catch (e) { this.toast(message(e), "error"); throw e; }
    }, { redo: async () => {
      await api.deleteSearch!(id);
      if (this.state.selection.view === savedView(id)) this.select({ view: "inbox" });
      await this.loadSaved();
    } });
    this.toast(`Deleted “${old.name}”. The mail stays where it is.`, "info", true);
  }

  // MARK: Erinnern, stumm, Absender, Abbestellen (Maßstab Apple Mail)

  /** Kennt der Server Erinnerungen, stumme Unterhaltungen, VIP und Blockieren? */
  knowsMarks(): boolean { return !!this.api?.mark && this.state.accounts.some((a) => a.reminders !== undefined); }

  private async loadSenders() {
    const api = this.api;
    if (!api?.senders || !this.knowsMarks()) return;
    try { const senders = await api.senders(); if (api === this.api) this.set({ senders }); } catch { /* der alte Stand bleibt stehen */ }
  }
  sender(address: string): MailSender | undefined {
    const key = address.trim().toLowerCase();
    return this.state.senders.find((s) => s.address === key);
  }

  /**
   * An Unterhaltungen erinnern (`null`: Erinnerung entfernen). Was dadurch die Liste verlässt, verschwindet sofort;
   * „Undo“ stellt den Stand davor wieder her. `quiet`: ohne Hinweis (Archivieren einer fälligen Erinnerung).
   */
  async remind(ids: readonly string[], reminder: ReminderChoice | null, quiet = false): Promise<boolean> {
    const api = this.api;
    const rows = ids.flatMap((id) => this.summary(id) ?? []);
    if (!api?.mark || !rows.length) return false;
    const mark = api.mark.bind(api);
    const view = this.state.selection.view, origin = originOf(this.state.selection);
    // Nur eine Erinnerung hält sie hier: in keinem Posteingang liegt eine Nachricht davon.
    const lifted = (id: string) => this.serverThreads.find((t) => t.id === id)?.messageIds.length === 0;
    const leaves = rows.map((t) => t.id).filter((id) => (reminder ? origin === "inbox" && view !== "reminders" && reminder.kind === "later" : view === "reminders" || lifted(id)));
    const { threads, openId, open } = this.state;
    const last = threads.findIndex((t) => t.id === leaves.at(-1));
    const stays = (t: MailThreadSummary | undefined) => t && !leaves.includes(t.id);
    const next = threads.slice(last + 1).find(stays) ?? threads.slice(0, Math.max(last, 0)).reverse().find(stays);
    const back = leaves.map((id) => this.patchOverlay(id, { removed: true }));
    const closes = !!openId && leaves.includes(openId);
    if (closes) this.openRun++;
    this.publishThreads({
      pending: this.state.pending + 1, ...(leaves.length ? { cursor: next?.id } : {}),
      ...(closes ? { openId: undefined, open: undefined, openLoading: false, composing: undefined, preview: undefined } : {}),
    });
    const settle = async () => { await Promise.all([this.loadList(true), this.loadFolders(), this.loadAccounts(), this.reloadOpen()]); };
    try {
      await mark(rows.map((t) => t.id), { remind: reminder });
      this.serverThreads = this.serverThreads.filter((t) => !leaves.includes(t.id));
      for (const id of leaves) this.overlay.delete(id);
      this.publishThreads({ pending: this.state.pending - 1 });
    } catch (e) {
      for (const f of back) f();
      this.publishThreads({ pending: this.state.pending - 1, ...(closes && !this.state.openId ? { openId, open } : {}) });
      this.toast(`The reminder could not be saved. ${message(e)}`, "error");
      return false;
    }
    if (!quiet) {
      const said = !reminder ? (rows.every((t) => t.reminder?.kind === "follow-up") ? "Suggestion dismissed" : "Reminder removed") : reminder.kind === "later" ? `Back ${whenText(reminder.at)}` : `Reminder set for ${whenText(reminder.at).replace(/,[^,]*$/, "")}`;
      this.offer(said, async () => {
        try {
          // Eine Erinnerung, deren Zeit schon da war, kommt gleich wieder.
          for (const t of rows) await mark([t.id], { remind: t.reminder ? { kind: t.reminder.kind, at: Math.max(t.reminder.at, Date.now() + 1000) } : null });
          this.toast(reminder ? "Reminder removed" : "Reminder set again", "info");
        } catch (e) { this.toast(`The reminder could not be changed. ${message(e)}`, "error"); throw e; }
        await settle();
      }, { redo: async () => { await mark(rows.map((t) => t.id), { remind: reminder }); await settle(); } });
      this.toast(said, "info", true);
    }
    await settle();
    return true;
  }

  private async changeThread(id: string, change: MailMarkChange, done: string): Promise<void> {
    const api = this.api;
    if (!api?.mark) return;
    try {
      await api.mark([id], change);
      const muted = change.muted || undefined;
      this.serverThreads = this.serverThreads.map((t) => (t.id === id ? { ...t, muted } : t));
      this.publishThreads(this.state.open?.id === id ? { open: { ...this.state.open, muted } } : {});
      this.toast(done, "info");
    } catch (e) { this.toast(message(e), "error"); }
  }
  /** Stumm: neue Antworten kommen an, melden sich aber nicht. */
  setMuted(id: string, muted: boolean) { return this.changeThread(id, { muted }, muted ? "Muted. New replies arrive quietly." : "Notifications on for this conversation"); }

  /** Regel für einen Absender (VIP, blockiert, Bilder immer laden). `false`: nicht gespeichert, der Grund steht im Hinweis. */
  async setSender(address: string, patch: MailSenderPatch, done?: string): Promise<boolean> {
    const api = this.api;
    if (!api?.setSender) { this.toast("Update your Based server to keep settings for a sender.", "error"); return false; }
    try {
      await api.setSender(address, patch);
      await this.loadSenders();
      if (done) this.toast(done, "info");
      return true;
    } catch (e) { this.toast(message(e), "error"); return false; }
  }

  /** Absender blockieren; liegt die Unterhaltung im Posteingang, geht sie mit nach Junk. „Undo“ nimmt beides zurück. */
  async block(id: string, address: string, name: string): Promise<void> {
    if (!await this.setSender(address, { blocked: true, name })) return;
    const back = originOf(this.state.selection) === "inbox" && this.serverThreads.find((t) => t.id === id)?.messageIds.length ? await this.moveOne(id, "junk") : undefined;
    this.offer(`${name} is blocked`, async () => { if (await this.setSender(address, { blocked: false }, `${name} is no longer blocked`)) await back?.undo(true); await this.refresh(); },
      { redo: async () => { if (await this.setSender(address, { blocked: true, name })) await back?.redo?.(); await this.refresh(); } });
    this.toast(`${name} is blocked. New mail goes to Junk.`, "info", true);
    void this.loadFolders();
  }

  /** Die Liste einer Nachricht abbestellen. `false`: nicht geschehen. */
  async unsubscribe(messageId: string): Promise<boolean> {
    const api = this.api;
    if (!api?.unsubscribe) return false;
    try {
      const unsubscribe = await api.unsubscribe(messageId);
      const open = this.state.open;
      if (open) this.set({ open: { ...open, messages: open.messages.map((m) => (m.id === messageId ? { ...m, unsubscribe } : m)) } });
      return true;
    } catch (e) { this.toast(message(e), "error"); return false; }
  }

  private setInvite(messageId: string, invite: MailInvite) {
    const open = this.state.open;
    if (open) this.set({ open: { ...open, messages: open.messages.map((m) => (m.id === messageId ? { ...m, invite } : m)) } });
  }
  /** Auf eine Einladung antworten. `false`: es ging nicht, der Hinweis nennt den Grund. */
  async answerInvite(messageId: string, answer: MailInviteAnswer): Promise<boolean> {
    const api = this.api;
    if (!api?.answerInvite) return false;
    try { this.setInvite(messageId, await api.answerInvite(messageId, answer)); return true; }
    catch (e) { this.toast(message(e), "error"); return false; }
  }
  /** Den Termin im Based-Kalender zu einer Einladung merken oder vergessen. */
  async linkInvite(messageId: string, eventId: string | null): Promise<void> {
    const api = this.need();
    if (api.linkInvite) this.setInvite(messageId, await api.linkInvite(messageId, eventId));
  }

  /** Eine Mail unverändert weiterreichen; der Hinweis sagt, an wen. */
  async redirect(messageId: string, to: readonly MailAddress[]): Promise<boolean> {
    const api = this.api;
    if (!api?.redirect) return false;
    try {
      await api.redirect(messageId, to);
      this.toast(`Redirected to ${to.length === 1 ? to[0]!.name || to[0]!.address : `${to.length} people`}`, "info");
      return true;
    } catch (e) { this.toast(message(e), "error"); return false; }
  }

  showPreview(messageId: string, attachmentId: string) { this.set({ preview: { messageId, attachmentId } }); }
  /** Zum vorigen oder nächsten Anhang derselben Nachricht. */
  stepPreview(delta: 1 | -1) {
    const p = this.state.preview;
    const files = this.state.open?.messages.find((m) => m.id === p?.messageId)?.attachments.filter((a) => !a.inline) ?? [];
    const next = files[files.findIndex((a) => a.id === p?.attachmentId) + delta];
    if (p && next) this.showPreview(p.messageId, next.id);
  }
  closePreview() { this.set({ preview: undefined }); }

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
    const view = t.origin ?? originOf(this.state.selection);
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
      this.serverThreads = this.serverThreads.flatMap((t) => (t.id !== id ? [t] : patch.removed ? [] : [{ ...t, ...patch, ...flagPatch(patch) }]));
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

  /** Flagge in einer Farbe setzen; `null` entfernt sie. */
  async setFlagColor(ids: readonly string[], color: MailFlagColor | null): Promise<void> {
    if (color === null) return this.setFlaggedMany(ids, false);
    await Promise.all(ids.map((id) => this.optimistic(id, { flagged: true, flagColor: color }, (api, mids) => api.setFlags(mids, { flagColor: color }), "Could not flag the conversation.")));
  }

  archive(id: string) { return this.move(id, "archive", "Archived"); }
  trash(id: string) { return this.move(id, "trash", "Moved to Trash"); }
  /** In den Spam-Ordner, aus ihm heraus in den Posteingang. */
  junk(id: string) { return originOf(this.state.selection) === "junk" ? this.move(id, "inbox", "Moved to Inbox") : this.move(id, "junk", "Moved to Junk"); }

  /**
   * Unterhaltung verschieben: sie verschwindet sofort aus der Liste, der Zeiger geht zur nächsten. Der Hinweis bietet
   * „Undo“ an – das verschiebt zurück in den Ordner, aus dem die Liste stammt.
   */
  async move(id: string, to: string, done: string): Promise<boolean> {
    // Sofort anmelden, nicht erst mit der Antwort des Servers: ⌘Z gleich nach E wartet darauf und legt dann zurück.
    let failed = false;
    const job = this.moveOne(id, to);
    this.offer(done, async () => { await (await job)?.undo(false); }, { valid: () => !failed, redo: async () => {
      const again = (await job)?.redo;
      if (!again) throw new Error("Nothing to redo.");
      await again();
      await this.reloadAll();
    } });
    const back = await job;
    if (!back) { failed = true; return false; }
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
    let failed = false;
    const job = Promise.all(ids.map((id) => this.moveOne(id, to))).then((all) => all.filter((b) => b !== undefined));
    this.offer(done(ids.length), async () => {
      const all = await job;
      if (!all.length) return;
      await Promise.all(all.map((b) => b.undo(true)));
      this.toast(all.length === 1 ? "Moved back" : `Moved ${all.length} back`, "info");
      await this.reloadAll();
    }, { valid: () => !failed, redo: async () => {
      const all = await job;
      if (!all.length || all.some((b) => !b.redo)) throw new Error("Nothing to redo.");
      await Promise.all(all.map((b) => b.redo!()));
      await this.reloadAll();
    } });
    const backs = await job;
    if (!backs.length) { failed = true; return 0; }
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

  private reloadAll() { return Promise.all([this.loadList(true), this.loadFolders(), this.loadAccounts()]); }

  /** Rückweg in die gemeinsame Liste (⌘Z, auch aus einem anderen Bereich) und an den Hinweis; gilt nur für diesen Server. */
  private offer(label: string, undo: () => Promise<void>, o: Pick<UndoOptions, "redo" | "valid"> = {}) {
    const api = this.api;
    // Der Hinweis davor bietet noch „Undo“ an, meinte aber ab jetzt diesen Schritt: weg damit, der neue kommt gleich.
    if (this.state.toast?.undo) this.set({ toast: undefined });
    this.undoAction = offerUndo(undefined, undo, { label, redo: o.redo, valid: () => this.api === api && (o.valid?.() ?? true) });
  }

  /** Eine Unterhaltung verschieben, ohne Hinweis; gibt Rückweg und Wiederholung zurück (oder nichts, wenn es scheiterte). */
  private async moveOne(id: string, to: string): Promise<{ undo: (quiet: boolean) => Promise<void>; redo?: () => Promise<void> } | undefined> {
    const t = this.summary(id);
    const origin = t?.origin ?? originOf(this.state.selection);
    if (!t || to === origin) return undefined;
    const at = this.state.threads.findIndex((x) => x.id === id);
    const next = this.state.threads[at + 1] ?? this.state.threads[at - 1];
    const wasOpen = this.state.openId === id;
    // A conversation can include mail from Sent and Archive. Move only the rows in this mailbox.
    const moved = this.serverThreads.find(item => item.id === id)?.messageIds ?? this.messageIds(id);
    if (!moved.length && t.reminder) {
      if (to !== "archive") { this.toast("This conversation is only here as a reminder. Open it in its own mailbox to move it.", "error"); return undefined; }
      const { kind } = t.reminder;
      return await this.remind([id], null, true) ? { undo: async () => { await this.api?.mark?.([id], { remind: { kind, at: Date.now() + 1000 } }); } } : undefined;
    }
    if (wasOpen) this.openRun++;
    const ok = await this.optimistic(id, { removed: true }, api => api.move(moved, to), "Could not move the conversation.", {
      ...(t.unread ? this.bumpUnread(t, -1) : {}),
      ...(wasOpen ? { openId: undefined, open: undefined, openLoading: false, composing: undefined, preview: undefined } : {}),
      cursor: next?.id,
    });
    return ok ? { undo: (quiet) => this.moveBack(t, moved, to, origin, quiet), redo: () => this.moveAgain(t, to, origin) } : undefined;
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
        // If the target already contained other messages, use the server's old-ID aliases.
        if (there.length === oldIds.length) ids = there.map((m) => m.id);
      }
      await api.move(ids, origin);
      if (t.reminder && !t.reminder.due && t.reminder.at > Date.now()) await api.mark?.([t.id], { remind: { kind: t.reminder.kind, at: t.reminder.at } }).catch(() => undefined);
      if (quiet) return;
      this.toast("Moved back", "info");
      await this.reloadAll();
    } catch (e) {
      this.toast(`Could not move the conversation back. ${message(e)}`, "error");
      throw e;
    }
  }

  /** ⇧⌘Z: noch einmal verschieben. Die Unterhaltung muss dafür nicht in der offenen Liste stehen. */
  private async moveAgain(t: MailThreadSummary, to: string, origin: string) {
    const api = this.api;
    if (!api) return;
    const from = this.state.folders.find((f) => f.accountId === t.accountId && (f.role === origin || f.path === origin))?.path ?? origin;
    const ids = (await api.thread(t.id)).messages.filter((m) => m.folder === from).map((m) => m.id);
    if (!ids.length) throw new Error("The conversation is no longer there.");
    await api.move(ids, to);
    if (this.state.openId === t.id) this.close();
  }

  // MARK: Hinweis

  /** Hinweis unten (einer zur Zeit); auch für Fehler, die außerhalb des Speichers auffallen (Anhang laden). */
  notify(text: string, kind: MailToast["kind"] = "info") { this.toast(text, kind); }
  private toast(text: string, kind: MailToast["kind"], undo = false) {
    if (!undo) this.undoAction = undefined;
    this.set({ toast: { id: ++this.toastSeq, text, kind, ...(undo ? { undo: true } : {}) } });
  }
  dismissToast = () => {
    if (this.state.toast) {
      this.undoAction = undefined;
      this.set({ toast: undefined });
    }
  };
  undo(): Promise<void> {
    const run = this.undoAction;
    this.undoAction = undefined;
    this.set({ toast: undefined });
    return run ? run() : Promise.resolve();
  }

  // MARK: Schreiben

  /** Entwurf des eigenen Kontos aus dem Ordner Drafts, auch auf einem anderen Gerät angefangen. */
  canReview(m: MailMessage): boolean {
    return this.state.folders.some((f) => f.accountId === m.accountId && f.role === "drafts" && f.path === m.folder)
      && this.state.accounts.some((a) => a.id === m.accountId && a.email.toLowerCase() === m.from.address.toLowerCase())
      && (!m.hasAttachments || m.attachments.length > 0)
      && [...m.to, ...m.cc, ...m.bcc].every((a) => /^[^\s<>,;@"\\]+@[^\s<>,;@"\\]+$/u.test(a.address));
  }

  reviewCopy(m: MailMessage) {
    if (!this.canReview(m) || this.state.sending) return;
    if (draftHasText(this.state.drafts[NEW_DRAFT])) { this.notify("Finish the current message first."); return; }
    const files = m.attachments.filter((f) => !f.inline);
    // Entwurf einer Antwort: weiter an die letzte Nachricht der Unterhaltung hängen, die kein Entwurf ist.
    const answered = this.state.open?.messages.filter((x) => x.folder !== m.folder && x.date <= m.date).at(-1);
    const rich = reopenRich(m.html, m.text);
    const draft: MailDraft = {
      mode: "new", accountId: m.accountId, to: addressText(m.to), cc: addressText(m.cc), bcc: addressText(m.bcc), showCc: m.cc.length + m.bcc.length > 0,
      subject: m.subject, text: rich?.text ?? m.text, ...(rich ? { html: rich.html } : {}), initial: "", signature: false, savedAs: m.id,
      ...(files.length ? { original: { id: m.id, files }, included: files.map((f) => f.id) } : {}), ...(answered ? { replyTo: answered.id } : {}),
    };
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
    const original = mode === "forward" ? msg.attachments.filter(f => !f.inline) : [];
    const draft: MailDraft = { mode, accountId: account.id, ...(original.length ? { original: { id: msg.id, files: original } } : {}), to: addressText(d.to), cc: addressText(d.cc ?? []), bcc: "", showCc: (d.cc ?? []).length > 0, subject: d.subject, text: d.text, initial: d.text, ...(d.replyTo ? { replyTo: d.replyTo } : {}) };
    this.set({ drafts: { ...this.state.drafts, [thread.id]: draft }, composing: thread.id, sendError: undefined });
  }

  /** Neue Mail an diese Adressen, aus einem anderen Bereich. `false`: kein Mailkonto in Based. Angefangenes bleibt. */
  async writeTo(addresses: readonly string[]): Promise<boolean> {
    await this.ready();
    if (this.state.availability !== "ready" || !this.state.accounts.length) return false;
    const busy = draftHasText(this.state.drafts[NEW_DRAFT]);
    // Eine früher gelesene Unterhaltung ist noch offen: `#mail` schlösse sie beim Anzeigen, und das Schreibfeld gleich mit.
    if (this.state.openId) this.close();
    this.compose("new");
    if (busy) this.notify("Finish the current message first.");
    else this.updateDraft(NEW_DRAFT, { to: addresses.join(", ") });
    return true;
  }

  updateDraft(key: string, patch: Partial<MailDraft>) {
    const d = this.state.drafts[key];
    if (this.state.sending) return;
    if (d?.restoredHTML && (patch.text !== undefined || patch.signature)) patch = { ...patch, restoredHTML: undefined };
    if (d) this.set({ drafts: { ...this.state.drafts, [key]: { ...d, ...patch } }, ...(this.state.sendError ? { sendError: undefined } : {}) });
  }

  /** Schreibfeld schließen; der Text bleibt auf diesem Gerät (außer mit `discard`). */
  closeComposer(discard = false) {
    const key = this.state.composing;
    if (!key) return;
    const drafts = { ...this.state.drafts }, gone = drafts[key];
    if (discard || !draftHasText(gone)) delete drafts[key];
    this.set({ composing: undefined, drafts, sendError: undefined });
    if (!discard || !gone || !draftHasText(gone)) return;
    // Verworfenes kommt mit Undo oder ⌘Z zurück, egal über welchen Weg es ging (Astra, 26.12.2026, Befund 25).
    this.offer("Draft discarded", async () => {
      if (draftHasText(this.state.drafts[key])) { this.toast("Finish the current message first.", "info"); return; }
      this.set({ drafts: { ...this.state.drafts, [key]: gone }, toast: undefined, ...(key === NEW_DRAFT || this.state.openId === key ? { composing: key } : {}) });
    });
    this.toast("Draft discarded", "info", true);
  }

  private dropDraft(key: string) {
    const drafts = { ...this.state.drafts };
    delete drafts[key];
    return drafts;
  }

  /** Der weitergeschriebene Entwurf ist gesendet oder neu gesichert: der alte Stand geht in den Papierkorb. */
  private retireSaved(draft: MailDraft | undefined) {
    const id = draft?.savedAs, api = this.api;
    if (!id || !api) return;
    void api.move([id], "trash").then(() => { if (api === this.api) void this.refresh(); })
      .catch(() => { if (api === this.api) this.toast("The earlier draft is still in Drafts.", "error"); });
  }

  private async outgoingFiles(key: string, input: MailSendInput) {
    const draft = this.state.drafts[key];
    const files = [...(draft?.files ?? [])];
    const source = draft?.original;
    if (source) {
      const chosen = source.files.filter(file => draft.included?.includes(file.id));
      const problem = attachmentProblem([...files, ...chosen.map(file => ({ name: file.filename, size: file.size }))]);
      if (problem) throw new Error(problem);
      const api = this.api;
      for (const file of chosen) {
        if (this.api !== api) throw new Error("The mail server changed. Reopen the draft.");
        const blob = await this.attachment(source.id, file.id);
        if (blob.size !== file.size) throw new Error("An original attachment changed. Reopen the message before forwarding.");
        files.push(new File([blob], file.filename, { type: file.contentType }));
      }
    }
    return attachFiles(input, files);
  }

  /** Adressvorschläge: frühere Empfänger vom Server des Kontos. Ohne Server oder bei einem älteren: keine. */
  async correspondents(q: string): Promise<MailAddress[]> {
    const api = this.api;
    if (!api?.correspondents || !q.trim()) return [];
    try { return await api.correspondents(q, 8); } catch { return []; }
  }
  deliveryApi() { return this.api?.delivery; }

  async restoreDelivery(id: string): Promise<void> {
    const queue = this.deliveryApi();
    if (!queue) throw new Error("Scheduling is unavailable.");
    const input = await queue.copy(id);
    if (queue !== this.deliveryApi()) throw new Error("The mail server changed.");
    if (this.state.sending || this.state.composing || draftHasText(this.state.drafts[NEW_DRAFT])) throw new Error("Finish the current message first.");
    this.set({ drafts: { ...this.state.drafts, [NEW_DRAFT]: deliveryDraft(input) }, composing: NEW_DRAFT, sendError: undefined });
  }

  async schedule(key: string, input: MailSendInput, timing: DeliveryTiming): Promise<boolean> {
    const queue = this.deliveryApi(), draft = this.state.drafts[key];
    if (!queue || !draft || this.state.sending) return false;
    this.set({ sending: true, sendError: undefined });
    try {
      const payload = await this.outgoingFiles(key, input);
      if (queue !== this.deliveryApi() || this.state.drafts[key] !== draft) throw new Error("The draft or server changed.");
      // Reuse the operation ID after a lost HTTP response. The server verifies the complete payload.
      const id = this.deliveryIDs.get(draft) ?? crypto.randomUUID();
      this.deliveryIDs.set(draft, id);
      const entry = await queue.enqueue({ id, timing, input: payload });
      if (queue !== this.deliveryApi()) return false;
      if (entry.state === "failed" || entry.state === "cancelled") {
        this.deliveryIDs.delete(draft);
        throw new Error(entry.reason ?? "Delivery was cancelled.");
      }
      this.set({ sending: false, drafts: this.dropDraft(key), composing: this.state.composing === key ? undefined : this.state.composing });
      this.retireSaved(draft);
      void this.loadAccounts();
      if (entry.state !== "queued") {
        this.toast(entry.reason ?? (entry.state === "sent" ? "Sent" : "Already sending"), entry.state === "uncertain" ? "error" : "info");
        return true;
      }
      const cancel = async () => {
        try {
          await queue.cancel(id);
          if (this.deliveryApi() !== queue) return;
          void this.loadAccounts();
          const canOpen = !this.state.composing && !this.state.sending && !this.state.drafts[key] && (key === NEW_DRAFT || this.state.open?.id === key);
          if (canOpen) {
            this.set({ drafts: { ...this.state.drafts, [key]: { ...draft, savedAs: undefined } }, composing: key, sendError: undefined });
            this.toast("Sending cancelled", "info");
          } else this.toast("Cancelled · Open Scheduled to edit a copy", "info");
        } catch (e) { if (queue === this.deliveryApi()) this.toast(message(e), "error"); throw e; }
      };
      const delay = "delay" in timing;
      const until = delay ? Math.min(Date.now() + timing.delay * 1000, entry.at) : entry.at;
      this.offer(delay ? "Send" : "Scheduled send", cancel, { valid: () => Date.now() < until });
      this.set({ toast: { id: ++this.toastSeq, kind: "info", undo: true,
        text: delay ? "Sending shortly · Scheduled" : "Scheduled · " + deliveryDate(entry.at),
        ...(delay ? { undoUntil: until, to: recipientLine([...input.to, ...(input.cc ?? [])], input.bcc ?? [], new Set()) } : {}),
      } });
      return true;
    } catch (e) {
      if (queue === this.deliveryApi()) this.set({ sending: false, sendError: message(e) + " Check Scheduled before sending again." });
      return false;
    }
  }

  /** Senden. Bei einem Fehler bleibt der Entwurf, der Grund steht am Formular. */
  async send(key: string, input: MailSendInput, afterSend?: () => Promise<boolean>): Promise<boolean> {
    if (!this.api || this.state.sending) return false;
    this.set({ sending: true, sendError: undefined });
    try {
      const api = this.api, draft = this.state.drafts[key];
      const payload = draft?.files?.length || draft?.included?.length ? await this.outgoingFiles(key, input) : input;
      if (this.api !== api) throw new Error("The mail server changed. Reopen the draft.");
      await api.send(payload);
      this.set({ sending: false, drafts: this.dropDraft(key), composing: this.state.composing === key ? undefined : this.state.composing });
      this.retireSaved(draft);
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
      const api = this.api, draft = this.state.drafts[key];
      const payload = draft?.files?.length || draft?.included?.length ? await this.outgoingFiles(key, input) : input;
      if (this.api !== api) throw new Error("The mail server changed. Reopen the draft.");
      await api.saveDraft(payload);
      this.set({ sending: false, drafts: this.dropDraft(key), composing: this.state.composing === key ? undefined : this.state.composing });
      this.retireSaved(draft);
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

  /** Vorschläge zum Nachfassen für diese Konten an oder aus; was schon in der Liste steht, geht beim Ausschalten mit. */
  async suggestFollowUps(ids: readonly string[], on: boolean): Promise<void> {
    try {
      for (const id of ids) await this.updateAccount(id, { followUps: on });
      this.toast(on ? "Based suggests follow-ups again" : "Follow-up suggestions are off", "info");
    } catch (e) { this.toast(`Could not change follow-up suggestions. ${message(e)}`, "error"); }
    await this.refresh();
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
  async attachment(messageId: string, attachmentId?: string): Promise<Blob> {
    const hook = (globalThis as TestHook).__based?.mailDownload;
    if (hook) return hook(messageId, attachmentId ?? "source");
    if (!this.server) throw new MailError("Attachments need a Based server.", 0);
    let res: Response;
    try {
      res = await fetch(this.server.url.replace(/\/+$/, "") + (attachmentId ? mailAttachmentPath(messageId, attachmentId) : mailSourcePath(messageId)), { headers: { Authorization: `Bearer ${this.server.token}` } });
    } catch {
      throw new MailError("The Based server could not be reached.", 0);
    }
    if (!res.ok && !attachmentId) throw new MailError(res.status === 413 ? "The original email is too large to download." : "Could not download the original email. Check the connection and server version.", res.status);
    if (!res.ok) throw new MailError(res.status === 404 ? "The attachment is no longer on the server." : `The attachment could not be loaded (HTTP ${res.status}).`, res.status);
    return res.blob();
  }

  // MARK: Neues vom Server

  /** Solange jemand verbunden ist (Bildschirm, Seitenleiste), läuft der Long-Poll. Rückgabe: trennen. */
  connect(): () => void {
    // Schon verbunden (Mail wieder geöffnet): was der Server inzwischen getan hat, meldet der Long-Poll nicht mehr – sein
    // erster Stand ist nur der Ausgangspunkt, und ohne offene Mail holt er nichts nach. „Scheduled 1“ blieb so stehen.
    const again = this.holders === 0 && !!this.api && this.state.availability === "ready" && this.state.accounts.length > 0;
    this.holders++;
    void this.init();
    if (again) void this.refresh();
    this.runLoop();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.holders--;
      if (!this.active()) this.stopLoop();
    };
  }

  /** Ob Based auch im Hintergrund nach neuer Mail fragt (Benachrichtigungen sind an, `notify.ts`). */
  background: () => boolean = () => false;

  /** Neue Mail und fällige Erinnerungen. Hält den Long-Poll am Laufen, solange jemand zuhört. */
  onEvent(fn: (e: MailEvent | MailReminderEvent) => void): () => void {
    this.eventListeners.add(fn);
    void this.init();
    this.runLoop();
    return () => {
      this.eventListeners.delete(fn);
      if (!this.active()) this.stopLoop();
    };
  }

  /** Home shares Mail's long poll. A changed queue needs just account metadata, not every inbox thread. */
  watchReviews() {
    this.reviewHolders++;
    const connected = !!this.api && this.state.availability === "ready";
    void this.init().then(() => {
      if (this.reviewHolders && connected && !this.holders) void this.loadAccounts();
      this.runLoop();
    });
    return () => {
      this.reviewHolders--;
      if (!this.active()) this.stopLoop();
    };
  }

  private active() { return this.holders > 0 || this.reviewHolders > 0 || this.eventListeners.size > 0; }
  private stopLoop() { this.loop?.abort(); this.loop = undefined; }

  private runLoop() {
    const api = this.api;
    if (this.loop || !api || !this.active() || this.state.availability !== "ready") return;
    const ctrl = new AbortController();
    this.loop = ctrl;
    const sleep = this.opts.sleep ?? defaultSleep;
    const hidden = this.opts.hidden ?? (() => typeof document !== "undefined" && document.visibilityState === "hidden" && !this.background());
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
          if (this.state.offline) { this.set({ offline: false }); if (this.holders > 0) void this.refresh(); else if (this.reviewHolders) void this.loadAccounts(); }
          const changed = res.seq !== seq;
          seq = res.seq;
          if (!primed) {
            // Der erste Stand ist der Ausgangspunkt: was vorher geschah, ist kein neues Ereignis.
            primed = true;
          } else if (changed) {
            for (const e of [...res.events, ...(res.reminders ?? [])]) for (const fn of this.eventListeners) { try { fn(e); } catch { /* ein Zuhörer hält die anderen nicht auf */ } }
            if (this.holders > 0) await this.refresh();
            else if (this.reviewHolders) await this.loadAccounts();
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
    this.keepNow();
    this.keptFor = undefined;
    globalThis.removeEventListener?.("pagehide", this.keepNow);
    clearTimeout(this.searchTimer);
    this.generation++;
    this.unwatchSync?.();
    this.unwatchSync = undefined;
    this.unwatchLocal?.();
    this.unwatchLocal = undefined;
    this.listeners.clear();
    this.eventListeners.clear();
    this.holders = 0;
  }
}

const addressText = (a: readonly { name?: string | undefined; address: string }[]) => a.map(formatAddress).join(", ");
/** Steht im Entwurf etwas, das verloren ginge? (Die vorbereitete Anrede oder das Zitat zählt mit, sobald Text da ist.) */
export function draftHasText(d: MailDraft | undefined): boolean {
  if (!d) return false;
  if (d.files?.length || d.included?.length) return true;
  // Eine Weiterleitung beginnt ohne Empfänger: Wer schon einen eingetragen hat, hat angefangen.
  if (d.mode === "forward" && (d.to.trim() || d.cc.trim() || d.bcc.trim())) return true;
  return d.mode === "new" ? !!(d.text.trim() || d.subject.trim() || d.to.trim() || d.cc.trim() || d.bcc.trim()) : d.text.trim() !== d.initial.trim();
}

let shared: MailStore | undefined;
export const mailStore = (): MailStore => (shared ??= new MailStore());
/** Die `MailApi` des verbundenen Servers für anderen Code (Werkzeuge, Routinen); `undefined` ohne Server. */
export const mailApi = (): Promise<MailApi | undefined> => mailStore().mailApi();
