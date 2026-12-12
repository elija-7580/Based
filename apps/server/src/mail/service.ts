// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: der Dienst hinter /mail/v1 – erfüllt `MailApi` aus @based/brain/mail. Je Konto hält ein Arbeiter eine
// IMAP-Sitzung, gleicht Ordner und Köpfe in den Zwischenspeicher ab (`store.ts`), wartet auf neue Mail (IDLE, dazu
// regelmäßiges Nachfragen) und meldet sie als `mail.received`. Inhalte werden erst geholt, wenn jemand eine Mail
// öffnet. Aktionen ändern zuerst den Zwischenspeicher, dann den Server; scheitert der, wird zurückgestellt.
// Ins Protokoll kommen nur Zähler und Fehlerarten – nie Adressen, Betreffs, Inhalte oder Passwörter.
import { randomBytes } from "node:crypto";
import {
  htmlToText, MAIL_ROLES, MAIL_SIGNATURE_LIMIT, MailError, signatureTextFromHtml, snippetOf,
  type MailAccount, type MailAccountInput, type MailAccountPatch, type MailApi, type MailChanges, type MailEvent, type MailFolder, type MailFolderRole,
  type MailMessage, type MailMessageSummary, type MailSendInput, type MailSignature, type MailThread, type MailThreadQuery, type MailThreadSummary,
} from "@based/brain/mail";
import type { SqlDatabase } from "@based/sync";
import type { Logger } from "../log.js";
import { composeMail, newMessageId, parseMail, threadIdFor, threadKey, type ParsedAttachment } from "./message.js";
import { assignRoles, providerStoresSent, ROLE_NAMES } from "./roles.js";
import { sanitizeMailHtml } from "./sanitize.js";
import { MailStore, MailVault, messageIdFor, type AccountRow, type FolderRow, type MessageBody, type MessageRow } from "./store.js";
import { MailTransportError, type MailCredentials, type MailSession, type MailTransport, type RemoteEnvelope } from "./transport.js";

export interface MailServiceOptions {
  /** Der Zwischenspeicher (`<db>.mail.sqlite` oder im Speicher). Der Dienst schließt ihn mit `close()`. */
  db: SqlDatabase;
  /** Datei mit dem Schlüssel für die Passwörter (`<db>.mail.key`); ohne: Schlüssel nur für diesen Prozess. */
  keyFile?: string | undefined;
  transport: MailTransport;
  log: Logger;
  now?: (() => number) | undefined;
  /** Abstand des Nachfragens im Posteingang (Standard 60 s) – auch wenn IDLE läuft. */
  pollMs?: number | undefined;
  /** Abstand des vollen Abgleichs aller Ordner (Standard 15 min). */
  resyncMs?: number | undefined;
  /** Erste Wartezeit vor einem neuen Verbindungsversuch (Standard 2 s, verdoppelt sich bis 5 min). */
  retryMs?: number | undefined;
  /** Wie viele Köpfe im Posteingang (Standard 500) und in den anderen Ordnern (200) gehalten werden. */
  inboxLimit?: number | undefined;
  folderLimit?: number | undefined;
  /** Inhalte der so vielen neuesten Nachrichten je Konto bleiben gespeichert (Standard 2000). */
  bodyCache?: number | undefined;
}

export const MAIL_EVENT_BUFFER = 200;
/** Höchstens so viele `mail.received` je Abgleich (nach langer Pause kämen sonst Hunderte auf einmal). */
export const MAIL_EVENTS_PER_SYNC = 50;
const MAX_RETRY_MS = 5 * 60_000;
/** Nach so vielen Fehlversuchen in Folge gilt das Konto als „reconnect“ (Based versucht es weiter). */
const FAILURES_UNTIL_RECONNECT = 4;
const MAX_WAIT_SECONDS = 55;

const APP_PASSWORD_HOSTS: readonly { test: RegExp; hint: string }[] = [
  { test: /(^|[.@])(gmail|googlemail)\.com$/i, hint: "Gmail needs an app password here, not your normal password (Google Account → Security → 2-Step Verification → App passwords)." },
  { test: /(^|[.@])(icloud\.com|me\.com|mac\.com)$/i, hint: "iCloud needs an app-specific password here, not your Apple Account password (account.apple.com → Sign-In and Security → App-Specific Passwords)." },
];

/** Aus einem Fehler des Transports eine Meldung, die ein Mensch versteht – und das Feld, das er ändern muss. */
/**
 * Signatur vor dem Speichern: Größe prüfen (Text und HTML zusammen höchstens 200 KB), HTML bereinigen wie eine fremde
 * Mail – Tabellen, Stile, Links und Bilder (https oder data:) bleiben, Skripte und Ereignis-Attribute fallen weg –,
 * und eine Textfassung ableiten, wenn nur HTML da ist. `undefined`: keine Signatur (entfernen).
 */
export function cleanSignature(input: MailSignature | null | undefined): MailSignature | undefined {
  if (!input) return undefined;
  const size = Buffer.byteLength(input.text) + Buffer.byteLength(input.html ?? "");
  if (size > MAIL_SIGNATURE_LIMIT) throw new MailError(`The signature is too large (${Math.round(size / 1000)} KB). It can be at most ${MAIL_SIGNATURE_LIMIT / 1000} KB – use a smaller logo image.`, 413);
  const html = input.html?.trim() ? sanitizeMailHtml(input.html, { httpsImagesOnly: true }).html.trim() : "";
  const text = input.text.replace(/\r\n?/g, "\n").trim() || (html ? signatureTextFromHtml(html) : "");
  if (!text && !html) return undefined;
  return { text, ...(html ? { html } : {}) };
}

export function describeFailure(e: unknown, ctx: { email: string; imap: { host: string; port: number }; smtp: { host: string; port: number } }, status = 422): MailError {
  if (e instanceof MailError) return e;
  if (!(e instanceof MailTransportError)) return new MailError("Something went wrong while talking to the mail server.", status >= 500 ? status : 502);
  const server = e.side === "imap" ? ctx.imap : ctx.smtp;
  const label = e.side === "imap" ? "Incoming mail (IMAP)" : "Outgoing mail (SMTP)";
  const where = `${server.host}:${server.port}`;
  switch (e.kind) {
    case "auth": {
      const hint = APP_PASSWORD_HOSTS.find((h) => h.test.test(server.host) || h.test.test(ctx.email))?.hint;
      return new MailError(`${label}: the password was rejected.${hint ? " " + hint : " Check the user name and password."}`, status, "password");
    }
    case "host": return new MailError(`${label}: the server “${server.host}” could not be found. Check the spelling.`, status, e.side);
    case "refused": return new MailError(`${label}: ${where} refused the connection. Check the port.`, status, e.side);
    case "tls": return new MailError(`${label}: a secure connection to ${where} could not be set up. Check the port and the encryption (993 or 465 with TLS, 143 or 587 with STARTTLS).`, status, e.side);
    case "timeout": return new MailError(`${label}: ${where} did not answer in time. Check the server name and port, and your connection.`, status, e.side);
    case "network": return new MailError(`${label}: the connection to ${where} failed. Check your connection and try again.`, status, e.side);
    case "rejected": return new MailError("The mail server did not accept the message. Check the recipients and try again.", status);
    default: return new MailError(`${label}: ${e.side === "imap" ? "signing in to" : "talking to"} ${server.host} failed.`, status, e.side);
  }
}

/** Kurzer Grund für `MailAccount.stateText`. */
function stateTextFor(e: unknown, ctx: Parameters<typeof describeFailure>[1]): string {
  return describeFailure(e, ctx).message.replace(/^Incoming mail \(IMAP\): /, "").replace(/^./, (c) => c.toUpperCase());
}

const sameAddress = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const roleOf = (s: string): MailFolderRole | undefined => (MAIL_ROLES as readonly string[]).includes(s) ? (s as MailFolderRole) : undefined;

type Host = {
  store: MailStore;
  transport: MailTransport;
  log: Logger;
  now: () => number;
  opts: { pollMs: number; resyncMs: number; retryMs: number; inboxLimit: number; folderLimit: number; bodyCache: number };
  credentials(account: AccountRow): MailCredentials | undefined;
  bump(): void;
  emit(event: MailEvent): void;
  /** UIDs, die gerade verschoben werden (im Zwischenspeicher schon weg, auf dem Server noch da) – der Abgleich lässt sie aus. */
  leaving(accountId: string, folder: string): ReadonlySet<number> | undefined;
};

/** Hält die Sitzung eines Kontos, gleicht ab und führt Aufträge nacheinander aus. */
class AccountWorker {
  private session: MailSession | undefined;
  private connecting: Promise<void> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private stopped = false;
  private failures = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private stopWatch: (() => void) | undefined;
  private lastFull = 0;
  private poking = false;

  constructor(private readonly host: Host, readonly id: string) {}

  get connected(): boolean { return this.session !== undefined; }

  start() {
    void this.connect();
  }

  /** Alles loslassen; laufende Aufträge scheitern mit „nicht verbunden“. */
  async stop() {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.stopWatch?.();
    this.stopWatch = undefined;
    const s = this.session;
    this.session = undefined;
    if (s) await s.close().catch(() => undefined);
    await this.connecting?.catch(() => undefined);
  }

  private account(): AccountRow | undefined {
    return this.host.store.getAccount(this.id);
  }

  private setState(state: AccountRow["state"], stateText?: string, more: Partial<AccountRow> = {}) {
    const a = this.account();
    if (!a) return;
    if (a.state === state && a.stateText === stateText && Object.keys(more).length === 0) return;
    this.host.store.saveAccount({ ...a, ...more, state, stateText });
    this.host.bump();
  }

  /** Jetzt verbinden (auch wenn gerade auf den nächsten Versuch gewartet wird). */
  connect(): Promise<void> {
    if (this.stopped || this.session) return Promise.resolve();
    if (this.connecting) return this.connecting;
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = undefined; }
    this.connecting = this.connectOnce().finally(() => { this.connecting = undefined; });
    return this.connecting;
  }

  private async connectOnce() {
    const account = this.account();
    if (!account || account.paused) return;
    const creds = this.host.credentials(account);
    if (!creds) {
      this.setState("reconnect", "The saved password can no longer be read. Enter it again.");
      return;
    }
    if (account.state !== "reconnect") this.setState("connecting", account.state === "connecting" ? account.stateText : undefined);
    let session: MailSession;
    try {
      session = await this.host.transport.connect(creds);
    } catch (e) {
      this.failed(e, account);
      return;
    }
    if (this.stopped) { await session.close().catch(() => undefined); return; }
    this.session = session;
    session.onClose(() => this.lost(session));
    try {
      await this.fullSync(session);
      if (this.session !== session) return;
      this.failures = 0;
      this.setState("connected", undefined, { syncedAt: this.host.now(), firstSyncDone: true });
      const inbox = this.host.store.folderByRole(this.id, "inbox");
      if (inbox) this.stopWatch = await session.watch(inbox.path, () => this.poke());
      this.schedulePoll();
    } catch (e) {
      this.host.log.warning("mail: first sync failed", { error: e instanceof MailTransportError ? e.kind : e instanceof Error ? e.name : "unknown" });
      this.lost(session, e);
    }
  }

  private failed(e: unknown, account: AccountRow) {
    const kind = e instanceof MailTransportError ? e.kind : "other";
    this.host.log.warning("mail: connection failed", { kind, attempt: this.failures + 1 });
    if (kind === "auth") {
      // Ohne neues Passwort hilft kein weiterer Versuch (und zu viele sperren das Konto beim Anbieter).
      this.setState("reconnect", stateTextFor(e, account));
      return;
    }
    this.retry(stateTextFor(e, account));
  }

  private retry(text: string) {
    if (this.stopped) return;
    this.failures++;
    const delay = Math.min(this.host.opts.retryMs * 2 ** Math.min(this.failures - 1, 16), MAX_RETRY_MS);
    this.setState(this.failures >= FAILURES_UNTIL_RECONNECT ? "reconnect" : "connecting", this.failures >= FAILURES_UNTIL_RECONNECT ? `${text} Based keeps trying.` : text);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const timer = setTimeout(() => { this.retryTimer = undefined; void this.connect(); }, delay);
    timer.unref?.();
    this.retryTimer = timer;
  }

  /** Die Sitzung ist weg: aufräumen und neu verbinden. */
  private lost(session: MailSession, cause?: unknown) {
    if (this.session !== session) return;
    this.session = undefined;
    this.stopWatch?.();
    this.stopWatch = undefined;
    if (this.pollTimer) { clearTimeout(this.pollTimer); this.pollTimer = undefined; }
    void session.close().catch(() => undefined);
    if (this.stopped) return;
    const account = this.account();
    if (!account || account.paused) return;
    if (cause instanceof MailTransportError && cause.kind === "auth") { this.setState("reconnect", stateTextFor(cause, account)); return; }
    this.retry(cause ? stateTextFor(cause, account) : "The connection to the mail server was lost.");
  }

  private schedulePoll() {
    if (this.stopped || !this.session) return;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    const timer = setTimeout(() => {
      this.pollTimer = undefined;
      const full = this.host.now() - this.lastFull >= this.host.opts.resyncMs;
      void (full ? this.run((s) => this.fullSync(s)) : this.syncInbox()).catch(() => undefined).finally(() => this.schedulePoll());
    }, this.host.opts.pollMs);
    timer.unref?.();
    this.pollTimer = timer;
  }

  /** „Schau nach“ – vom IDLE; mehrere Anstöße während eines Abgleichs ergeben einen weiteren. */
  private poke() {
    if (this.poking || this.stopped) return;
    this.poking = true;
    void this.run(async (s) => { this.poking = false; const inbox = this.host.store.folderByRole(this.id, "inbox"); if (inbox) await this.syncFolder(s, inbox.path); })
      .catch(() => { this.poking = false; });
  }

  private syncInbox(): Promise<void> {
    return this.run(async (s) => { const inbox = this.host.store.folderByRole(this.id, "inbox"); if (inbox) await this.syncFolder(s, inbox.path); });
  }

  /**
   * Einen Auftrag mit der Sitzung ausführen, nacheinander. Ohne Sitzung: `MailError` 503 mit dem Grund. Bricht die
   * Verbindung dabei ab, wird neu verbunden; der Auftrag scheitert trotzdem (der Aufrufer stellt zurück).
   */
  run<T>(job: (session: MailSession) => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => {
      if (this.connecting) await this.connecting.catch(() => undefined);
      const session = this.session;
      if (!session) throw this.notConnected();
      try {
        return await job(session);
      } catch (e) {
        if (e instanceof MailTransportError && (e.kind === "network" || e.kind === "timeout" || e.kind === "auth")) this.lost(session, e);
        throw e;
      }
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  private notConnected(): MailError {
    const a = this.account();
    if (a?.paused) return new MailError("This account is paused. Resume it to use it.", 409);
    return new MailError(a?.stateText ? `This account is not connected. ${a.stateText}` : "This account is not connected to its mail server right now.", 503);
  }

  // MARK: Abgleich

  /** Ordnerliste und alle gewünschten Ordner (Posteingang zuerst). */
  async fullSync(session: MailSession) {
    const { store } = this.host;
    const remote = (await session.listFolders()).filter((f) => !f.flags.some((x) => /^\\(noselect|nonexistent)$/i.test(x)));
    const roles = assignRoles(remote);
    const before = new Map(store.folders(this.id).map((f) => [f.path, f]));
    let changed = false;
    store.transaction(() => {
      for (const f of remote) {
        const role = roles.get(f.path) ?? "other";
        const old = before.get(f.path);
        const row: FolderRow = {
          accountId: this.id, path: f.path, name: role === "other" ? f.name : ROLE_NAMES[role], role,
          uidValidity: old?.uidValidity ?? "", unread: old?.unread ?? 0, total: old?.total ?? 0, wanted: role !== "other" || !!old?.wanted, syncedAt: old?.syncedAt,
        };
        if (!old || old.role !== row.role || old.name !== row.name || old.wanted !== row.wanted) { store.saveFolder(row); changed = true; }
        before.delete(f.path);
      }
      for (const gone of before.keys()) { store.removeFolder(this.id, gone); changed = true; }
    });
    if (changed) this.host.bump();
    const wanted = store.folders(this.id).filter((f) => f.wanted).sort((a, b) => (a.role === "inbox" ? 0 : 1) - (b.role === "inbox" ? 0 : 1));
    let fresh = 0;
    for (const f of wanted) {
      try {
        fresh += await this.syncFolder(session, f.path);
      } catch (e) {
        // Ein einzelner Ordner, den der Server nicht hergibt, hält die anderen nicht auf; ohne Verbindung geht nichts.
        if (!(e instanceof MailTransportError) || e.kind === "network" || e.kind === "timeout" || e.kind === "auth" || f.role === "inbox") throw e;
        this.host.log.warning("mail: folder sync failed", { kind: e.kind, role: f.role });
      }
    }
    this.lastFull = this.host.now();
    const a = this.account();
    if (a?.firstSyncDone) { store.saveAccount({ ...a, syncedAt: this.host.now() }); this.host.bump(); }
    this.host.log.info("mail: synced", { folders: wanted.length, new: fresh });
  }

  /** Einen Ordner abgleichen: neue Köpfe holen, Flags und Gelöschtes nachziehen. Gibt die Zahl neuer Nachrichten zurück. */
  async syncFolder(session: MailSession, path: string): Promise<number> {
    const { store } = this.host;
    const folder = store.getFolder(this.id, path);
    const account = this.account();
    if (!folder || !account) return 0;
    const limit = folder.role === "inbox" ? this.host.opts.inboxLimit : this.host.opts.folderLimit;
    const status = await session.status(path);
    // Nur wer den Ordner schon einmal im selben Zustand gesehen hat, kann „neu“ von „noch nie geholt“ unterscheiden.
    const baseline = folder.syncedAt !== undefined && folder.uidValidity === status.uidValidity;
    let changed = false;
    if (folder.uidValidity && folder.uidValidity !== status.uidValidity) { store.deleteFolderMessages(this.id, path); changed = true; }
    const index = store.folderIndex(this.id, path);
    let envelopes: RemoteEnvelope[] = [];
    if (index.size === 0) {
      if (status.total > 0) envelopes = await session.fetchEnvelopes(path, { newest: limit });
    } else {
      let min = Infinity, max = 0;
      for (const uid of index.keys()) { if (uid < min) min = uid; if (uid > max) max = uid; }
      const remote = await session.fetchFlags(path, min);
      const seen = new Set<number>();
      const gone: string[] = [];
      store.transaction(() => {
        for (const r of remote) {
          const known = index.get(r.uid);
          if (!known) continue;
          seen.add(r.uid);
          const unread = !r.flags.includes("\\Seen"), flagged = r.flags.includes("\\Flagged"), answered = r.flags.includes("\\Answered");
          if (known.unread !== unread || known.flagged !== flagged || known.answered !== answered) { store.setFlags(known.id, { unread, flagged, answered }); changed = true; }
        }
        for (const [uid, known] of index) if (!seen.has(uid)) gone.push(known.id);
        if (gone.length > 0) { store.deleteMessages(gone); changed = true; }
      });
      // „n:*“ liefert bei IMAP immer die letzte Nachricht, auch wenn ihre UID kleiner ist.
      if (status.uidNext > max + 1) envelopes = (await session.fetchEnvelopes(path, { fromUid: max + 1 })).filter((e) => e.uid > max);
    }
    const added: MessageRow[] = [];
    if (envelopes.length > 0) {
      store.transaction(() => {
        // Älteste zuerst, damit eine Antwort die Unterhaltung ihrer Vorgängerin findet.
        const leaving = this.host.leaving(this.id, path);
        for (const env of [...envelopes].sort((a, b) => a.date - b.date || a.uid - b.uid)) {
          if (index.has(env.uid) || leaving?.has(env.uid)) continue;
          const row = this.rowFor(account, path, status.uidValidity, env);
          store.upsertMessage(row);
          added.push(row);
        }
      });
      store.trimFolder(this.id, path, limit);
      changed = true;
    }
    if (changed || folder.uidValidity !== status.uidValidity || folder.unread !== status.unread || folder.total !== status.total || folder.syncedAt === undefined) {
      store.saveFolder({ ...folder, uidValidity: status.uidValidity, unread: status.unread, total: status.total, syncedAt: this.host.now() });
      changed = true;
    }
    if (folder.role === "inbox" && account.firstSyncDone && baseline) {
      for (const row of added.slice(-MAIL_EVENTS_PER_SYNC)) {
        if (!row.from.address || sameAddress(row.from.address, account.email)) continue;
        this.host.emit({
          type: "mail.received", accountId: account.id, account: account.email, messageId: row.id, threadId: row.threadId, folder: row.folder,
          from: row.from, to: row.to.map((a) => a.address), subject: row.subject, snippet: row.snippet, receivedAt: row.date, unread: row.unread, hasAttachments: row.hasAttachments,
        });
      }
    }
    if (changed) this.host.bump();
    return added.length;
  }

  private rowFor(account: AccountRow, folder: string, uidValidity: string, env: RemoteEnvelope): MessageRow {
    const { store } = this.host;
    const id = messageIdFor(account.id, folder, uidValidity, env.uid);
    const messageId = env.messageId?.toLowerCase();
    let threadId: string | undefined;
    if (!env.serverThreadId) {
      // Kennt der Zwischenspeicher die Mail, auf die geantwortet wird (oder eine frühere der Kette)? Dann deren Unterhaltung.
      for (const ref of [env.inReplyTo, ...[...env.references].reverse()]) {
        if (!ref) continue;
        threadId = store.threadOfMessageId(account.id, ref);
        if (threadId) break;
      }
      // Dieselbe Mail liegt schon in einem anderen Ordner (Gesendet und Posteingang): dieselbe Unterhaltung.
      if (!threadId && messageId) threadId = store.threadOfMessageId(account.id, messageId);
    }
    threadId ??= threadIdFor(account.id, threadKey(env, id));
    // Antworten, die vor dieser Mail ankamen und nur sie nannten, hängen an einer vorläufigen Unterhaltung – umhängen.
    if (messageId) {
      const provisional = threadIdFor(account.id, "ref:" + messageId);
      if (provisional !== threadId) store.db.run("UPDATE mail_messages SET thread_id = ? WHERE account_id = ? AND thread_id = ?", [threadId, account.id, provisional]);
    }
    const preview = env.preview ? snippetOf(env.preview.html ? htmlToText(env.preview.text) : env.preview.text) : "";
    return {
      id, accountId: account.id, folder, uid: env.uid, threadId, messageId, inReplyTo: env.inReplyTo, references: env.references,
      from: env.from ?? { address: "" }, to: env.to, cc: env.cc, subject: env.subject, snippet: preview, date: env.date,
      unread: !env.flags.includes("\\Seen"), flagged: env.flags.includes("\\Flagged"), answered: env.flags.includes("\\Answered"), hasAttachments: env.hasAttachments,
    };
  }
}

interface Waiter { after: number; done: () => void }

export interface MailAttachmentContent { filename: string; contentType: string; bytes: Uint8Array }

export class MailService implements MailApi {
  readonly store: MailStore;
  private readonly vault: MailVault;
  private readonly transport: MailTransport;
  private readonly log: Logger;
  private readonly now: () => number;
  private readonly host: Host;
  private readonly workers = new Map<string, AccountWorker>();
  private readonly listeners = new Set<(e: MailEvent) => void>();
  private readonly waiters = new Set<Waiter>();
  private readonly recent: { seq: number; event: MailEvent }[] = [];
  /** Alte Kennung → neue nach einem Verschieben (solange der Server läuft), damit eine offene Antwort ihr Ziel findet. */
  private readonly aliases = new Map<string, string>();
  /** Siehe `Host.leaving`: Schlüssel „Konto\nOrdner“. */
  private readonly moving = new Map<string, Set<number>>();
  private readonly loading = new Map<string, Promise<{ body: MessageBody; attachments: ParsedAttachment[] }>>();
  /** Zuletzt gelesene Nachrichten mit den Bytes ihrer Anhänge (klein gehalten) – der Download folgt meist sofort. */
  private readonly parsed = new Map<string, ParsedAttachment[]>();
  private seq: number;
  private started = false;
  private closed = false;
  private bodySaves = 0;

  constructor(private readonly options: MailServiceOptions) {
    this.store = new MailStore(options.db);
    let vault: MailVault;
    try {
      vault = new MailVault(options.keyFile);
    } catch (e) {
      // Schlüsseldatei kaputt oder nicht schreibbar: die Konten bleiben, fragen aber nach dem Passwort (und nach jedem Neustart wieder).
      options.log.error("mail: the key file cannot be used, passwords are kept for this start only", { error: e instanceof Error ? e.name : "unknown" });
      vault = new MailVault();
    }
    this.vault = vault;
    this.transport = options.transport;
    this.log = options.log;
    this.now = options.now ?? Date.now;
    this.seq = Number(this.store.meta("seq") ?? 0) || 0;
    this.host = {
      store: this.store, transport: this.transport, log: this.log, now: this.now,
      opts: {
        pollMs: options.pollMs ?? 60_000, resyncMs: options.resyncMs ?? 15 * 60_000, retryMs: options.retryMs ?? 2_000,
        inboxLimit: options.inboxLimit ?? 500, folderLimit: options.folderLimit ?? 200, bodyCache: options.bodyCache ?? 2_000,
      },
      credentials: (a) => this.credentials(a),
      bump: () => this.bump(),
      emit: (e) => this.emit(e),
      leaving: (accountId, folder) => this.moving.get(accountId + "\n" + folder),
    };
  }

  // MARK: Lebenszyklus

  /** Verbindet alle nicht pausierten Konten. Ohne Konten passiert nichts (kein Netz, keine Zeitgeber). */
  start() {
    if (this.started || this.closed) return;
    this.started = true;
    for (const a of this.store.accounts()) {
      if (a.paused) { if (a.state !== "paused") this.store.saveAccount({ ...a, state: "paused", stateText: undefined }); continue; }
      this.worker(a.id).start();
    }
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    for (const w of this.waiters) w.done();
    await Promise.all([...this.workers.values()].map((w) => w.stop()));
    this.workers.clear();
    this.listeners.clear();
    this.options.db.close();
  }

  /** Neue Mail (und künftige Ereignisse) für Routinen im selben Prozess. Gibt die Funktion zum Abmelden zurück. */
  onEvent(listener: (e: MailEvent) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Aktueller Zähler der Änderungen. */
  get sequence(): number { return this.seq; }

  private worker(id: string): AccountWorker {
    let w = this.workers.get(id);
    if (!w) { w = new AccountWorker(this.host, id); this.workers.set(id, w); }
    return w;
  }

  private async dropWorker(id: string) {
    const w = this.workers.get(id);
    this.workers.delete(id);
    if (w) await w.stop();
  }

  private bump() {
    this.seq++;
    try { this.store.setMeta("seq", String(this.seq)); } catch { /* beim Schließen */ }
    for (const w of [...this.waiters]) w.done();
  }

  private emit(event: MailEvent) {
    this.seq++;
    this.recent.push({ seq: this.seq, event });
    if (this.recent.length > MAIL_EVENT_BUFFER) this.recent.splice(0, this.recent.length - MAIL_EVENT_BUFFER);
    try { this.store.setMeta("seq", String(this.seq)); } catch { /* beim Schließen */ }
    for (const l of [...this.listeners]) {
      try { l(event); } catch (e) { this.log.warning("mail: event listener failed", { error: e instanceof Error ? e.name : "unknown" }); }
    }
    for (const w of [...this.waiters]) w.done();
  }

  private credentials(a: AccountRow): MailCredentials | undefined {
    const sealed = this.store.sealedPassword(a.id);
    const password = sealed ? this.vault.open(a.id, sealed) : undefined;
    return password === undefined ? undefined : { user: a.user, password, imap: a.imap, smtp: a.smtp };
  }

  private requireAccount(id: string): AccountRow {
    const a = this.store.getAccount(id);
    if (!a) throw new MailError("This mail account does not exist.", 404);
    return a;
  }

  private toAccount(a: AccountRow, unread = this.store.inboxUnread()): MailAccount {
    return {
      id: a.id, name: a.name, ...(a.senderName ? { senderName: a.senderName } : {}), email: a.email, user: a.user, imap: a.imap, smtp: a.smtp,
      ...(a.signature ? { signature: a.signature } : {}),
      state: a.paused ? "paused" : a.state, ...(a.stateText && !a.paused ? { stateText: a.stateText } : {}), ...(a.syncedAt !== undefined ? { syncedAt: a.syncedAt } : {}), unread: unread.get(a.id) ?? 0,
    };
  }

  // MARK: Konten

  async accounts(): Promise<MailAccount[]> {
    const unread = this.store.inboxUnread();
    return this.store.accounts().map((a) => this.toAccount(a, unread));
  }

  /** IMAP- und SMTP-Anmeldung prüfen; wirft `MailError` 422 mit dem Feld, das nicht stimmt. */
  private async verify(creds: MailCredentials, email: string) {
    const ctx = { email, imap: creds.imap, smtp: creds.smtp };
    const [imap, smtp] = await Promise.allSettled([
      this.transport.connect(creds).then((s) => s.close().catch(() => undefined)),
      this.transport.verifySmtp(creds),
    ]);
    if (imap.status === "rejected") throw describeFailure(imap.reason, ctx);
    if (smtp.status === "rejected") throw describeFailure(smtp.reason, ctx);
  }

  private static clean(input: MailAccountInput): MailAccountInput {
    const email = input.email.trim();
    return {
      ...input, email, user: input.user?.trim() || email, name: input.name?.trim() || email, senderName: input.senderName?.trim() || undefined,
      imap: { ...input.imap, host: input.imap.host.trim().toLowerCase() }, smtp: { ...input.smtp, host: input.smtp.host.trim().toLowerCase() },
    };
  }

  async testAccount(input: MailAccountInput): Promise<void> {
    const c = MailService.clean(input);
    await this.verify({ user: c.user!, password: c.password, imap: c.imap, smtp: c.smtp }, c.email);
  }

  async addAccount(input: MailAccountInput): Promise<MailAccount> {
    const c = MailService.clean(input);
    const signature = cleanSignature(input.signature);
    if (this.store.accounts().some((a) => sameAddress(a.email, c.email) && a.imap.host === c.imap.host && sameAddress(a.user, c.user!)))
      throw new MailError("This account is already connected.", 409, "email");
    await this.verify({ user: c.user!, password: c.password, imap: c.imap, smtp: c.smtp }, c.email);
    if (this.closed) throw new MailError("The server is shutting down.", 503);
    const id = "a" + randomBytes(9).toString("hex");
    const row: AccountRow = { id, name: c.name!, senderName: c.senderName, email: c.email, user: c.user!, imap: c.imap, smtp: c.smtp, paused: false, state: "connecting", firstSyncDone: false, ...(signature ? { signature } : {}) };
    this.store.saveAccount(row, this.vault.seal(id, c.password));
    this.bump();
    this.log.info("mail: account added", { accounts: this.store.accounts().length });
    if (this.started) this.worker(id).start();
    return this.toAccount(row);
  }

  async updateAccount(id: string, patch: MailAccountPatch): Promise<MailAccount> {
    const old = this.requireAccount(id);
    const next: AccountRow = { ...old };
    if (patch.name !== undefined) next.name = patch.name.trim() || old.email;
    if (patch.senderName !== undefined) next.senderName = patch.senderName.trim() || undefined;
    if (patch.user !== undefined) next.user = patch.user.trim() || old.email;
    if (patch.imap !== undefined) next.imap = { ...patch.imap, host: patch.imap.host.trim().toLowerCase() };
    if (patch.smtp !== undefined) next.smtp = { ...patch.smtp, host: patch.smtp.host.trim().toLowerCase() };
    if (patch.paused !== undefined) next.paused = patch.paused;
    if (patch.signature !== undefined) {
      const signature = cleanSignature(patch.signature);
      if (signature) next.signature = signature; else delete next.signature;
    }
    const same = (a: AccountRow["imap"], b: AccountRow["imap"]) => a.host === b.host && a.port === b.port && a.secure === b.secure;
    const connection = patch.password !== undefined || next.user !== old.user || !same(next.imap, old.imap) || !same(next.smtp, old.smtp);
    let sealed: Uint8Array | undefined;
    if (connection) {
      const password = patch.password ?? this.credentials(old)?.password;
      if (password === undefined) throw new MailError("Enter the password again.", 422, "password");
      await this.verify({ user: next.user, password, imap: next.imap, smtp: next.smtp }, next.email);
      if (patch.password !== undefined) sealed = this.vault.seal(id, patch.password);
    }
    const restart = connection || next.paused !== old.paused;
    if (restart) await this.dropWorker(id);
    if (!this.store.getAccount(id)) throw new MailError("This mail account does not exist.", 404);
    // Ein anderes Postfach hinter demselben Konto: der alte Zwischenspeicher gilt nicht mehr.
    if (next.imap.host !== old.imap.host || next.user !== old.user) {
      for (const f of this.store.folders(id)) this.store.removeFolder(id, f.path);
      next.firstSyncDone = false;
      next.syncedAt = undefined;
    }
    if (restart) { next.state = next.paused ? "paused" : "connecting"; next.stateText = undefined; }
    this.store.saveAccount(next, sealed);
    this.bump();
    if (restart && !next.paused && this.started && !this.closed) this.worker(id).start();
    return this.toAccount(this.requireAccount(id));
  }

  async removeAccount(id: string): Promise<void> {
    this.requireAccount(id);
    await this.dropWorker(id);
    this.store.removeAccount(id);
    for (const [k, v] of this.aliases) if (!this.store.getMessage(v)) this.aliases.delete(k);
    this.parsed.clear();
    this.bump();
    this.log.info("mail: account removed", { accounts: this.store.accounts().length });
  }

  async syncAccount(id: string): Promise<void> {
    const a = this.requireAccount(id);
    if (a.paused) throw new MailError("This account is paused. Resume it to use it.", 409);
    const w = this.worker(id);
    try {
      if (!w.connected) {
        // Verbinden gleicht alles ab; scheitert es, steht der Grund im Konto.
        await w.connect();
        if (!w.connected) {
          const now = this.requireAccount(id);
          throw new MailError(now.stateText ?? "The mail server could not be reached.", now.state === "reconnect" && /password/i.test(now.stateText ?? "") ? 422 : 502);
        }
        return;
      }
      await w.run((s) => w.fullSync(s));
    } catch (e) {
      throw describeFailure(e, a, 502);
    }
  }

  // MARK: Lesen

  async folders(accountId?: string): Promise<MailFolder[]> {
    if (accountId !== undefined) this.requireAccount(accountId);
    const order = (f: FolderRow) => { const i = MAIL_ROLES.indexOf(f.role); return i < 0 ? MAIL_ROLES.length : i; };
    return this.store.folders(accountId)
      .sort((a, b) => a.accountId.localeCompare(b.accountId) || order(a) - order(b) || a.path.localeCompare(b.path))
      .map((f) => ({ accountId: f.accountId, path: f.path, name: f.name, role: f.role, unread: f.unread, total: f.total }));
  }

  private static summary(m: MessageRow): MailMessageSummary {
    return {
      id: m.id, accountId: m.accountId, folder: m.folder, threadId: m.threadId, from: m.from, to: m.to, cc: m.cc, subject: m.subject, snippet: m.snippet,
      date: m.date, unread: m.unread, flagged: m.flagged, answered: m.answered, hasAttachments: m.hasAttachments,
    };
  }

  private static threadSummary(rows: readonly MessageRow[]): MailThreadSummary {
    const newest = rows[rows.length - 1]!;
    const participants: MailThreadSummary["participants"] = [];
    const seen = new Set<string>();
    for (const m of rows) {
      const key = m.from.address.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      participants.push(m.from);
    }
    return {
      id: newest.threadId, accountId: newest.accountId, subject: rows[0]!.subject, participants, snippet: newest.snippet, date: newest.date, count: rows.length,
      unread: rows.some((m) => m.unread), flagged: rows.some((m) => m.flagged), hasAttachments: rows.some((m) => m.hasAttachments), messageIds: rows.map((m) => m.id),
    };
  }

  async threads(query: MailThreadQuery = {}): Promise<{ threads: MailThreadSummary[]; more: boolean }> {
    const limit = Math.min(Math.max(Math.floor(query.limit ?? 50) || 50, 1), 100);
    const where = query.folder?.trim() || "inbox";
    const accounts = query.accountId !== undefined ? [this.requireAccount(query.accountId)] : this.store.accounts();
    const role = roleOf(where);
    const folders: { accountId: string; path: string }[] = [];
    if (role) {
      for (const a of accounts) { const f = this.store.folderByRole(a.id, role); if (f) folders.push({ accountId: a.id, path: f.path }); }
    } else {
      if (query.accountId === undefined) throw new MailError("A folder path needs an account.", 400);
      const f = this.store.getFolder(query.accountId, where);
      if (!f) throw new MailError("This folder does not exist.", 404);
      if (!f.wanted) {
        // Erst jetzt wird der Ordner abgeglichen; die Antwort kommt sofort, die Liste füllt sich über `wait`.
        this.store.saveFolder({ ...f, wanted: true });
        const w = this.workers.get(f.accountId);
        if (w) void w.run((s) => w.syncFolder(s, f.path)).catch(() => undefined);
      }
      folders.push({ accountId: f.accountId, path: f.path });
    }
    const terms = (query.q ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    const groups = this.store.threads({ folders, terms, unread: query.unread, flagged: query.flagged, before: query.before, beforeId: query.beforeId, limit });
    return { threads: groups.slice(0, limit).map((g) => MailService.threadSummary(g)), more: groups.length > limit };
  }

  private resolve(id: string): string {
    let cur = id;
    for (let i = 0; i < 8; i++) { const next = this.aliases.get(cur); if (!next) break; cur = next; }
    return cur;
  }

  private static full(m: MessageRow, body: MessageBody): MailMessage {
    return { ...MailService.summary(m), snippet: m.snippet, bcc: body.bcc, replyTo: body.replyTo, text: body.text, ...(body.html !== undefined ? { html: body.html } : {}), remoteImages: body.remoteImages, attachments: body.attachments };
  }

  /** Inhalt vom Server holen, lesen, zwischenspeichern. Gleichzeitige Anfragen teilen sich einen Abruf. */
  private load(m: MessageRow): Promise<{ body: MessageBody; attachments: ParsedAttachment[] }> {
    const running = this.loading.get(m.id);
    if (running) return running;
    const job = (async () => {
      const w = this.workers.get(m.accountId);
      if (!w) throw new MailError(this.store.getAccount(m.accountId)?.paused ? "This account is paused. Resume it to read this message." : "This account is not connected to its mail server right now.", 503);
      let source: Buffer | undefined;
      try {
        source = await w.run((s) => s.fetchSource(m.folder, m.uid));
      } catch (e) {
        throw describeFailure(e, this.requireAccount(m.accountId), 502);
      }
      if (!source) {
        this.store.deleteMessages([m.id]);
        this.bump();
        throw new MailError("This message is no longer on the mail server.", 404);
      }
      const mail = await parseMail(source);
      const attachments = mail.attachments.map(({ bytes: _bytes, ...meta }) => meta);
      const body: MessageBody = { text: mail.text, html: mail.html, remoteImages: mail.remoteImages, bcc: mail.bcc, replyTo: mail.replyTo, attachments };
      const before = this.store.getMessage(m.id);
      this.store.saveBody(m, body, snippetOf(mail.text));
      if (++this.bodySaves % 50 === 0) this.store.trimBodies(m.accountId, this.host.opts.bodyCache);
      this.remember(m.id, mail.attachments);
      const after = this.store.getMessage(m.id);
      if (before && after && (before.snippet !== after.snippet || before.hasAttachments !== after.hasAttachments)) this.bump();
      return { body, attachments: mail.attachments };
    })().finally(() => this.loading.delete(m.id));
    this.loading.set(m.id, job);
    return job;
  }

  private remember(id: string, attachments: ParsedAttachment[]) {
    this.parsed.delete(id);
    if (attachments.length === 0 || attachments.reduce((n, a) => n + a.bytes.byteLength, 0) > (16 << 20)) return;
    this.parsed.set(id, attachments);
    while (this.parsed.size > 4) this.parsed.delete(this.parsed.keys().next().value!);
  }

  async message(id: string): Promise<MailMessage> {
    const m = this.store.getMessage(this.resolve(id));
    if (!m) throw new MailError("This message does not exist (it may have been moved or deleted).", 404);
    if (m.body) return MailService.full(m, m.body);
    const { body } = await this.load(m);
    return MailService.full(this.store.getMessage(m.id) ?? m, body);
  }

  async thread(id: string): Promise<MailThread> {
    const all = this.store.threadMessages(id);
    if (all.length === 0) throw new MailError("This conversation does not exist (it may have been moved or deleted).", 404);
    const roles = new Map(this.store.folders(all[0]!.accountId).map((f) => [f.path, f.role]));
    // Papierkorb, Spam und Entwürfe gehören nicht in die Unterhaltung – außer sie besteht nur daraus.
    const hidden = (m: MessageRow) => { const r = roles.get(m.folder); return r === "trash" || r === "junk" || r === "drafts"; };
    const visible = all.some((m) => !hidden(m)) ? all.filter((m) => !hidden(m)) : all;
    // Dieselbe Mail in zwei Ordnern (Gmail: Posteingang und Alle Nachrichten) nur einmal; der Posteingang gewinnt.
    const rank = (m: MessageRow) => ["inbox", "sent", "other", "archive", "drafts", "junk", "trash"].indexOf(roles.get(m.folder) ?? "other");
    const byMessageId = new Map<string, MessageRow>();
    const rows: MessageRow[] = [];
    for (const m of visible) {
      const key = m.messageId;
      const twin = key ? byMessageId.get(key) : undefined;
      if (!twin) { if (key) byMessageId.set(key, m); rows.push(m); continue; }
      if (rank(m) < rank(twin)) { rows[rows.indexOf(twin)] = m; byMessageId.set(key!, m); }
    }
    const messages: MailMessage[] = [];
    for (const m of rows) {
      if (m.body) { messages.push(MailService.full(m, m.body)); continue; }
      try {
        const { body } = await this.load(m);
        messages.push(MailService.full(this.store.getMessage(m.id) ?? m, body));
      } catch (e) {
        if (e instanceof MailError && e.status === 404) continue;
        // Nicht erreichbar: lieber die Vorschau zeigen als die ganze Unterhaltung verweigern.
        messages.push(MailService.full(m, { text: m.snippet, remoteImages: false, bcc: [], replyTo: [], attachments: [] }));
      }
    }
    if (messages.length === 0) throw new MailError("This conversation does not exist (it may have been moved or deleted).", 404);
    const kept = rows.filter((m) => messages.some((x) => x.id === m.id)).map((m) => this.store.getMessages([m.id])[0] ?? m);
    return { ...MailService.threadSummary(kept), messages };
  }

  /** Bytes eines Anhangs (für die Route; nicht Teil von `MailApi`). */
  async attachment(messageId: string, attachmentId: string): Promise<MailAttachmentContent> {
    const m = this.store.getMessage(this.resolve(messageId));
    if (!m) throw new MailError("This message does not exist (it may have been moved or deleted).", 404);
    const list = this.parsed.get(m.id) ?? (await this.load(m)).attachments;
    const a = list.find((x) => x.id === attachmentId);
    if (!a) throw new MailError("This attachment does not exist.", 404);
    return { filename: a.filename, contentType: a.contentType, bytes: a.bytes };
  }

  // MARK: Aktionen

  private groups(ids: readonly string[]): { accountId: string; folder: string; rows: MessageRow[] }[] {
    const rows = this.store.getMessages([...new Set(ids.map((i) => this.resolve(i)))]);
    const out = new Map<string, { accountId: string; folder: string; rows: MessageRow[] }>();
    for (const m of rows) {
      const key = m.accountId + "\n" + m.folder;
      let g = out.get(key);
      if (!g) { g = { accountId: m.accountId, folder: m.folder, rows: [] }; out.set(key, g); }
      g.rows.push(m);
    }
    return [...out.values()];
  }

  private requireWorker(accountId: string): AccountWorker {
    const a = this.requireAccount(accountId);
    if (a.paused) throw new MailError("This account is paused. Resume it to use it.", 409);
    const w = this.workers.get(accountId);
    if (!w) throw new MailError("This account is not connected to its mail server right now.", 503);
    return w;
  }

  async setFlags(ids: readonly string[], flags: { unread?: boolean | undefined; flagged?: boolean | undefined }): Promise<void> {
    if (flags.unread === undefined && flags.flagged === undefined) throw new MailError("Nothing to change.", 400);
    const groups = this.groups(ids);
    if (groups.length === 0) throw new MailError("These messages do not exist (they may have been moved or deleted).", 404);
    let failure: unknown;
    for (const g of groups) {
      const changed = g.rows.filter((m) => (flags.unread !== undefined && m.unread !== flags.unread) || (flags.flagged !== undefined && m.flagged !== flags.flagged));
      if (changed.length === 0) continue;
      let w: AccountWorker;
      try { w = this.requireWorker(g.accountId); } catch (e) { failure ??= e; continue; }
      const unreadDelta = flags.unread === undefined ? 0 : changed.filter((m) => m.unread !== flags.unread).length * (flags.unread ? 1 : -1);
      this.store.transaction(() => {
        for (const m of changed) this.store.setFlags(m.id, flags);
        this.store.adjustUnread(g.accountId, g.folder, unreadDelta);
      });
      this.bump();
      const add: string[] = [], remove: string[] = [];
      if (flags.unread !== undefined) (flags.unread ? remove : add).push("\\Seen");
      if (flags.flagged !== undefined) (flags.flagged ? add : remove).push("\\Flagged");
      try {
        await w.run((s) => s.setFlags(g.folder, changed.map((m) => m.uid), { add, remove }));
        // Ein Abgleich, der vor dem Befehl an der Reihe war, hat den alten Stand vom Server zurückgeschrieben – noch einmal setzen.
        const now = new Map(this.store.getMessages(changed.map((m) => m.id)).map((m) => [m.id, m]));
        const stale = changed.filter((m) => { const n = now.get(m.id); return n && ((flags.unread !== undefined && n.unread !== flags.unread) || (flags.flagged !== undefined && n.flagged !== flags.flagged)); });
        if (stale.length > 0) {
          this.store.transaction(() => {
            for (const m of stale) this.store.setFlags(m.id, flags);
            if (flags.unread !== undefined) this.store.adjustUnread(g.accountId, g.folder, stale.filter((m) => now.get(m.id)!.unread !== flags.unread).length * (flags.unread ? 1 : -1));
          });
          this.bump();
        }
      } catch (e) {
        this.store.transaction(() => {
          for (const m of changed) this.store.setFlags(m.id, { unread: m.unread, flagged: m.flagged });
          this.store.adjustUnread(g.accountId, g.folder, -unreadDelta);
        });
        this.bump();
        failure ??= e;
      }
    }
    if (failure) throw this.actionError(failure, groups[0]!.accountId, "The change could not be saved on the mail server.");
  }

  private actionError(e: unknown, accountId: string, fallback: string): MailError {
    if (e instanceof MailError) return e;
    const a = this.store.getAccount(accountId);
    if (e instanceof MailTransportError && a && e.kind !== "other" && e.kind !== "rejected") return describeFailure(e, a, 502);
    return new MailError(fallback, 502);
  }

  /** Zielordner eines Kontos: Rolle oder Pfad. Fehlt das Archiv, wird „Archive“ angelegt. */
  private async destination(w: AccountWorker, accountId: string, to: string): Promise<FolderRow> {
    const role = roleOf(to);
    if (!role) {
      const f = this.store.getFolder(accountId, to);
      if (!f) throw new MailError("The target folder does not exist.", 404);
      return f;
    }
    const known = this.store.folderByRole(accountId, role);
    if (known) return known;
    if (role !== "archive") throw new MailError(`This account has no ${ROLE_NAMES[role]} folder.`, 409);
    const row: FolderRow = { accountId, path: "Archive", name: ROLE_NAMES.archive, role: "archive", uidValidity: "", unread: 0, total: 0, wanted: true };
    await w.run(async (s) => {
      await s.createFolder(row.path);
      this.store.saveFolder(row);
      // Gleich einmal abgleichen: danach ist die UIDVALIDITY bekannt und Verschobenes lässt sich direkt eintragen.
      await w.syncFolder(s, row.path).catch(() => undefined);
    });
    this.bump();
    return this.store.getFolder(accountId, row.path) ?? row;
  }

  async move(ids: readonly string[], to: string): Promise<void> {
    const target = to.trim();
    if (!target) throw new MailError("Choose where to move the messages.", 400);
    const groups = this.groups(ids);
    if (groups.length === 0) throw new MailError("These messages do not exist (they may have been moved or deleted).", 404);
    let failure: unknown;
    for (const g of groups) {
      try {
        const w = this.requireWorker(g.accountId);
        const dest = await this.destination(w, g.accountId, target);
        if (dest.path === g.folder) continue;
        // Mit Inhalt merken, damit ein Zurückstellen nichts verliert.
        const full = g.rows.map((m) => this.store.getMessage(m.id) ?? m);
        const unread = full.filter((m) => m.unread).length;
        const key = g.accountId + "\n" + g.folder;
        const leaving = this.moving.get(key) ?? new Set<number>();
        this.moving.set(key, leaving);
        for (const m of full) leaving.add(m.uid);
        const settled = () => { for (const m of full) leaving.delete(m.uid); if (leaving.size === 0) this.moving.delete(key); };
        this.store.transaction(() => {
          this.store.deleteMessages(full.map((m) => m.id));
          this.store.adjustUnread(g.accountId, g.folder, -unread);
          this.store.db.run("UPDATE mail_folders SET total = max(0, total - ?) WHERE account_id = ? AND path = ?", [full.length, g.accountId, g.folder]);
        });
        this.bump();
        let map: Map<number, number> | undefined;
        try {
          map = await w.run((s) => s.move(g.folder, full.map((m) => m.uid), dest.path));
          settled();
        } catch (e) {
          settled();
          this.store.transaction(() => {
            for (const m of full) this.store.upsertMessage(m);
            this.store.adjustUnread(g.accountId, g.folder, unread);
            this.store.db.run("UPDATE mail_folders SET total = total + ? WHERE account_id = ? AND path = ?", [full.length, g.accountId, g.folder]);
          });
          this.bump();
          throw e;
        }
        const now = this.store.getFolder(g.accountId, dest.path) ?? dest;
        if (map && now.uidValidity) {
          // Der Server hat die neuen UIDs genannt: gleich am Ziel eintragen (kein „neue Mail“ beim nächsten Abgleich).
          this.store.transaction(() => {
            for (const m of full) {
              const uid = map!.get(m.uid);
              if (uid === undefined) continue;
              const id = messageIdFor(g.accountId, dest.path, now.uidValidity, uid);
              this.store.upsertMessage({ ...m, id, folder: dest.path, uid });
              this.aliases.set(m.id, id);
            }
            this.store.adjustUnread(g.accountId, dest.path, unread);
            this.store.db.run("UPDATE mail_folders SET total = total + ? WHERE account_id = ? AND path = ?", [full.length, g.accountId, dest.path]);
          });
          while (this.aliases.size > 500) this.aliases.delete(this.aliases.keys().next().value!);
          this.bump();
        } else if (now.wanted) {
          void w.run((s) => w.syncFolder(s, dest.path)).catch(() => undefined);
        }
      } catch (e) {
        failure ??= e;
      }
    }
    if (failure) throw this.actionError(failure, groups[0]!.accountId, "The messages could not be moved on the mail server.");
  }

  private async outgoing(input: MailSendInput, account: AccountRow, needRecipients: boolean) {
    const to = input.to ?? [], cc = input.cc ?? [], bcc = input.bcc ?? [];
    if (needRecipients && to.length + cc.length + bcc.length === 0) throw new MailError("Add at least one recipient.", 400);
    let original: MessageRow | undefined;
    if (input.replyTo) {
      original = this.store.getMessage(this.resolve(input.replyTo));
      if (!original || original.accountId !== account.id) throw new MailError("The message you are replying to was not found (it may have been moved or deleted).", 404);
    }
    // HTML-Fassung (Signatur mit Branding): wie fremdes HTML bereinigen – sie kommt aus der App oder von einem Agenten.
    const html = input.html?.trim() ? sanitizeMailHtml(input.html, { httpsImagesOnly: true }).html.trim() : "";
    const compose = {
      from: account.senderName ? { name: account.senderName, address: account.email } : { address: account.email },
      to, cc, bcc, subject: input.subject, text: input.text, ...(html ? { html } : {}), messageId: newMessageId(account.email), date: new Date(this.now()),
      ...(original?.messageId ? { inReplyTo: original.messageId, references: [...original.references.filter((r) => r.toLowerCase() !== original!.messageId), original.messageId].slice(-30) } : {}),
    };
    return { compose, original, recipients: [...new Set([...to, ...cc, ...bcc].map((a) => a.address.trim()).filter(Boolean))] };
  }

  async send(input: MailSendInput): Promise<void> {
    const account = this.requireAccount(input.accountId);
    if (account.paused) throw new MailError("This account is paused. Resume it to send mail.", 409);
    const creds = this.credentials(account);
    if (!creds) throw new MailError("The saved password can no longer be read. Enter it again in the account settings.", 409, "password");
    const { compose, original, recipients } = await this.outgoing(input, account, true);
    const raw = await composeMail(compose);
    try {
      await this.transport.sendMail(creds, { from: account.email, to: recipients, raw });
    } catch (e) {
      this.log.warning("mail: send failed", { kind: e instanceof MailTransportError ? e.kind : "other" });
      throw describeFailure(e, account, 502);
    }
    this.log.info("mail: sent", { recipients: recipients.length, reply: !!original });
    // Ab hier ist die Mail verschickt – was jetzt scheitert, darf den Aufruf nicht mehr scheitern lassen.
    const w = this.workers.get(account.id);
    if (original && !original.answered) {
      this.store.setFlags(original.id, { answered: true });
      this.bump();
      if (w) void w.run((s) => s.setFlags(original.folder, [original.uid], { add: ["\\Answered"] })).catch((e: unknown) => this.log.warning("mail: could not mark as answered", { error: e instanceof MailTransportError ? e.kind : "other" }));
    }
    const sent = this.store.folderByRole(account.id, "sent");
    if (w && sent && !providerStoresSent(account.imap.host, account.smtp.host, this.store.folders(account.id).map((f) => f.path))) {
      const copy = compose.bcc.length > 0 ? await composeMail(compose, { keepBcc: true }) : raw;
      void w.run(async (s) => { await s.append(sent.path, copy, ["\\Seen"]); await w.syncFolder(s, sent.path); })
        .catch((e: unknown) => this.log.warning("mail: could not store the sent copy", { error: e instanceof MailTransportError ? e.kind : "other" }));
    } else if (w && sent) {
      void w.run((s) => w.syncFolder(s, sent.path)).catch(() => undefined);
    }
  }

  async saveDraft(input: MailSendInput): Promise<void> {
    const account = this.requireAccount(input.accountId);
    const w = this.requireWorker(account.id);
    const { compose } = await this.outgoing(input, account, false);
    const raw = await composeMail(compose, { keepBcc: true });
    try {
      await w.run(async (s) => {
        let drafts = this.store.folderByRole(account.id, "drafts");
        if (!drafts) {
          drafts = { accountId: account.id, path: "Drafts", name: ROLE_NAMES.drafts, role: "drafts", uidValidity: "", unread: 0, total: 0, wanted: true };
          await s.createFolder(drafts.path);
          this.store.saveFolder(drafts);
        }
        await s.append(drafts.path, raw, ["\\Draft", "\\Seen"]);
        await w.syncFolder(s, drafts.path).catch(() => undefined);
      });
    } catch (e) {
      throw this.actionError(e, account.id, "The draft could not be saved on the mail server.");
    }
    this.bump();
  }

  // MARK: Long-Poll

  async wait(after: number, opts: { timeoutSeconds?: number | undefined; signal?: AbortSignal | undefined } = {}): Promise<MailChanges> {
    const reply = (): MailChanges => ({ seq: this.seq, events: this.recent.filter((r) => r.seq > after).map((r) => r.event) });
    // `after` größer als der Zähler: der Zwischenspeicher wurde gelöscht – sofort antworten, der Client fängt neu an.
    if (this.seq !== after || opts.signal?.aborted || this.closed) return reply();
    const seconds = opts.timeoutSeconds;
    const timeout = Math.min(Math.max(seconds !== undefined && Number.isFinite(seconds) ? seconds : 25, 1), MAX_WAIT_SECONDS) * 1000;
    return new Promise((resolve) => {
      const waiter: Waiter = {
        after,
        done: () => {
          this.waiters.delete(waiter);
          clearTimeout(timer);
          opts.signal?.removeEventListener("abort", waiter.done);
          resolve(reply());
        },
      };
      const timer = setTimeout(waiter.done, timeout);
      opts.signal?.addEventListener("abort", waiter.done);
      this.waiters.add(waiter);
    });
  }
}
