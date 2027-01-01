// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: der Dienst hinter /mail/v1 – erfüllt `MailApi` aus @based/brain/mail. Je Konto hält ein Arbeiter eine
// IMAP-Sitzung, gleicht Ordner und Köpfe in den Zwischenspeicher ab (`store.ts`), wartet auf neue Mail (IDLE, dazu
// regelmäßiges Nachfragen) und meldet sie als `mail.received`. Inhalte werden erst geholt, wenn jemand eine Mail
// öffnet, bei neuer Mail kleine gleich im Voraus. Aktionen ändern zuerst den Zwischenspeicher, dann den Server; scheitert der, wird zurückgestellt.
// Ins Protokoll kommen nur Zähler und Fehlerarten – nie Adressen, Betreffs, Inhalte oder Passwörter.
import { randomBytes } from "node:crypto";
import { CalDavError, GOOGLE_CALENDAR_SIGN_IN } from "@based/brain/calendar";
import { GoogleContactsBook } from "../google-contacts.js";
import { googleWorkspace, grantedService, type WorkspaceRequest } from "./workspace.js";
import { configuredClient, GmailOAuth, gmailSettings, isGmail, readGrant, sealGrant, type GmailAccess, type GmailGrant, type GmailStart } from "./gmail.js";
import { MAIL_IMPORT_FOLDER, mailImportDestination, type MailAddress, type MailImportTarget, type MailImportResult } from "@based/brain/mail";
import { prepareImport } from "./archive.js";
import {
  htmlToText, MAIL_ROLES, MAIL_SIGNATURE_LIMIT, SIGNATURE_CONTEXTS, MailError, signatureTextFromHtml, snippetOf,
  type MailAccount, type MailAccountInput, type MailAccountPatch, type MailApi, type MailChanges, type MailEvent, type MailFlagColor, type MailListOptions, type MailFolder, type MailFolderRole,
  type MailMarkChange, type MailMessage, type MailMoved, type MailMessageSummary, type MailReminderEvent, type MailSavedInput, type MailSavedSearch, savedIDOf, type MailSender, type MailSenderPatch, type MailSendInput, type MailInvite, type MailInviteAnswer, type MailUnsubscribe, type MailSignature, type ReviewSend, type MailThread, type MailThreadOptions, type MailThreadQuery, type MailThreadSummary,
} from "@based/brain/mail";
import type { MailContact } from "@based/brain/crm";
import type { SqlDatabase } from "@based/sync";
import type { Logger } from "../log.js";
import { composeMail, newMessageId, parseMail, threadIdFor, threadKey, type ParsedAttachment, type ComposeInput } from "./message.js";
import { assignRoles, providerStoresSent, ROLE_NAMES } from "./roles.js";
import { sanitizeMailHtml } from "./sanitize.js";
import { driveRequest } from "../google-drive.js";
import type { GoogleDriveRelay } from "../shared-accounts.js";
import { invitationReply, type Invitation } from "@based/brain/calendar";
import { BODY_VERSION, MailStore, MailVault, messageIdFor, type AccountRow, type FolderRow, type MessageBody, type MessageRow } from "./store.js";
import type { AgentAddress } from "./agent-address.js";
import type { MailRoutines } from "./routines.js";
import { DeliveryQueue } from "./delivery.js";
import { flagColorChange, flagColorIndex, flagColorName, flagColorOf } from "./flags.js";
import { MailSaved } from "./saved.js";
import { parseSearch, remoteSearches, type SearchQuery } from "./search.js";
import { expectsReply, FOLLOW_UP_AFTER, MailMarks, type DueReminder } from "./marks.js";
import { postOneClick } from "./unsubscribe.js";
import * as review from "./review.js";
import { type RemoteSearch, definitelyNotSent, MailTransportError, type MailCredentials, type MailSession, type MailTransport, type RemoteEnvelope } from "./transport.js";

/** Uhren gehen falsch: ein Datum aus der Zukunft bliebe für immer das letzte. Dann gilt der Eingang, sonst nichts. */
const CLOCK_SLACK_MS = 10 * 60_000;
const contactTime = (env: RemoteEnvelope, now: number) => [env.date, env.receivedAt].find((t): t is number => t !== undefined && t <= now + CLOCK_SLACK_MS);

const deliveryRoute = (a: AccountRow) => JSON.stringify([a.email, a.user, a.imap.host, a.smtp.host, a.smtp.port, a.smtp.secure]);

export interface MailServiceOptions {
  googleFetch?: typeof fetch | undefined;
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
  /** Inhalte neu eingetroffener Mails, die im Voraus kommen, je Abgleich (Standard 10; 0: erst beim Öffnen). */
  prefetch?: number | undefined;
  /** Höchstens so viele gleichzeitig wartende `wait`-Anfragen (Standard 1000). */
  waitLimit?: number | undefined;
  /** Für Tests: der Aufruf an die Liste beim Abbestellen. Gibt den HTTP-Status zurück. */
  unsubscribePost?: ((url: string) => Promise<number>) | undefined;
}

export const MAIL_EVENT_BUFFER = 200;
/** Höchstens so viele `mail.received` je Abgleich (nach langer Pause kämen sonst Hunderte auf einmal). */
export const MAIL_EVENTS_PER_SYNC = 50;
const MAX_RETRY_MS = 5 * 60_000;
/** Nach so vielen Fehlversuchen in Folge gilt das Konto als „reconnect“ (Based versucht es weiter). */
const FAILURES_UNTIL_RECONNECT = 4;
/** So lange bleiben Suchtreffer und nachgeladene ältere Mails im Zwischenspeicher, nachdem zuletzt welche dazukamen. */
const EXTRA_KEEP_MS = 3 * 24 * 3600_000;
/** Köpfe je Nachladen älterer Mails und höchste Zahl an Treffern einer Server-Suche je Ordner. */
const OLDER_PAGE = 200, REMOTE_HITS = 200;
/** Länger wartet eine Liste nicht auf den Mailserver; die Suche läuft weiter, und die Liste füllt sich über `wait`. */
const REMOTE_WAIT_MS = 8_000;
/** So lange gilt eine Server-Suche als frisch (dieselbe Frage fragt den Mailserver nicht noch einmal). */
const REMOTE_SEARCH_FRESH_MS = 60_000;
/** So lange bleibt eine Server-Suche in der Schlange, nachdem ihre ersten Treffer schon hinausgingen: gleich fragt die App nach dem Rest. */
const REMOTE_SEARCH_GRACE_MS = 5_000;
/** So lange wird versucht, die Kopie einer gesendeten Mail in „Sent“ abzulegen. */
const COPY_KEEP_MS = 7 * 24 * 3600_000;
/** Adressvorschläge: so lange gilt die Auswertung der Köpfe, so viele neueste Köpfe zählen. */
const CORRESPONDENTS_FRESH_MS = 30_000;
const CORRESPONDENTS_ROWS = 20_000;
const AUTOMATIC_SENDER = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster|bounces?|notifications?|newsletter)\b|[+=]bounce|^bounce/i;

/** Suchwörter der Liste als Bedingungen für den Mailserver; `words`: freie Wörter, die im Text stehen müssen. */
export function remoteCriteria(terms: readonly string[]): { criteria: RemoteSearch[]; words: string[] } {
  const criteria: RemoteSearch[] = [], words: string[] = [];
  for (const raw of terms) {
    const term = raw.toLowerCase();
    if (term === "has:attachment") continue; // kennt IMAP nicht; der Zwischenspeicher filtert danach
    if (term === "is:flagged") criteria.push({ flagged: true });
    else if (term === "is:unread") criteria.push({ unread: true });
    else if (term === "is:read") criteria.push({ unread: false });
    else if (term === "is:answered") criteria.push({ answered: true });
    else {
      const date = term.match(/^(before|after):(\d{4}-\d{2}-\d{2})$/);
      const field = term.match(/^(from|to|subject):(.+)$/);
      if (date && Number.isFinite(Date.parse(date[2]!))) criteria.push(date[1] === "before" ? { before: Date.parse(date[2]!) } : { since: Date.parse(date[2]!) });
      else if (field) criteria.push({ [field[1] as "from" | "to" | "subject"]: field[2]! });
      else { criteria.push({ text: term }); words.push(term); }
    }
  }
  return { criteria, words };
}
const MAX_WAIT_SECONDS = 55;
/** So viele Köpfe stehen beim ersten Abgleich eines Ordners sofort da, bevor der Rest folgt (eine Seite der Liste). */
const FIRST_PAGE = 50;
/** So lange wartet das Öffnen einer Mail auf einen laufenden Auftrag, bevor es eine zweite Verbindung nimmt. */
const HELPER_AFTER_MS = 250;
/** Ungenutzt schließt die zweite Verbindung nach dieser Zeit; ließ der Anbieter keine zu, bleibt sie so lange aus. */
const HELPER_IDLE_MS = 60_000, HELPER_RETRY_MS = 10 * 60_000;
/** Spätestens nach dieser Zeit werden die Flags auch dann gelesen, wenn der Server „nichts geändert“ meldet. */
const FLAGS_FRESH_MS = 60 * 60_000;
/** Inhalte neuer Mails im Posteingang, die im Voraus kommen: je Abgleich höchstens so viele, so große. */
const PREFETCH = 10, PREFETCH_BYTES = 256 << 10;

/** Reihenfolge der Aufträge eines Kontos: was jemand gerade öffnet, dann Aktionen und neue Mail, dann Abgleich und Suche, zuletzt Vorausholen. */
const READ = 0, ACTION = 1, SYNC = 2, IDLE = 3;
/** Wer so lange wartet, kommt vor allem Späteren dran (nur das Vorausholen nicht): sonst hielte ständiges Lesen den Abgleich auf. */
const JOB_AGE_MS = 15_000;
/** So viele Aufträge eines Kontos dürfen warten; ein Auftrag umfasst beliebig viele Mails eines Ordners. */
const MAX_JOBS = 5_000;
/** So viele Geräte und Fenster dürfen zugleich auf Neues warten. */
const MAX_WAITERS = 1_000;
interface Job { rank: number; at: number; go: (session: MailSession) => Promise<unknown>; fail: (e: unknown) => void }

const APP_PASSWORD_HOSTS: readonly { test: RegExp; hint: string }[] = [
  { test: /(^|[.@])(gmail|googlemail)\.com$/i, hint: "Choose Sign in with Google or use a Gmail app password (Google Account → Security → 2-Step Verification → App passwords)." },
  { test: /(^|[.@])infomaniak\.com$/i, hint: "Infomaniak needs a device password for this address: in the Infomaniak Manager open Mail Service → your domain → the address → Devices → Add a device, then paste the new password here." },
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
  // Ausdrückliche Ablehnungen mit bekanntem Grund: sagen, was los ist und was zu tun ist.
  const who = e.recipients?.length ? e.recipients.join(", ") : undefined;
  switch (e.reason) {
    case "mailbox-full": return new MailError(`The mailbox of ${who ?? "a recipient"} is full, so the message was not accepted. Nothing was sent. Reach them another way or try again later.`, status);
    case "unknown-recipient": return new MailError(`The mail server does not know ${who ?? "one of the recipients"}. Nothing was sent. Check the address.`, status);
    case "too-large": return new MailError("The message is too large for the mail server. Nothing was sent. Remove or shrink attachments and send again.", status);
    case "temporary": return new MailError(`The mail server (${server.host}) is not accepting messages right now. Nothing was sent. Try again in a few minutes.`, status);
    case "own-quota": return new MailError(`Your mailbox on ${server.host} is full. Delete or move mail there to make room, then try again.`, status);
    default:
  }
  switch (e.kind) {
    case "oversize": return new MailError("The complete message exceeds the server download limit. Open it in your provider’s mail app.", 413);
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

interface KnownAddress { name?: string | undefined; address: string; score: number; last: number }

type Host = {
  routines?: MailRoutines;
  agentAddress?: AgentAddress;
  store: MailStore;
  transport: MailTransport;
  log: Logger;
  now: () => number;
  opts: { pollMs: number; resyncMs: number; retryMs: number; inboxLimit: number; folderLimit: number; bodyCache: number };
  credentials(account: AccountRow): MailCredentials | undefined;
  bump(): void;
  emit(event: MailEvent): void;
  marks: MailMarks;
  /** Neue Mail von einem blockierten Absender aus dem Posteingang räumen. */
  block(ids: string[], done: () => void): void;
  /** Eine eigene Mail ist neu in „Sent“ (Nachfassen). */
  sent(row: MessageRow, env: RemoteEnvelope): void;
  /** Was gespeicherte Suchen mit neuer Mail im Posteingang vorhaben; `false`: nichts, sie bleibt, wie sie ist. `done`: erledigt. */
  sort(row: MessageRow, done: () => void): boolean;
  /** Diese Mails sind neu im Posteingang: ihre Inhalte im Voraus holen. */
  prefetch(ids: readonly string[]): void;
  /** Mit wem gemailt wurde (`bindContacts`). */
  contacts(seen: MailContact[]): void;
  /** Kopien gesendeter Mails, die noch nicht in „Sent“ liegen, dort ablegen. */
  copies(accountId: string): void;
  /** UIDs, die gerade verschoben werden (im Zwischenspeicher schon weg, auf dem Server noch da) – der Abgleich lässt sie aus. */
  leaving(accountId: string, folder: string): ReadonlySet<number> | undefined;
};

/** Hält die Sitzung eines Kontos, gleicht ab und führt Aufträge nacheinander aus. */
class AccountWorker {
  private session: MailSession | undefined;
  private connecting: Promise<void> | undefined;
  /** Nur die Anmeldung; danach dürfen Aufträge laufen, auch wenn der erste Abgleich noch dauert. */
  private opening: Promise<void> | undefined;
  private readonly jobs: Job[] = [];
  private busy = false;
  private syncing: Promise<unknown> = Promise.resolve();
  private queuedSync: Promise<void> | undefined;
  /** Neue Mails, die gerade eingeordnet werden (`mail_arrivals` ohne sie: liegen geblieben). */
  private readonly handling = new Set<string>();
  private helper: { session: MailSession; timer?: ReturnType<typeof setTimeout> | undefined; users: number } | undefined;
  private openingHelper: Promise<void> | undefined;
  private noHelperUntil = 0;
  /** Stand je Ordner beim letzten vollständigen Lesen der Flags; ist der Server noch dort, gibt es nichts zu lesen. */
  private readonly seen = new Map<string, { state: string; at: number }>();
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
    this.dropHelper();
    if (s) await s.close().catch(() => undefined);
    await this.connecting?.catch(() => undefined);
  }

  private account(): AccountRow | undefined {
    return this.host.store.getAccount(this.id);
  }

  /** Stand des Kontos vermerken. Lässt er sich nicht speichern, geht es trotzdem weiter: Verbinden und Aufträge hängen nicht daran. */
  private setState(state: AccountRow["state"], stateText?: string) {
    try { this.saveState(state, stateText); } catch (e) { this.host.log.warning("mail: could not store the account state", { error: e instanceof Error ? e.name : "unknown" }); }
  }

  private saveState(state: AccountRow["state"], stateText?: string, more: Partial<AccountRow> = {}) {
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
    const login = this.login();
    this.opening = login.then(() => undefined, () => undefined).finally(() => { this.opening = undefined; });
    this.connecting = login.then((session) => (session ? this.firstSync(session) : undefined)).catch((e: unknown) => {
      this.host.log.warning("mail: could not connect", { error: e instanceof Error ? e.name : "unknown" });
      if (!this.session) this.retry("The connection to the mail server could not be set up.");
    }).finally(() => { this.connecting = undefined; });
    return this.connecting;
  }

  private async login(): Promise<MailSession | undefined> {
    const account = this.account();
    if (!account || account.paused) return;
    const creds = this.host.credentials(account);
    if (!creds) {
      this.setState("reconnect", this.host.store.sealedPassword(this.id)?.[0] === 2
        ? "Sign in with Google again." : "The saved password can no longer be read. Enter it again.");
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
    return session;
  }

  private async firstSync(session: MailSession) {
    try {
      await this.fullSync();
      if (this.session !== session) return;
      this.saveState("connected", undefined, { syncedAt: this.host.now(), firstSyncDone: true });
      this.failures = 0;
      const inbox = this.host.store.folderByRole(this.id, "inbox");
      this.host.routines?.flush(this.id);
      if (inbox) {
        const stop = await session.watch(inbox.path, () => this.poke());
        if (this.session !== session || this.stopped) { stop(); return; }
        this.stopWatch = stop;
        this.poke(); // A delivery may have raced the first scan and IDLE registration.
      }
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
      this.setState("reconnect", this.host.store.sealedPassword(this.id)?.[0] === 2 ? "Sign in with Google again." : stateTextFor(e, account));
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
    // Der abgebrochene Versuch kann noch auslaufen (etwa die wartende Verbindung): erst danach zählt ein neuer.
    const timer = setTimeout(() => { this.retryTimer = undefined; void (this.connecting ?? Promise.resolve()).then(() => this.connect()); }, delay);
    timer.unref?.();
    this.retryTimer = timer;
  }

  /** Die Sitzung ist weg: aufräumen und neu verbinden. */
  private lost(session: MailSession, cause?: unknown) {
    if (this.session !== session) return;
    this.session = undefined;
    this.dropHelper();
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
      void (full ? this.fullSync() : this.syncInbox()).catch(() => undefined).finally(() => this.schedulePoll());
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

  /** „Sent“ jetzt abgleichen, sonst käme es erst mit dem vollen Abgleich dran. */
  syncSent(): Promise<void> {
    return this.run(async (s) => { const sent = this.host.store.folderByRole(this.id, "sent"); if (sent) await this.syncFolder(s, sent.path); }, SYNC);
  }

  private syncInbox(): Promise<void> {
    return this.run(async (s) => { const inbox = this.host.store.folderByRole(this.id, "inbox"); if (inbox) await this.syncFolder(s, inbox.path); });
  }

  /**
   * Einen Auftrag mit der Sitzung ausführen, nacheinander; `rank`: wer vorgeht, bei gleichem Rang der Reihe nach. Ohne
   * Sitzung: `MailError` 503 mit dem Grund. Bricht die Verbindung dabei ab, wird neu verbunden; der Auftrag scheitert
   * trotzdem (der Aufrufer stellt zurück).
   */
  run<T>(job: (session: MailSession) => Promise<T>, rank = ACTION): Promise<T> {
    return this.enqueue(job, rank).done;
  }

  /** Wie `run`; `waits`: läuft noch nicht. `take` nimmt ihn dann wieder aus der Reihe. */
  private enqueue<T>(job: (session: MailSession) => Promise<T>, rank: number): { done: Promise<T>; waits: () => boolean; take: () => boolean } {
    let entry!: Job;
    const done = new Promise<T>((resolve, reject) => { entry = { rank, at: this.host.now(), go: async (session) => { resolve(await job(session)); }, fail: reject }; });
    if (this.jobs.length >= MAX_JOBS) entry.fail(new MailError("This account has too much to do right now. Try again in a moment.", 503));
    else this.jobs.push(entry);
    void this.pump();
    return { done, waits: () => this.jobs.includes(entry), take: () => { const i = this.jobs.indexOf(entry); if (i >= 0) this.jobs.splice(i, 1); return i >= 0; } };
  }

  private async pump() {
    if (this.busy) return;
    this.busy = true;
    try {
      // Erst einen Schritt abgeben: was im selben Zug angemeldet wird, entscheidet mit über die Reihenfolge.
      await undefined;
      while (this.jobs.length > 0) {
        if (!this.session && this.opening) { await this.opening; continue; }
        let next = 0;
        const now = this.host.now(), rank = (j: Job) => (j.rank !== IDLE && now - j.at >= JOB_AGE_MS ? READ : j.rank);
        for (let i = 1; i < this.jobs.length; i++) if (rank(this.jobs[i]!) < rank(this.jobs[next]!)) next = i;
        const job = this.jobs.splice(next, 1)[0]!;
        const session = this.session;
        try {
          if (!session) throw this.notConnected();
          await job.go(session);
        } catch (e) {
          // Wer auf den Auftrag wartet, bekommt seine Antwort auch dann, wenn das Aufräumen scheitert.
          try {
            if (session && e instanceof MailTransportError && (e.kind === "network" || e.kind === "timeout" || e.kind === "auth")) this.lost(session, e);
          } catch (other) {
            this.host.log.warning("mail: could not close the connection cleanly", { error: other instanceof Error ? other.name : "unknown" });
          }
          job.fail(e);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  /**
   * Lesen, auf das jemand wartet: geht allem Wartenden vor. Hält ein laufender Auftrag (Suche, großer Anhang, ganzer
   * Ordner) länger auf, übernimmt eine zweite Verbindung – höchstens eine je Konto, nur bei Bedarf offen. Kann oder weiß
   * sie es nicht sicher (`sure`), entscheidet die erste. `job` muss sich wiederholen lassen.
   */
  read<T>(job: (session: MailSession) => Promise<T>, sure: (result: T) => boolean): Promise<T> {
    const direct = !this.busy;
    const first = this.enqueue(job, READ);
    if (direct) return first.done;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (first.waits()) void this.withHelper(async (session) => {
          if (!first.take()) return;
          let result: T | undefined, known = false;
          try { result = await job(session); known = sure(result); } catch (e) {
            if (e instanceof MailTransportError && e.kind !== "other") this.dropHelper();
          }
          if (known) resolve(result as T);
          else this.run(job, READ).then(resolve, reject);
        });
      }, this.helper ? 0 : HELPER_AFTER_MS);
      first.done.then(resolve, reject).finally(() => clearTimeout(timer));
    });
  }

  private async withHelper(work: (session: MailSession) => Promise<void>) {
    if (!this.helper) await (this.openingHelper ??= this.openHelper().finally(() => { this.openingHelper = undefined; }));
    const h = this.helper;
    if (!h) return;
    if (h.timer) clearTimeout(h.timer);
    h.users++;
    await work(h.session);
    if (--h.users > 0 || this.helper !== h) return;
    h.timer = setTimeout(() => { if (this.helper === h) this.dropHelper(); }, HELPER_IDLE_MS);
    h.timer.unref?.();
  }

  private async openHelper() {
    if (this.stopped) return;
    const account = this.account(), main = this.session;
    const creds = account && main && this.host.now() >= this.noHelperUntil ? this.host.credentials(account) : undefined;
    if (!creds) return;
    try {
      const session = await this.host.transport.connect(creds);
      if (this.stopped || this.session !== main) { void session.close().catch(() => undefined); return; }
      const h = { session, users: 0 };
      session.onClose(() => { if (this.helper === h) this.helper = undefined; });
      this.helper = h;
    } catch {
      // Mehr Verbindungen gibt der Anbieter nicht her: ohne geht es auch, nur langsamer.
      this.noHelperUntil = this.host.now() + HELPER_RETRY_MS;
    }
  }

  private dropHelper() {
    const h = this.helper;
    this.helper = undefined;
    if (!h) return;
    if (h.timer) clearTimeout(h.timer);
    void h.session.close().catch(() => undefined);
  }

  private notConnected(): MailError {
    const a = this.account();
    if (a?.paused) return new MailError("This account is paused. Resume it to use it.", 409);
    return new MailError(a?.stateText ? `This account is not connected. ${a.stateText}` : "This account is not connected to its mail server right now.", 503);
  }

  // MARK: Abgleich

  /** Ordnerliste und alle gewünschten Ordner (Posteingang zuerst), jeder als eigener Auftrag: dazwischen kommt anderes dran. */
  fullSync(): Promise<void> {
    // Einer, der noch nicht begonnen hat, gilt für alle, die inzwischen fragen.
    if (this.queuedSync) return this.queuedSync;
    const next = this.queuedSync = this.syncing.then(() => { this.queuedSync = undefined; return this.syncAll(); });
    this.syncing = next.catch(() => undefined);
    return next;
  }

  private async syncAll() {
    const { store } = this.host;
    const remote = (await this.run((s) => s.listFolders(), SYNC)).filter((f) => !f.flags.some((x) => /^\\(noselect|nonexistent)$/i.test(x)));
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
        fresh += await this.run((s) => this.syncFolder(s, f.path), SYNC);
      } catch (e) {
        // Ein einzelner Ordner, den der Server nicht hergibt, hält die anderen nicht auf; ohne Verbindung geht nichts.
        if (!(e instanceof MailTransportError) || e.kind === "network" || e.kind === "timeout" || e.kind === "auth" || f.role === "inbox") throw e;
        this.host.log.warning("mail: folder sync failed", { kind: e.kind, role: f.role });
      }
    }
    for (const f of wanted) if (store.dropExtras(this.id, f.path, this.host.now() - EXTRA_KEEP_MS)) { store.setMeta(`older-floor/${this.id}/${f.uidValidity}/${f.path}`, ""); changed = true; }
    if (this.host.marks.prune(this.id)) changed = true;
    this.host.copies(this.id);
    if (changed) this.host.bump();
    this.lastFull = this.host.now();
    // Auch, wer erst nach seiner Mail angelegt wurde (oder die Mail lag schon vor diesem Stand der App hier), rückt vor.
    this.host.contacts(store.contacts(this.id, this.lastFull + CLOCK_SLACK_MS));
    const a = this.account();
    if (a?.firstSyncDone) { store.saveAccount({ ...a, syncedAt: this.host.now() }); this.host.bump(); }
    this.host.log.info("mail: synced", { folders: wanted.length, new: fresh });
  }

  /** Based hat in diesem Ordner selbst etwas geändert: beim nächsten Abgleich nachsehen, ob es so angekommen ist. */
  touched(path: string) { this.seen.delete(path); }

  /**
   * Einen Ordner abgleichen: neue Köpfe holen und melden, danach Flags und Gelöschtes nachziehen (nur, wenn der Server
   * nicht „nichts geändert“ sagt). Gibt die Zahl neuer Nachrichten zurück.
   */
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
    const reset = !!folder.uidValidity && folder.uidValidity !== status.uidValidity;
    const known = reset && folder.role === "inbox" ? new Set(store.db.all(
      "SELECT message_id FROM mail_messages WHERE account_id=? AND folder=?", [this.id, path]).map(r => r.message_id)) : undefined;
    if (reset) { store.deleteFolderMessages(this.id, path); changed = true; }
    const cursor = "next-inbox-uid/" + this.id;
    const nextUid = folder.role === "inbox" && baseline ? Number(store.meta(cursor)) || undefined : undefined;
    const state = status.modseq === undefined ? undefined : [status.uidValidity, status.uidNext, status.total, status.unread, status.modseq].join("/");
    const before = this.seen.get(path), same = state !== undefined && before?.state === state && this.host.now() - before.at < FLAGS_FRESH_MS;
    if (await this.settleMoves(session, account, path, status.uidValidity)) changed = true;
    // Ohne `syncedAt` ist der erste Abgleich des Ordners nicht zu Ende gekommen: dann noch einmal alles holen.
    const partial = folder.syncedAt === undefined && store.countFolder(this.id, path) > 0;
    const index: ReturnType<MailStore["folderIndex"]> = partial ? new Map() : store.folderIndex(this.id, path);
    let min = Infinity, max = 0;
    for (const uid of index.keys()) { if (uid < min) min = uid; if (uid > max) max = uid; }
    // Bis `nextUid` ist im Posteingang alles geholt. Die höchste bekannte UID sagt das nicht: eine hierher verschobene Mail
    // kann eine höhere haben als eine, die kurz vorher ankam.
    const fromUid = nextUid ?? max + 1;
    let envelopes: RemoteEnvelope[] = [];
    if (index.size === 0) {
      if (status.total > 0) {
        // Beim ersten Mal steht die erste Seite schon da, während der Rest noch kommt.
        const staged = !nextUid && (folder.role === "inbox" || folder.role === "other") && Math.min(limit, status.total) > FIRST_PAGE;
        envelopes = await session.fetchEnvelopes(path, { newest: staged ? FIRST_PAGE : limit });
        if (nextUid && envelopes.length > 0 && envelopes[0]!.uid > nextUid) envelopes = await session.fetchEnvelopes(path, { fromUid: nextUid });
        if (staged && envelopes.length > 0) {
          this.preview(account, path, status.uidValidity, envelopes);
          envelopes = [...await session.fetchEnvelopes(path, { beforeUid: envelopes[0]!.uid, count: limit - envelopes.length }), ...envelopes];
        }
      }
    } else if (!same) {
      // „n:*“ liefert bei IMAP immer die letzte Nachricht, auch wenn ihre UID kleiner ist.
      if (status.uidNext > fromUid) envelopes = (await session.fetchEnvelopes(path, { fromUid })).filter((e) => e.uid >= fromUid && !index.has(e.uid));
    }
    // Geht die Rechnung auf (bisher + neu = jetzt), ist nichts verschwunden: dann steht neue Mail gleich da und die Flags
    // folgen. Sonst zuerst das Gelöschte – eine neu zugestellte Fassung derselben Mail tritt erst dann an ihre Stelle.
    const flags = index.size > 0 && !same, later = flags && envelopes.length > 0 && folder.total + envelopes.length === status.total;
    const syncFlags = () => this.syncFlags(session, account, path, status.uidValidity, index, min, fromUid, limit);
    if (flags && !later) await syncFlags();
    const added: MessageRow[] = [];
    const contacts: MailContact[] = [];
    const blocked: string[] = [];
    const fresh = new Set<string>();
    const senders = folder.role === "inbox" ? new Map(this.host.marks.senders().map((s) => [s.address, s])) : undefined;
    const senderOf = (row: MessageRow) => senders?.get(row.from.address.trim().toLowerCase());
    if (envelopes.length > 0) {
      store.transaction(() => {
        // Älteste zuerst, damit eine Antwort die Unterhaltung ihrer Vorgängerin findet.
        const leaving = this.host.leaving(this.id, path);
        for (const env of [...envelopes].sort((a, b) => a.date - b.date || a.uid - b.uid)) {
          if (index.has(env.uid) || leaving?.has(env.uid)) continue;
          const row = this.rowFor(account, path, status.uidValidity, env);
          store.upsertMessage(row);
          // Schon früher geholt und hier nur verloren gegangen: wieder da, aber nicht neu.
          if (nextUid && env.uid < nextUid) continue;
          const own = sameAddress(row.from.address, account.email);
          if (row.from.address && !own && (folder.role === "inbox" || folder.role === "other" || folder.role === "archive"))
            this.host.marks.arrived(this.id, row.threadId, env.receivedAt ?? env.date);
          if (folder.role === "sent" && baseline) this.host.sent(row, env);
          if (folder.role === "inbox" && baseline) this.host.agentAddress?.arrived(row);
          if ((baseline || known) && !own && senderOf(row)?.blocked) { if (folder.role === "inbox") store.addArrival(row); blocked.push(row.id); continue; }
          if (folder.role === "inbox" && account.firstSyncDone && row.from.address && !sameAddress(row.from.address, account.email)) {
            // After a UIDVALIDITY change only recent, previously unseen RFC IDs are safe to start.
            const isNew = baseline || (!!known && !!row.messageId && !known.has(row.messageId)
              && folder.syncedAt !== undefined && (env.receivedAt ?? env.date) > folder.syncedAt);
            this.host.routines?.add(account, row, isNew);
            if (isNew) { store.addArrival(row); fresh.add(row.id); }
          }
          added.push(row);
          const at = contactTime(env, this.host.now());
          if (at === undefined || (folder.role !== "inbox" && folder.role !== "sent")) continue;
          for (const a of folder.role === "inbox" ? [row.from] : [...row.to, ...row.cc]) contacts.push({ email: a.address, atMs: at });
        }
      });
      this.host.contacts(contacts);
      if (folder.role === "inbox") this.host.routines?.release(this.id);
      store.trimFolder(this.id, path, limit);
      changed = true;
    }
    if (changed || folder.uidValidity !== status.uidValidity || folder.unread !== status.unread || folder.total !== status.total || folder.syncedAt === undefined) {
      store.saveFolder({ ...folder, uidValidity: status.uidValidity, unread: status.unread, total: status.total, syncedAt: this.host.now() });
      changed = true;
    }
    if (folder.role === "inbox" && status.uidNext !== nextUid) store.setMeta(cursor, String(status.uidNext));
    if (folder.role === "inbox" && added.length && account.state === "connected") this.host.routines?.flush(this.id);
    if (folder.role === "inbox") {
      // Schon gespeichert, aber vor einem Neustart nicht mehr eingeordnet: jetzt nachholen.
      const left = store.arrivals(this.id).filter((id) => !this.handling.has(id) && !fresh.has(id) && !blocked.includes(id));
      const rows = left.length ? store.getMessages(left) : [];
      for (const id of left) if (!rows.some((m) => m.id === id)) store.dropArrival(id);
      for (const row of rows) if (senderOf(row)?.blocked) blocked.push(row.id); else { fresh.add(row.id); added.unshift(row); }
    }
    const arrival = (id: string) => { this.handling.add(id); return () => { this.handling.delete(id); if (!this.stopped) try { store.dropArrival(id); } catch { /* beim nächsten Abgleich */ } }; };
    const sorted = new Set(added.filter((row) => fresh.has(row.id) && this.host.sort(row, arrival(row.id))).map((row) => row.id));
    if (folder.role === "inbox" && account.firstSyncDone && baseline) {
      for (const row of added.slice(-MAIL_EVENTS_PER_SYNC)) {
        if (!row.from.address || sameAddress(row.from.address, account.email)) continue;
        // Was eine gespeicherte Suche weglegt oder als gelesen markiert, soll auch nicht läuten.
        const quiet = sorted.has(row.id) || this.host.marks.isMuted(account.id, row.threadId);
        this.host.emit({
          type: "mail.received", accountId: account.id, account: account.email, messageId: row.id, threadId: row.threadId, folder: row.folder,
          from: row.from, to: row.to.map((a) => a.address), subject: row.subject, snippet: row.snippet, receivedAt: row.date, unread: row.unread, hasAttachments: row.hasAttachments,
          ...(senderOf(row)?.vip ? { vip: true } : {}), ...(quiet ? { muted: true } : {}),
        });
      }
    }
    if (blocked.length) { const done = blocked.map(arrival); this.host.block(blocked, () => { for (const d of done) d(); }); }
    if (changed) this.host.bump();
    if (later) await syncFlags();
    // Der Stand gilt ab der Anfrage oben: was seither geschah, trägt schon eine höhere Nummer.
    if (state === undefined || partial) this.seen.delete(path);
    else if (!same) this.seen.set(path, { state, at: this.host.now() });
    if (folder.role === "inbox" && fresh.size > 0) this.host.prefetch([...fresh]);
    return added.length;
  }

  /** Verschieben, das ein Neustart unterbrochen hat: was noch im Ordner liegt, wieder zeigen. Gibt zurück, ob etwas dazukam. */
  private async settleMoves(session: MailSession, account: AccountRow, path: string, uidValidity: string): Promise<boolean> {
    const { store } = this.host, leaving = this.host.leaving(this.id, path);
    const open = store.moves(this.id, path).filter((m) => !(m.uidValidity === uidValidity && leaving?.has(m.uid)));
    if (!open.length) return false;
    const uids = open.filter((m) => m.uidValidity === uidValidity).map((m) => m.uid);
    const envelopes = uids.length ? await session.fetchEnvelopes(path, { uids }) : [];
    const lowest = store.minSyncedUid(this.id, path);
    store.transaction(() => {
      for (const env of envelopes) store.upsertMessage(this.rowFor(account, path, uidValidity, env), lowest !== undefined && env.uid < lowest ? this.host.now() : undefined);
      store.dropMoves(this.id, path, open);
    });
    return envelopes.length > 0;
  }

  /**
   * Flags und Gelöschtes der bekannten Nachrichten (`index`, ab UID `min`) nachziehen. Fehlt hier eine Mail zwischen den
   * neuesten `limit`, die auf dem Server steht (UID unter `fromUid`, also nicht neu), kommt sie wieder dazu.
   */
  private async syncFlags(session: MailSession, account: AccountRow, path: string, uidValidity: string, index: ReturnType<MailStore["folderIndex"]>, min: number, fromUid: number, limit: number) {
    const { store } = this.host;
    let changed = false;
    const remote = await session.fetchFlags(path, min);
    const seen = new Set<number>();
    const gone: string[] = [];
    store.transaction(() => {
      for (const r of remote) {
        const known = index.get(r.uid);
        if (!known) continue;
        seen.add(r.uid);
        const unread = !r.flags.includes("\\Seen"), flagged = r.flags.includes("\\Flagged"), answered = r.flags.includes("\\Answered"), flagColor = flagColorOf(r.flags);
        if (known.unread !== unread || known.flagged !== flagged || known.answered !== answered || known.flagColor !== flagColor) { store.setFlags(known.id, { unread, flagged, flagColor, answered }); changed = true; }
      }
      for (const [uid, known] of index) if (!seen.has(uid)) gone.push(known.id);
      if (gone.length > 0) { store.deleteMessages(gone); changed = true; }
    });
    const missing = remote.map((r) => r.uid).sort((a, b) => b - a).slice(0, limit).filter((uid) => uid < fromUid && !index.has(uid) && !this.host.leaving(this.id, path)?.has(uid));
    if (missing.length > 0) {
      const envelopes = await session.fetchEnvelopes(path, { uids: missing });
      store.transaction(() => { for (const env of [...envelopes].sort((a, b) => a.date - b.date || a.uid - b.uid)) store.upsertMessage(this.rowFor(account, path, uidValidity, env)); });
      if (envelopes.length > 0) changed = true;
    }
    if (changed) this.host.bump();
  }

  /** Erste Seite eines neuen Ordners zeigen. Unterhaltungen, Kontakte und Routinen folgen mit dem vollständigen Abgleich. */
  private preview(account: AccountRow, path: string, uidValidity: string, envelopes: readonly RemoteEnvelope[]) {
    const { store } = this.host, leaving = this.host.leaving(this.id, path);
    store.transaction(() => {
      for (const env of [...envelopes].sort((a, b) => a.date - b.date || a.uid - b.uid)) if (!leaving?.has(env.uid)) store.upsertMessage(this.rowFor(account, path, uidValidity, env));
    });
    this.host.bump();
  }

  // MARK: Ältere Mails (Abnahme D, Maßstab Apple Mail: das ganze Postfach ist erreichbar, nicht nur die neuesten 500)

  private floorKey(folder: FolderRow) { return `older-floor/${this.id}/${folder.uidValidity}/${folder.path}`; }

  /** Unterste UID, bis zu der der Ordner lückenlos im Zwischenspeicher steht. `undefined`: noch nie abgeglichen. */
  private floor(folder: FolderRow): number | undefined {
    const { store } = this.host;
    const synced = store.minSyncedUid(this.id, folder.path);
    const loaded = Number(store.meta(this.floorKey(folder))) || undefined;
    if (synced === undefined) return loaded;
    return loaded !== undefined && loaded < synced ? loaded : synced;
  }

  /** Gibt es auf dem Mailserver ältere Nachrichten als die im Zwischenspeicher? (Geschätzt aus der Zahl im Ordner.) */
  hasOlder(path: string): boolean {
    const folder = this.host.store.getFolder(this.id, path);
    if (!folder || !this.session || folder.syncedAt === undefined) return false;
    const floor = this.floor(folder);
    return floor !== undefined && floor > 1 && this.host.store.countFolder(this.id, path) < folder.total;
  }

  /** Die nächsten `count` älteren Köpfe holen. Gibt zurück, wie viele dazukamen. */
  async loadOlder(session: MailSession, path: string, count: number): Promise<number> {
    const { store } = this.host;
    const folder = store.getFolder(this.id, path), account = this.account();
    if (!folder || !account) return 0;
    const floor = this.floor(folder);
    if (floor === undefined || floor <= 1) return 0;
    const envelopes = await session.fetchEnvelopes(path, { beforeUid: floor, count });
    const known = store.folderUids(this.id, path);
    let added = 0;
    store.transaction(() => {
      for (const env of [...envelopes].sort((a, b) => a.date - b.date || a.uid - b.uid)) {
        if (env.uid >= floor || known.has(env.uid)) continue;
        store.upsertMessage(this.rowFor(account, path, folder.uidValidity, env), this.host.now());
        added++;
      }
      // Kam nichts mehr, ist der Anfang des Ordners erreicht.
      store.setMeta(this.floorKey(folder), String(envelopes.length ? Math.min(floor, ...envelopes.map((e) => e.uid)) : 1));
    });
    if (added) this.host.bump();
    return added;
  }

  /** Auf dem Mailserver suchen und die Köpfe der neuesten Treffer in den Zwischenspeicher holen. Gibt die Zahl der Treffer zurück. */
  async searchRemote(session: MailSession, path: string, criteria: readonly RemoteSearch[], words: readonly string[], limit: number): Promise<number> {
    const { store } = this.host;
    const folder = store.getFolder(this.id, path), account = this.account();
    if (!folder || !account || !session.search || criteria.length === 0) return 0;
    const hits = (await session.search(path, criteria)).slice(-limit);
    if (hits.length === 0) return 0;
    const known = store.folderUids(this.id, path);
    const missing = hits.filter((uid) => !known.has(uid));
    const envelopes = missing.length ? await session.fetchEnvelopes(path, { uids: missing }) : [];
    store.transaction(() => {
      for (const env of [...envelopes].sort((a, b) => a.date - b.date || a.uid - b.uid)) {
        const row = this.rowFor(account, path, folder.uidValidity, env);
        store.upsertMessage(row, this.host.now());
        known.set(env.uid, row.id);
      }
      store.tagSearch(hits.flatMap((uid) => known.get(uid) ?? []), words);
    });
    if (envelopes.length) this.host.bump();
    return hits.length;
  }

  private rowFor(account: AccountRow, folder: string, uidValidity: string, env: RemoteEnvelope): MessageRow {
    const { store } = this.host;
    const id = messageIdFor(account.id, folder, uidValidity, env.uid);
    const messageId = env.messageId?.trim().toLowerCase();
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
      if (provisional !== threadId) {
        store.db.run("UPDATE mail_messages SET thread_id = ? WHERE account_id = ? AND thread_id = ?", [threadId, account.id, provisional]);
        this.host.marks.rename(account.id, provisional, threadId);
      }
    }
    const preview = env.preview ? snippetOf(env.preview.html ? htmlToText(env.preview.text) : env.preview.text) : "";
    return {
      id, accountId: account.id, folder, uid: env.uid, threadId, messageId, inReplyTo: env.inReplyTo, references: env.references,
      from: env.from ?? { address: "" }, to: env.to, cc: env.cc, subject: env.subject, snippet: preview, date: env.date,
      unread: !env.flags.includes("\\Seen"), flagged: env.flags.includes("\\Flagged"), flagColor: flagColorOf(env.flags), answered: env.flags.includes("\\Answered"), hasAttachments: env.hasAttachments,
    };
  }
}

interface Waiter { after: number; done: () => void }

export interface MailAttachmentContent { filename: string; contentType: string; bytes: Uint8Array }

export class MailService implements MailApi {
  readonly store: MailStore;
  readonly delivery: DeliveryQueue;
  private readonly marks: MailMarks;
  private readonly saved: MailSaved;
  private readonly gmail: GmailOAuth;
  private readonly googleCredentials = new Map<string, MailCredentials>();
  private readonly vault: MailVault;
  private readonly transport: MailTransport;
  private readonly log: Logger;
  private readonly now: () => number;
  private readonly host: Host;
  private readonly workers = new Map<string, AccountWorker>();
  private readonly listeners = new Set<(e: MailEvent) => void>();
  private readonly waiters = new Set<Waiter>();
  private readonly recent: { seq: number; event?: MailEvent; reminder?: MailReminderEvent }[] = [];
  /** Alte Kennung → neue nach einem Verschieben (solange der Server läuft), damit eine offene Antwort ihr Ziel findet. */
  private readonly aliases = new Map<string, string>();
  /** Siehe `Host.leaving`: Schlüssel „Konto\nOrdner“. */
  private readonly moving = new Map<string, Set<number>>();
  /** Laufende Änderungen von Flags: „Kennung\nFeld“ → die letzte; ergibt den Fehler, wenn sie scheitert. */
  private readonly flagging = new Map<string, Promise<unknown>>();
  private readonly loading = new Map<string, Promise<{ body: MessageBody; attachments: ParsedAttachment[] }>>();
  /** Zuletzt gelesene Nachrichten mit den Bytes ihrer Anhänge (klein gehalten) – der Download folgt meist sofort. */
  private readonly parsed = new Map<string, ParsedAttachment[]>();
  private seq: number;
  private started = false;
  private closed = false;
  private bodySaves = 0;

  constructor(private readonly options: MailServiceOptions) {
    this.store = new MailStore(options.db);
    let durable = !!options.keyFile;
    let vault: MailVault;
    try {
      vault = new MailVault(options.keyFile);
    } catch (e) {
      // Schlüsseldatei kaputt oder nicht schreibbar: die Konten bleiben, fragen aber nach dem Passwort (und nach jedem Neustart wieder).
      options.log.error("mail: the key file cannot be used, passwords are kept for this start only", { error: e instanceof Error ? e.name : "unknown" });
      durable = false;
      vault = new MailVault();
    }
    this.vault = vault;
    this.transport = options.transport;
    this.log = options.log;
    this.now = options.now ?? Date.now;
    this.gmail = new GmailOAuth(this.now, options.googleFetch);
    this.delivery = new DeliveryQueue(options.db, durable ? vault : undefined, this.now, {
      prepare: async input => {
        const account = this.requireAccount(input.accountId);
        if (account.paused) throw new MailError("Resume this account before scheduling mail.", 409);
        const { compose, original, recipients } = await this.outgoing(input, account, true);
        await composeMail(compose);
        return { compose, recipients, route: deliveryRoute(account), ...(original ? { originalID: original.id } : {}) };
      },
      checkRoute: (id, expected) => {
        const account = this.requireAccount(id);
        if (account.paused || deliveryRoute(account) !== expected) throw new MailError("The sending account was paused or changed.", 409);
      },
      submit: async (id, snapshot, begin, accepted) => {
        const original = snapshot.originalID ? this.store.getMessage(this.resolve(snapshot.originalID)) : undefined;
        await this.submit(this.requireAccount(id), snapshot.compose, snapshot.recipients, original?.accountId === id ? original : undefined, begin, accepted);
      },
      changed: () => this.bump(),
      unavailable: () => this.log.warning("mail: scheduled delivery unavailable", {}),
    });
    this.saved = new MailSaved(options.db, this.now);
    this.marks = new MailMarks(options.db, this.now, (due) => this.remindersDue(due), (accountId, threadId, sent) => this.unanswered(accountId, threadId, sent));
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
      marks: this.marks,
      block: (ids, done) => { void this.moveToJunk(ids).catch(() => this.log.warning("mail: could not file mail of a blocked sender")).finally(done); },
      sort: (row, done) => this.sort(row, done),
      sent: (row, env) => this.sent(row, env),
      contacts: (seen) => this.contacts(seen),
      prefetch: (ids) => this.prefetch(ids),
      copies: (accountId) => { void this.storeCopies(accountId); },
      leaving: (accountId, folder) => this.moving.get(accountId + "\n" + folder),
    };
  }

  bindRoutines(routines: MailRoutines) { this.host.routines = routines; }
  bindAgentAddress(address: AgentAddress) { this.host.agentAddress = address; }
  get agentAddress(): AgentAddress | undefined { return this.host.agentAddress; }
  async syncSent(accountId: string): Promise<void> { await this.workers.get(accountId)?.syncSent(); }

  private onContacts: ((seen: MailContact[]) => void) | undefined;
  /** Mit wem gerade gemailt wurde (Posteingang: Absender, Gesendet: Empfänger), je Abgleich einmal, ohne eigene Adressen. */
  bindContacts(listener: (seen: MailContact[]) => void) { this.onContacts = listener; }
  private contacts(seen: MailContact[]) {
    if (!this.onContacts || !seen.length) return;
    const own = new Set(this.store.accounts().map((a) => a.email.trim().toLowerCase()));
    const others = seen.filter((s) => s.email && !own.has(s.email.trim().toLowerCase()));
    // Die Mail ist da bzw. verschickt – ein Workspace, der gerade nicht schreiben kann, hält sie nicht auf.
    try { if (others.length) this.onContacts(others); } catch (e) { this.log.warning("mail: could not update contacts", { error: e instanceof Error ? e.name : "unknown" }); }
  }

  // MARK: Lebenszyklus

  /** Verbindet alle nicht pausierten Konten. Ohne Konten passiert nichts (kein Netz, keine Zeitgeber). */
  start() {
    if (this.started || this.closed) return;
    this.started = true;
    this.delivery.start();
    this.marks.start();
    for (const a of this.store.accounts()) {
      if (a.paused) { if (a.state !== "paused") this.store.saveAccount({ ...a, state: "paused", stateText: undefined }); continue; }
      this.worker(a.id).start();
    }
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    this.host.routines?.close();
    this.host.agentAddress?.stop();
    this.marks.stop();
    await this.delivery.stop();
    for (const w of this.waiters) w.done();
    await Promise.all([...this.workers.values()].map((w) => w.stop()));
    this.gmail.close();
    this.googleCredentials.clear();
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

  private buffer(entry: (typeof this.recent)[number]) {
    this.recent.push(entry);
    if (this.recent.length > MAIL_EVENT_BUFFER) this.recent.splice(0, this.recent.length - MAIL_EVENT_BUFFER);
  }

  private emit(event: MailEvent) {
    this.seq++;
    this.buffer({ seq: this.seq, event });
    try { this.store.setMeta("seq", String(this.seq)); } catch { /* beim Schließen */ }
    for (const l of [...this.listeners]) {
      try { l(event); } catch (e) { this.log.warning("mail: event listener failed", { error: e instanceof Error ? e.name : "unknown" }); }
    }
    for (const w of [...this.waiters]) w.done();
  }

  private googleLogin(a: AccountRow, grant: GmailGrant, first?: GmailAccess) {
    const current = (): boolean => !this.closed && this.googleCredentials.get(a.id) === credentials;
    const credentials: MailCredentials = this.gmail.credentials(a.email, grant, current, (replacement) => {
      const row = this.requireAccount(a.id);
      // Ob der Kalender dazugehört, steht in der gespeicherten Anmeldung (er lässt sich ohne neue Anmeldung trennen):
      // ein erneuertes Token bringt ihn nicht zurück.
      const { calendar: _was, ...rest } = replacement;
      this.store.saveAccount(row, sealGrant(this.vault, row, { ...rest, ...(this.grantOf(row)?.calendar ? { calendar: true as const } : {}) }));
    }, first);
    this.googleCredentials.set(a.id, credentials);
    return credentials;
  }

  private googleClient(accountID?: string) {
    if (accountID) {
      const a = this.requireAccount(accountID);
      if (!isGmail(a) || !sameAddress(a.user, a.email)) throw new MailError("Choose an existing Gmail account.", 400);
      const blob = this.store.sealedPassword(accountID);
      const grant = blob && readGrant(this.vault, a, blob);
      if (grant) return { client_id: grant.client_id, client_secret: grant.client_secret };
    }
    return this.knownGoogleClient();
  }

  /** Für weitere Anmeldungen: der Client des Servers, sonst der eines schon verbundenen Gmail-Kontos. Nur im Server. */
  knownGoogleClient() {
    const configured = configuredClient();
    if (configured || this.closed) return configured;
    for (const account of this.store.accounts()) {
      const grant = this.grantOf(account);
      if (grant) return { client_id: grant.client_id, client_secret: grant.client_secret };
    }
  }

  gmailConfigured(accountID?: string): boolean {
    return !!this.googleClient(accountID);
  }

  private contactsID(a: AccountRow) {
    const blob = this.store.sealedPassword(a.id);
    return blob && readGrant(this.vault, a, blob)?.contactsID;
  }

  /** Give the contact synchronizer a People API book. Never put mail credentials into contact storage. */
  gmailContacts() {
    if (this.closed) return [];
    return this.store.accounts().flatMap(a => {
      const id = this.contactsID(a);
      if (!id) return [];
      const credentials = this.credentials(a);
      const active = () => !this.closed && !!credentials && this.googleCredentials.get(a.id) === credentials;
      return [{ id, mailbox: a.id, user: a.email, active, book: async () => {
        if (!active() || !credentials?.accessToken) throw new MailError("Reconnect Gmail.", 409);
        const request = this.options.googleFetch ?? fetch;
        return new GoogleContactsBook(await credentials.accessToken(), (url, init) => {
          if (!active()) throw new MailError("Reconnect Gmail.", 409);
          return request(url, init);
        });
      } }];
    });
  }

  private grantOf(a: AccountRow) {
    const blob = this.store.sealedPassword(a.id);
    return blob ? readGrant(this.vault, a, blob) : undefined;
  }

  /**
   * Google Calendar mit derselben Anmeldung (Abnahme 22.12.2026): je Gmail-Konto, dessen Zustimmung den Kalender
   * einschließt, ein Token-Geber für CalDAV (caldav.ts). Das Token bleibt im Server; ein angehaltenes Postfach hält
   * den Kalender nicht an. Scheitert die Erneuerung, sagt der Fehler, ob neu angemeldet werden muss.
   */
  gmailCalendars(): Array<{ id: string; mailbox: string; user: string; token(fresh?: boolean): Promise<string>; remove(): void }> {
    if (this.closed) return [];
    return this.store.accounts().flatMap(a => {
      if (!this.grantOf(a)?.calendar) return [];
      // Trennen ohne neue Anmeldung: Based nutzt den Kalender nicht mehr; Postfach, Kontakte und Werkzeuge bleiben.
      const remove = () => {
        const row = this.store.getAccount(a.id), grant = row && this.grantOf(row);
        if (!row || !grant?.calendar) return;
        const { calendar: _was, ...rest } = grant;
        this.store.saveAccount(row, sealGrant(this.vault, row, rest));
      };
      return [{ id: "google-" + a.id, mailbox: a.id, user: a.email, remove, token: async (fresh?: boolean) => {
        const row = this.closed ? undefined : this.store.getAccount(a.id);
        const credentials = row && this.grantOf(row)?.calendar ? this.credentials(row) : undefined;
        if (!credentials?.accessToken) throw new CalDavError(GOOGLE_CALENDAR_SIGN_IN, 401);
        try { return await credentials.accessToken(fresh); } catch (e) {
          throw e instanceof MailTransportError && e.kind !== "auth"
            ? new CalDavError("Google could not be reached. Check the connection of your Based server and try again.", 0)
            : new CalDavError(GOOGLE_CALENDAR_SIGN_IN, 401);
        }
      } }];
    });
  }

  private workspaceGrant(accountID: string) {
    const a = this.requireAccount(accountID);
    const blob = this.store.sealedPassword(accountID);
    return (blob && readGrant(this.vault, a, blob)?.workspace) || [];
  }

  workspaceServices(accountID?: string) {
    return accountID ? this.workspaceGrant(accountID).map(g => g.service) : [];
  }

  async workspaceTool(input: WorkspaceRequest, signal: AbortSignal) {
    const a = this.requireAccount(input.accountID);
    const grants = this.workspaceGrant(a.id);
    const credentials = grants.length && !a.paused && !this.closed ? this.credentials(a) : undefined;
    if (!credentials?.accessToken) throw new MailError("Reconnect or resume Gmail.", 403);
    return googleWorkspace(this.options.googleFetch ?? fetch, input, grants, credentials.accessToken,
      () => !this.closed && this.googleCredentials.get(a.id) === credentials && this.store.getAccount(a.id)?.paused === false, signal);
  }

  /** Eine Anfrage der Drive-Dateiansicht (google-drive.ts prüft die Adresse). Das Token bleibt hier. */
  async driveFile(input: Parameters<GoogleDriveRelay>[0], signal: AbortSignal): Promise<Response> {
    const a = this.requireAccount(input.accountID);
    const grants = this.workspaceGrant(a.id);
    const credentials = grants.length && !a.paused && !this.closed ? this.credentials(a) : undefined;
    const token = input.service === "google-drive" && grantedService(grants, input.service, input.key) ? await credentials?.accessToken?.().catch(() => undefined) : undefined;
    if (!token || this.googleCredentials.get(a.id) !== credentials) throw new MailError("Reconnect or resume Gmail.", 403);
    return driveRequest(this.options.googleFetch ?? fetch, input.url, token, signal, input.upload);
  }

  startGmail(given: GmailStart, device?: string) {
    const old = given.accountID ? this.grantOf(this.requireAccount(given.accountID)) : undefined;
    // „Google Calendar“ zu einer bestehenden Anmeldung: eine erneute Zustimmung, und was nicht genannt ist, bleibt –
    // Kontakte, Kalender und die Werkzeuge samt ihren Schlüsseln (die Verknüpfungen der Geräte gelten weiter).
    const input: GmailStart = given.keep && old ? { ...given, includeContacts: given.includeContacts ?? !!old.contactsID,
      includeCalendar: given.includeCalendar ?? !!old.calendar, workspace: given.workspace ?? old.workspace ?? [] } : given;
    if (input.accountID && !input.workspace && this.workspaceServices(input.accountID).length)
      throw new MailError("Update Based to review Workspace tools before signing in again.", 409);
    const client = this.googleClient(input.accountID);
    if (input.accountID && input.includeContacts === undefined && this.contactsID(this.requireAccount(input.accountID)))
      throw new MailError("Update Based to choose whether to keep Google Contacts when signing in again.", 409);
    if (input.accountID && input.includeCalendar === undefined && old?.calendar)
      throw new MailError("Update Based to choose whether to keep Google Calendar when signing in again.", 409);
    const email = input.accountID ? this.requireAccount(input.accountID).email : input.email;
    return this.gmail.begin({ ...input, email }, client, device);
  }

  async finishGmail(state: string, code: string, hasStandaloneContacts?: (email: string) => boolean, device?: string, current: () => boolean = () => true): Promise<MailAccount> {
    const { email, accountID, grant, access, includeContacts, includeCalendar } = await this.gmail.finish(state, code, device);
    const revoked = () => new MailError("Your session changed. Sign in again.", 403);
    if (!current()) throw revoked();
    const duplicate = () => includeContacts && hasStandaloneContacts?.(email);
    const conflict = () => new MailError("Google Contacts is already connected. Sign in with Gmail only or disconnect the separate contact account first.", 409);
    if (duplicate()) throw conflict();
    await this.verify(this.gmail.credentials(email, grant, () => true, () => undefined, access), email);
    if (this.closed) throw new MailError("The server is shutting down.", 503);
    if (!current()) throw revoked();
    if (accountID) {
      this.googleClient(accountID);
      await this.dropWorker(accountID);
    }
    const old = accountID ? this.requireAccount(accountID) : undefined;
    if (old && (!sameAddress(old.email, email) || !sameAddress(old.user, email) || !isGmail(old)))
      throw new MailError("The mail account changed. Sign in again.", 409);
    if (!old && this.store.accounts().some(a => isGmail(a) && sameAddress(a.email, email)))
      throw new MailError("This Gmail account is already connected. Open the account to sign in again.", 409);
    const id = old?.id ?? "a" + randomBytes(9).toString("hex");
    const row: AccountRow = {
      ...old, ...gmailSettings(), id, email, user: email, name: old?.name ?? email, paused: old?.paused ?? false,
      state: old?.paused ? "paused" : "connecting", stateText: undefined, firstSyncDone: old?.firstSyncDone ?? false,
    };
    // A standalone account may have been enrolled while verifying IMAP and stopping IDLE.
    const expired = !current();
    if (expired || duplicate()) {
      if (old && !old.paused && this.started && !this.closed) this.worker(id).start();
      throw expired ? revoked() : conflict();
    }
    const saved: GmailGrant = { ...grant, ...(includeCalendar ? { calendar: true as const } : {}), ...(includeContacts ? {
      contactsID: (old && this.contactsID(old)) || "gmail-" + randomBytes(12).toString("hex"),
    } : {}) };
    this.store.saveAccount(row, sealGrant(this.vault, row, saved));
    this.googleLogin(row, saved, access);
    this.bump();
    if (!row.paused && this.started && !this.closed) this.worker(id).start();
    return this.toAccount(row);
  }

  private credentials(a: AccountRow): MailCredentials | undefined {
    const sealed = this.store.sealedPassword(a.id);
    if (sealed?.[0] === 2) {
      const cached = this.googleCredentials.get(a.id);
      if (cached) return cached;
      const grant = readGrant(this.vault, a, sealed);
      return grant && this.googleLogin(a, grant);
    }
    const password = sealed ? this.vault.open(a.id, sealed) : undefined;
    return password === undefined ? undefined : { user: a.user, password, imap: a.imap, smtp: a.smtp };
  }

  private requireAccount(id: string): AccountRow {
    const a = this.store.getAccount(id);
    if (!a) throw new MailError("This mail account does not exist.", 404);
    return a;
  }

  private toAccount(a: AccountRow, unread = this.store.inboxUnread()): MailAccount {
    const replyReviewCount = review.pending(this, a).length;
    return {
      ...(this.store.sealedPassword(a.id)?.[0] === 2 ? { auth: "google" as const } : {}),
      ...(replyReviewCount ? { replyReviewCount } : {}),
      delivery: this.delivery.counts(a.id),
      reminders: this.marks.waiting(a.id),
      followUps: this.followUps(a.id),
      sendAs: true,
      id: a.id, name: a.name, ...(a.senderName ? { senderName: a.senderName } : {}), email: a.email, user: a.user, imap: a.imap, smtp: a.smtp,
      ...(a.signature ? { signature: a.signature } : {}),
      ...(a.replySignature ? { replySignature: a.replySignature } : {}),
      ...(a.forwardSignature ? { forwardSignature: a.forwardSignature } : {}),
      state: a.paused ? "paused" : a.state, ...(a.stateText && !a.paused ? { stateText: a.stateText } : {}), ...(a.syncedAt !== undefined ? { syncedAt: a.syncedAt } : {}), unread: unread.get(a.id) ?? 0,
    };
  }

  // MARK: Konten

  /** Kennung der neuesten Mail im Posteingang: Ist sie dieselbe, kam nichts dazu (Hauptagent, checkIn.ts). */
  newest(): string { return this.closed ? "" : String(this.store.newestInbox()); }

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
    if (creds.accessToken && [imap, smtp].some(r => r.status === "rejected" && r.reason instanceof MailTransportError && r.reason.kind === "auth"))
      throw new MailError("Gmail rejected the sign-in. Check that IMAP and SMTP are allowed for this account.", 422);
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
    const replySignature = cleanSignature(input.replySignature);
    const forwardSignature = cleanSignature(input.forwardSignature);
    if (this.store.accounts().some((a) => sameAddress(a.email, c.email) && a.imap.host === c.imap.host && sameAddress(a.user, c.user!)))
      throw new MailError("This account is already connected.", 409, "email");
    await this.verify({ user: c.user!, password: c.password, imap: c.imap, smtp: c.smtp }, c.email);
    if (this.closed) throw new MailError("The server is shutting down.", 503);
    const id = "a" + randomBytes(9).toString("hex");
    const row: AccountRow = { id, name: c.name!, senderName: c.senderName, email: c.email, user: c.user!, imap: c.imap, smtp: c.smtp, paused: false, state: "connecting", firstSyncDone: false, signature, replySignature, forwardSignature };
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
    for (const { id: slot } of SIGNATURE_CONTEXTS) {
      if (patch[slot] !== undefined) next[slot] = cleanSignature(patch[slot]);
    }
    const same = (a: AccountRow["imap"], b: AccountRow["imap"]) => a.host === b.host && a.port === b.port && a.secure === b.secure;
    const connection = patch.password !== undefined || next.user !== old.user || !same(next.imap, old.imap) || !same(next.smtp, old.smtp);
    if (connection && this.store.sealedPassword(id)?.[0] === 2)
      throw new MailError("Google manages these connection settings. Sign in with Google again.", 409);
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
    if (patch.followUps !== undefined) {
      this.store.setMeta(`follow-ups-off/${id}`, patch.followUps ? "0" : "1");
      if (!patch.followUps) this.marks.noFollowUps(id);
    }
    this.bump();
    if (restart && !next.paused && this.started && !this.closed) this.worker(id).start();
    return this.toAccount(this.requireAccount(id));
  }

  async removeAccount(id: string): Promise<void> {
    this.requireAccount(id);
    await this.dropWorker(id);
    this.googleCredentials.delete(id);
    this.store.removeAccount(id);
    for (const [k, v] of this.aliases) if (!this.store.getMessage(v)) this.aliases.delete(k);
    this.parsed.clear();
    this.bump();
    this.log.info("mail: account removed", { accounts: this.store.accounts().length });
  }

  /** Alles, womit sich dieses Konto an einem anderen Based-Server anlegen lässt, samt Passwort. Nur für `shareMailAccount`. */
  shareable(id: string): { input: MailAccountInput; pending: boolean } {
    const a = this.requireAccount(id);
    if (this.store.sealedPassword(id)?.[0] === 2) throw new MailError("Google sign-ins can’t be copied. Add this account again with Sign in with Google.", 409);
    const creds = this.credentials(a);
    if (!creds) throw new MailError("The saved password can no longer be read. Add this account again.", 409, "password");
    return {
      input: {
        name: a.name, ...(a.senderName ? { senderName: a.senderName } : {}), email: a.email, user: a.user, password: creds.password, imap: a.imap, smtp: a.smtp,
        ...(a.signature ? { signature: a.signature } : {}), ...(a.replySignature ? { replySignature: a.replySignature } : {}), ...(a.forwardSignature ? { forwardSignature: a.forwardSignature } : {}),
      },
      pending: (this.delivery.counts(id)?.pending ?? 0) > 0,
    };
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
      await w.fullSync();
    } catch (e) {
      throw describeFailure(e, a, 502);
    }
  }

  // MARK: Lesen

  // MARK: Ordner verwalten (Maßstab Apple Mail: Postfächer anlegen, umbenennen, löschen)

  private folderName(name: string): string {
    const clean = name.trim();
    if (!clean || clean.length > 80 || /[/\\]/.test(clean) || [...clean].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) throw new MailError("Use a name of up to 80 characters without slashes.", 400);
    return clean;
  }
  private ownFolder(accountId: string, path: string): FolderRow {
    const f = this.store.getFolder(accountId, path);
    if (!f) throw new MailError("This mailbox no longer exists.", 404);
    if (f.role !== "other") throw new MailError(`${f.name} belongs to the account and cannot be changed here.`, 409);
    return f;
  }
  private taken(accountId: string, path: string, name: string) {
    if (this.store.folders(accountId).some((f) => f.path.toLowerCase() === path.toLowerCase() || f.name.toLowerCase() === name.toLowerCase()))
      throw new MailError(`A mailbox named “${name}” already exists.`, 409);
  }
  private folderOut(f: FolderRow): MailFolder {
    return { accountId: f.accountId, path: f.path, name: f.name, role: f.role, unread: f.unread, total: f.total };
  }

  async createFolder(accountId: string, name: string): Promise<MailFolder> {
    const account = this.requireAccount(accountId), w = this.requireWorker(account.id), clean = this.folderName(name);
    this.taken(account.id, clean, clean);
    const row: FolderRow = { accountId: account.id, path: clean, name: clean, role: "other", uidValidity: "", unread: 0, total: 0, wanted: true };
    try {
      await w.run(async (s) => { await s.createFolder(row.path); this.store.saveFolder(row); await w.syncFolder(s, row.path).catch(() => undefined); });
    } catch (e) { throw this.actionError(e, account.id, "The folder could not be created on the mail server."); }
    this.bump();
    return this.folderOut(this.store.getFolder(account.id, row.path) ?? row);
  }

  /** Umbenennen behält den übergeordneten Ordner; der Zwischenspeicher des alten Pfads fällt weg und wird neu abgeglichen. */
  async renameFolder(accountId: string, path: string, name: string): Promise<MailFolder> {
    const account = this.requireAccount(accountId), w = this.requireWorker(account.id), clean = this.folderName(name);
    const old = this.ownFolder(account.id, path);
    const to = (path.endsWith(old.name) ? path.slice(0, path.length - old.name.length) : "") + clean;
    if (to === path) return this.folderOut(old);
    this.taken(account.id, to, clean);
    const row: FolderRow = { accountId: account.id, path: to, name: clean, role: "other", uidValidity: "", unread: 0, total: 0, wanted: true };
    try {
      await w.run(async (s) => {
        await s.renameFolder(path, to);
        this.store.removeFolder(account.id, path);
        this.store.saveFolder(row);
        this.saved.retarget(account.id, path, to);
        await w.syncFolder(s, to).catch(() => undefined);
      });
    } catch (e) { throw this.actionError(e, account.id, "The folder could not be renamed on the mail server."); }
    this.bump();
    return this.folderOut(this.store.getFolder(account.id, to) ?? row);
  }

  /** Löscht den Ordner mit allem, was darin liegt, auf dem Mailserver. Nur eigene Ordner, nie Posteingang, Sent und die anderen festen. */
  async deleteFolder(accountId: string, path: string): Promise<void> {
    const account = this.requireAccount(accountId), w = this.requireWorker(account.id);
    this.ownFolder(account.id, path);
    try {
      await w.run(async (s) => { await s.deleteFolder(path); this.store.removeFolder(account.id, path); this.saved.retarget(account.id, path); });
    } catch (e) { throw this.actionError(e, account.id, "The folder could not be deleted on the mail server."); }
    this.bump();
  }

  private known: { at: number; state: string; list: KnownAddress[] } | undefined;
  private knowing: Promise<KnownAddress[]> | undefined;

  /**
   * Adressvorschläge beim Schreiben (Maßstab Apple Mail: „frühere Empfänger“): alle Adressen aus den Köpfen des
   * Zwischenspeichers. An wen geschrieben wurde, steht vor dem, der nur geschrieben hat; automatische Absender
   * (no-reply, Mailer-Daemon) erscheinen nur, wenn ihnen schon geschrieben wurde. Eigene Adressen fehlen.
   */
  async correspondents(q: string, limit = 8): Promise<MailAddress[]> {
    const list = await (this.knowing ??= this.knownAddresses().finally(() => { this.knowing = undefined; }));
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const starts = (text: string, w: string) => text.split(/[\s.@_+-]+/).some((part) => part.startsWith(w)) || text.startsWith(w);
    return list
      .filter((c) => words.every((w) => starts(c.address.toLowerCase(), w) || starts((c.name ?? "").toLowerCase(), w)))
      .slice(0, Math.max(1, Math.min(20, limit)))
      .map((c) => ({ ...(c.name ? { name: c.name } : {}), address: c.address }));
  }

  /** Die Auswertung aller Köpfe; neu gerechnet nur, wenn seither Mail kam oder ging, und in Häppchen, damit der Server dazwischen antwortet. */
  private async knownAddresses(): Promise<KnownAddress[]> {
    if (this.known && this.now() - this.known.at <= CORRESPONDENTS_FRESH_MS) return this.known.list;
    const own = new Set(this.store.accounts().map((a) => a.email.toLowerCase()));
    const at = this.now(), state = [...own].join("\n") + this.store.addressState();
    if (this.known?.state === state) { this.known.at = at; return this.known.list; }
    const all = new Map<string, KnownAddress>();
    const note = (a: MailAddress, weight: number, date: number) => {
      const key = a.address.trim().toLowerCase();
      if (!key.includes("@") || own.has(key)) return;
      const have = all.get(key);
      if (!have) all.set(key, { address: a.address.trim(), name: a.name?.trim() || undefined, score: weight, last: date });
      else { have.score += weight; if (!have.name && a.name?.trim()) have.name = a.name.trim(); }
    };
    for (const rows of this.store.addressRows(CORRESPONDENTS_ROWS)) {
      for (const row of rows) {
        const mine = row.role === "sent" || row.role === "drafts" || own.has(row.from.address.toLowerCase());
        if (mine) for (const a of [...row.to, ...row.cc]) note(a, 10, row.date);
        else {
          if (!AUTOMATIC_SENDER.test(row.from.address)) note(row.from, 1, row.date);
          for (const a of row.cc) note(a, 0.5, row.date);
        }
      }
      await new Promise((r) => setImmediate(r));
    }
    this.known = { at, state, list: [...all.values()].sort((a, b) => b.score - a.score || b.last - a.last) };
    return this.known.list;
  }

  async folders(accountId?: string): Promise<MailFolder[]> {
    if (accountId !== undefined) this.requireAccount(accountId);
    const order = (f: FolderRow) => { const i = MAIL_ROLES.indexOf(f.role); return i < 0 ? MAIL_ROLES.length : i; };
    return this.store.folders(accountId)
      .sort((a, b) => a.accountId.localeCompare(b.accountId) || order(a) - order(b) || a.path.localeCompare(b.path))
      .map((f) => ({ ...this.folderOut(f), ...(f.role === "inbox" ? { unread: Math.max(0, f.unread - this.store.snoozedUnread(f.accountId, f.path)) } : {}) }));
  }

  private static summary(m: MessageRow): MailMessageSummary {
    return {
      id: m.id, accountId: m.accountId, folder: m.folder, threadId: m.threadId, from: m.from, to: m.to, cc: m.cc, subject: m.subject, snippet: m.snippet,
      date: m.date, unread: m.unread, flagged: m.flagged, ...(m.flagged ? { flagColor: flagColorName(m.flagColor ?? 0) } : {}), answered: m.answered, hasAttachments: m.hasAttachments,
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
    const recipients: MailThreadSummary["participants"] = [];
    const got = new Set<string>();
    for (const a of [...newest.to, ...newest.cc]) {
      const key = a.address.toLowerCase();
      if (!key || got.has(key)) continue;
      got.add(key);
      recipients.push(a);
    }
    return {
      id: newest.threadId, accountId: newest.accountId, subject: rows[0]!.subject, participants, recipients, snippet: newest.snippet, date: newest.date, count: rows.length,
      unread: rows.some((m) => m.unread), flagged: rows.some((m) => m.flagged), ...(rows.some((m) => m.flagged) ? { flagColor: flagColorName(rows.filter((m) => m.flagged).at(-1)!.flagColor ?? 0) } : {}), hasAttachments: rows.some((m) => m.hasAttachments), messageIds: rows.map((m) => m.id),
    };
  }

  async threads(query: MailThreadQuery = {}, opts: MailListOptions = {}): Promise<{ threads: MailThreadSummary[]; more: boolean; searching?: boolean }> {
    const limit = Math.min(Math.max(Math.floor(query.limit ?? 50) || 50, 1), 100);
    const where = query.folder?.trim() || "inbox";
    const accounts = query.accountId !== undefined ? [this.requireAccount(query.accountId)] : this.store.accounts();
    if (where === "reminders") return this.reminderThreads(accounts, query, opts.signal);
    const saved = savedIDOf(where);
    if (saved) return this.savedThreads(saved, accounts, query, limit, opts);
    const vip = where === "vip";
    const role = vip ? "inbox" : roleOf(where);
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
    const terms = parseSearch(query.q);
    const senders = vip ? this.marks.senders().filter((s) => s.vip).map((s) => s.address) : undefined;
    if (senders?.length === 0) return { threads: [], more: false };
    const inbox = folders.length > 0 && folders.every((f) => this.store.getFolder(f.accountId, f.path)?.role === "inbox");
    const filter = {
      folders, terms, unread: query.unread, flagged: query.flagged, before: query.before, beforeId: query.beforeId, limit, senders,
      // Eine Suche findet auch Zurückgestelltes; sonst wäre es nur in seiner Ansicht zu finden.
      ...(inbox ? { reminders: { hide: terms.length === 0, lift: vip || terms.length ? [] : folders.map((f) => f.accountId) } } : {}),
    };
    // Suche: der Mailserver sucht im ganzen Ordner mit; seine Treffer stehen danach im Zwischenspeicher.
    const searching = terms.length > 0 && query.before === undefined && await this.searchServer(folders, terms, opts) === "running";
    let groups = await this.store.findThreads(filter, opts.signal);
    if (terms.length === 0 && !query.unread && !query.flagged && !vip && groups.length <= limit) {
      // Am Ende des Zwischenspeichers angekommen: die nächsten älteren Köpfe holen, solange der Mailserver welche hat.
      const jobs = folders.flatMap((f) => { const w = this.workers.get(f.accountId); return w?.hasOlder(f.path) ? [w.run((s) => w.loadOlder(s, f.path, OLDER_PAGE)).catch(() => 0)] : []; });
      if (jobs.length) { await this.within(Promise.all(jobs)); groups = await this.store.findThreads(filter, opts.signal); }
    }
    const older = terms.length === 0 && !vip && !query.unread && !query.flagged && folders.some((f) => this.workers.get(f.accountId)?.hasOlder(f.path));
    return { threads: this.withMarks(groups.slice(0, limit)), more: groups.length > limit || older, ...(searching ? { searching } : {}) };
  }

  /** Unterhaltungen der Liste mit dem, was Based sich zu ihnen merkt. */
  private withMarks(groups: readonly MessageRow[][]): MailThreadSummary[] {
    const vips = new Set(this.marks.senders().filter((s) => s.vip).map((s) => s.address));
    const marks = this.marks.of(groups.map((rows) => rows[0]!.threadId));
    return groups.map((rows) => {
      const t = MailService.threadSummary(rows), key = MailMarks.threadKey(t.accountId, t.id);
      const reminder = marks.reminders.get(key);
      // Steht nur eine Erinnerung hier, darf „Archivieren“ nicht die gesendete oder archivierte Mail verschieben.
      const inbox = reminder ? this.store.folderByRole(t.accountId, "inbox")?.path : undefined;
      return {
        ...t,
        ...(reminder ? { reminder, messageIds: rows.filter((m) => m.folder === inbox).map((m) => m.id), ...(reminder.due ? { sortAt: Math.max(t.date, reminder.at) } : {}) } : {}),
        ...(marks.muted.has(key) ? { muted: true } : {}),
        ...(rows.some((m) => vips.has(m.from.address.trim().toLowerCase())) ? { vip: true } : {}),
      };
    });
  }

  /** Ansicht „Reminders“: woran Based noch erinnert, das Nächste zuerst (ohne Blättern, höchstens 500). */
  private async reminderThreads(accounts: readonly AccountRow[], query: MailThreadQuery, signal?: AbortSignal): Promise<{ threads: MailThreadSummary[]; more: boolean }> {
    const waiting = this.marks.reminders(accounts.map((a) => a.id)).filter((r) => !r.reminder.due).slice(0, 500);
    if (!waiting.length || query.before !== undefined) return { threads: [], more: false };
    const folders = accounts.flatMap((a) => this.store.folders(a.id)).filter((f) => f.role !== "trash" && f.role !== "junk" && f.role !== "drafts");
    const terms = parseSearch(query.q);
    const groups = await this.store.findThreads({ folders, terms, unread: query.unread, flagged: query.flagged, threadIds: waiting.map((r) => r.threadId), limit: 500 }, signal);
    // Während der Suche kann eine Erinnerung gelöscht worden sein.
    return { threads: this.withMarks(groups).filter((t) => t.reminder).sort((a, b) => a.reminder!.at - b.reminder!.at), more: false };
  }

  // MARK: Gespeicherte Suchen

  /** Wo sie sucht: überall außer Entwürfen, Papierkorb und Spam; eigene Ordner, sobald man sie einmal geöffnet hat. */
  private savedFolders(search: MailSavedSearch, accounts: readonly AccountRow[]): FolderRow[] {
    return accounts.filter((a) => !search.accountId || a.id === search.accountId).flatMap((a) => this.store.folders(a.id))
      .filter((f) => !["trash", "junk", "drafts"].includes(f.role) && (f.role !== "other" || f.wanted));
  }

  private async savedThreads(id: string, accounts: readonly AccountRow[], query: MailThreadQuery, limit: number, opts: MailListOptions): Promise<{ threads: MailThreadSummary[]; more: boolean; searching?: boolean }> {
    const search = this.saved.get(id);
    if (!search) throw new MailError("This saved search no longer exists.", 404);
    const folders = this.savedFolders(search, accounts);
    const terms = [...parseSearch(search.q), ...parseSearch(query.q)];
    const searching = folders.length > 0 && query.before === undefined && await this.searchServer(folders, terms, opts) === "running";
    const groups = await this.store.findThreads({ folders, terms, unread: query.unread, flagged: query.flagged, before: query.before, beforeId: query.beforeId, limit }, opts.signal);
    const threads = this.withMarks(groups.slice(0, limit)).map((t, i) => {
      // Archivieren und Verschieben gelten dem, was im Posteingang liegt, sonst dem Ordner der neuesten Mail; Gesendetes bleibt liegen.
      const rows = groups[i]!, roleAt = (m: MessageRow) => folders.find((f) => f.accountId === m.accountId && f.path === m.folder)?.role;
      const from = rows.find((m) => roleAt(m) === "inbox") ?? rows.filter((m) => roleAt(m) !== "sent").at(-1) ?? rows.at(-1)!;
      const role = roleAt(from), here = rows.filter((m) => m.folder === from.folder);
      // Gmail führt jede Mail auch unter „All Mail“: dieselbe Nachricht zählt einmal.
      const count = new Set(rows.map((m) => m.messageId || m.id)).size;
      return { ...t, count, messageIds: here.map((m) => m.id), origin: role && role !== "other" ? role : from.folder };
    });
    return { threads, more: groups.length > limit, ...(searching ? { searching } : {}) };
  }

  async searches(): Promise<MailSavedSearch[]> {
    const accounts = this.store.accounts(), out: MailSavedSearch[] = [];
    for (const s of this.saved.list()) out.push({ ...s, unread: await this.store.countThreads({ folders: this.savedFolders(s, accounts), terms: parseSearch(s.q), unread: true, limit: 98 }) });
    return out;
  }
  async saveSearch(input: MailSavedInput): Promise<MailSavedSearch> {
    if (input.accountId !== undefined) this.requireAccount(input.accountId);
    const to = input.apply?.to?.trim();
    if (to && !roleOf(to)) {
      if (input.accountId === undefined) throw new MailError("A mailbox of your own belongs to one account. Choose the account first.", 400);
      const folder = this.store.getFolder(input.accountId, to);
      if (!folder) throw new MailError("This mailbox does not exist.", 404);
      // Was dorthin geräumt wird, soll die Suche auch dort finden.
      if (!folder.wanted) this.store.saveFolder({ ...folder, wanted: true });
    }
    if (to && ["inbox", "sent", "drafts"].includes(roleOf(to) ?? "")) throw new MailError("New mail can’t be moved there.", 400);
    const search = this.saved.save(input);
    this.bump();
    return search;
  }
  async deleteSearch(id: string): Promise<void> {
    this.saved.remove(id);
    this.bump();
  }

  /**
   * Neue Mail im Posteingang nach den gespeicherten Suchen einordnen. Der erste Ordner gewinnt, gelesen und Flagge gelten
   * von allen. Geprüft wird, was beim Eingang da ist: Absender, Empfänger, Betreff und der Anfang des Textes.
   * `true`: sie verlässt den Posteingang oder gilt schon als gelesen.
   */
  private sort(row: MessageRow, done: () => void): boolean {
    const hits = this.saved.list().filter((s) => s.apply && (!s.accountId || s.accountId === row.accountId) && this.store.matching([row.id], parseSearch(s.q)).length > 0).map((s) => s.apply!);
    if (!hits.length) { done(); return false; }
    const to = hits.find((a) => a.to)?.to, read = hits.some((a) => a.read), flag = hits.some((a) => a.flag);
    void (async () => {
      if ((read && row.unread) || (flag && !row.flagged)) await this.setFlags([row.id], { ...(read ? { unread: false } : {}), ...(flag ? { flagged: true } : {}) });
      if (to) await this.move([row.id], to);
    })().catch(() => this.log.warning("mail: could not sort new mail by a saved search")).finally(done);
    return !!to || read;
  }

  // MARK: Erinnerungen, stumm, Absender, Abbestellen

  async mark(threadIds: readonly string[], change: MailMarkChange): Promise<void> {
    const threads = [...new Set(threadIds)].map((id) => this.store.threadHeads(id)).filter((rows) => rows.length > 0);
    if (!threads.length) throw new MailError("This conversation does not exist (it may have been moved or deleted).", 404);
    this.store.transaction(() => {
      for (const rows of threads) {
        const { accountId, threadId } = rows[0]!;
        const inbox = this.store.folderByRole(accountId, "inbox")?.path;
        if (change.remind === null) this.marks.clear(accountId, threadId);
        else if (change.remind) this.marks.remind(accountId, threadId, { ...change.remind, anywhere: !rows.some((m) => m.folder === inbox) });
        if (change.muted !== undefined) this.marks.setMuted(accountId, threadId, change.muted);
      }
    });
    this.bump();
  }

  private followUps(accountId: string): boolean { return this.store.meta(`follow-ups-off/${accountId}`) !== "1"; }

  /** Eine eigene Mail steht neu in „Sent“, gleich mit welchem Programm geschrieben. */
  private sent(row: MessageRow, env: RemoteEnvelope) {
    this.host.agentAddress?.sent(row);
    this.marks.answered(row.accountId, row.threadId);
    if (!this.followUps(row.accountId) || !env.preview || row.date <= this.now() - FOLLOW_UP_AFTER) return;
    const self = this.store.accounts();
    const people = [...row.to, ...row.cc].map((a) => a.address).filter((a) => a && !self.some((x) => sameAddress(x.email, a)));
    // Der Anfang des Textes reicht; Zitat und Weitergeleitetes gehören nicht zur eigenen Frage.
    const text = snippetOf(env.preview.html ? htmlToText(env.preview.text) : env.preview.text, 2000);
    if (expectsReply(text, people)) this.marks.awaitReply(row.accountId, row.threadId, Math.min(row.date, this.now()));
  }

  /** Ist die eigene Mail von damals immer noch die letzte der Unterhaltung? */
  private unanswered(accountId: string, threadId: string, sent: number): { anywhere: boolean } | undefined {
    const skip = new Set((["trash", "junk", "drafts"] as const).map((r) => this.store.folderByRole(accountId, r)?.path));
    const rows = this.store.threadHeads(threadId).filter((m) => m.accountId === accountId && !skip.has(m.folder));
    const last = rows.at(-1), inbox = this.store.folderByRole(accountId, "inbox")?.path;
    if (!last || last.date > sent || (last.folder !== this.store.folderByRole(accountId, "sent")?.path && !this.store.accounts().some((a) => sameAddress(a.email, last.from.address)))) return undefined;
    return { anywhere: !rows.some((m) => m.folder === inbox) };
  }

  private remindersDue(due: DueReminder[]) {
    for (const d of due) {
      // Ein Vorschlag steht nur in der Liste; melden soll sich nur, was der Mensch selbst gesetzt hat.
      if (d.kind === "follow-up") continue;
      const newest = this.store.threadHeads(d.threadId).at(-1);
      if (!newest) { this.marks.clear(d.accountId, d.threadId); continue; }
      this.seq++;
      this.buffer({ seq: this.seq, reminder: { type: "mail.reminder", accountId: d.accountId, threadId: d.threadId, kind: d.kind, subject: newest.subject, from: newest.from, at: d.at } });
    }
    this.bump();
  }

  async senders(): Promise<MailSender[]> { return this.marks.senders(); }
  async setSender(address: string, patch: MailSenderPatch): Promise<MailSender> {
    if (patch.blocked && this.store.accounts().some((a) => sameAddress(a.email, address))) throw new MailError("You can’t block your own address.", 400);
    const sender = this.marks.setSender(address, patch);
    this.bump();
    return sender;
  }

  /** In den Spam-Ordner; Konten ohne einen räumen in den Papierkorb. */
  private async moveToJunk(ids: string[]) {
    const rows = this.store.getMessages(ids);
    for (const accountId of new Set(rows.map((m) => m.accountId)))
      await this.move(rows.filter((m) => m.accountId === accountId).map((m) => m.id), this.store.folderByRole(accountId, "junk") ? "junk" : "trash");
  }

  private unsubscribeInfo(accountId: string, list: MessageBody["list"]): MailUnsubscribe | undefined {
    if (!list) return undefined;
    const at = this.marks.unsubscribedAt(accountId, list.id);
    const done = at === undefined ? {} : { at };
    if (list.oneClick) return { how: "request", to: new URL(list.oneClick).hostname, ...done };
    if (list.mail) return { how: "email", to: list.mail.to, ...done };
    return list.web ? { how: "web", to: new URL(list.web).hostname, url: list.web, ...done } : undefined;
  }

  async unsubscribe(messageId: string): Promise<MailUnsubscribe> {
    const m = this.store.getMessage(this.resolve(messageId));
    if (!m) throw new MailError("This message does not exist (it may have been moved or deleted).", 404);
    const list = (m.body ?? (await this.load(m)).body).list;
    if (!list) throw new MailError("This message has no way to unsubscribe.", 422);
    if (!list.oneClick && !list.mail) throw new MailError("This list can only be left on its own page.", 409);
    let asked = false;
    if (list.oneClick) {
      const status = await (this.options.unsubscribePost ?? postOneClick)(list.oneClick).catch((e: unknown) => { if (e instanceof MailError) throw e; return 0; });
      asked = status >= 200 && status < 400;
      if (!asked) this.log.warning("mail: unsubscribe request failed", { status });
    }
    if (!asked && list.mail) {
      const account = this.requireAccount(m.accountId);
      const { compose, recipients } = await this.outgoing({ accountId: account.id, to: [{ address: list.mail.to }], subject: list.mail.subject, text: list.mail.body }, account, true);
      await this.submit(account, compose, recipients, undefined);
      asked = true;
    }
    if (!asked) throw Object.assign(new MailError("The list did not accept the request. Try again later, or use the link in the message.", 502), { notSent: true });
    this.marks.noteUnsubscribed(m.accountId, list.id);
    this.bump();
    return this.unsubscribeInfo(m.accountId, list)!;
  }

  /** Ein einzelnes Datum einer Reihe hat seinen eigenen Stand. */
  private static inviteKey(i: Invitation): string { return i.occurrence ? `${i.uid}\n${i.occurrence}` : i.uid; }

  private inviteInfo(accountId: string, invite: Invitation | undefined): MailInvite | undefined {
    if (!invite) return undefined;
    const { echo: _echo, sequence, ...rest } = invite;
    // Die Antwort eines anderen gehört zum eigenen Termin und sagt nichts über den Stand einer Einladung.
    if (invite.method === "reply") return { ...rest, canAnswer: false };
    const key = MailService.inviteKey(invite), me = this.store.getAccount(accountId)?.email.toLowerCase();
    this.marks.sawInvite(accountId, key, sequence, invite.method === "cancel");
    const state = this.marks.invite(accountId, key)!;
    const later = invite.method === "cancel" ? undefined : state.cancelled ? "cancelled" as const : state.sequence > sequence ? "changed" as const : undefined;
    // Sonst gilt, was der Einladende schon weiß (Zusage von einem anderen Gerät).
    const answer = state.answer && state.answered >= sequence ? state.answer : invite.people.find((p) => p.address.toLowerCase() === me)?.answer;
    return {
      ...rest, ...(answer ? { answer } : {}), ...(later ? { later } : {}), ...(state.eventId ? { eventId: state.eventId } : {}),
      canAnswer: invite.method === "request" && !later && !!invite.organizer && invite.organizer.address.toLowerCase() !== me,
    };
  }

  private async inviteOf(messageId: string) {
    const m = this.store.getMessage(this.resolve(messageId));
    if (!m) throw new MailError("This message does not exist (it may have been moved or deleted).", 404);
    const invite = (m.body && !this.outdated(m) ? m.body : (await this.load(m)).body).invite;
    if (!invite || invite.method === "reply") throw new MailError("This message is not an invitation.", 422);
    return { m, invite, key: MailService.inviteKey(invite), info: this.inviteInfo(m.accountId, invite)! };
  }

  /** Dem Einladenden antworten. Nur auf Klick; die Antwort geht vom Konto, das die Einladung bekommen hat. */
  async answerInvite(messageId: string, answer: MailInviteAnswer): Promise<MailInvite> {
    const { m, invite, key, info } = await this.inviteOf(messageId);
    if (!info.canAnswer) throw new MailError(info.later === "cancelled" ? "This event was cancelled." : info.later ? "This event has changed. Answer the newer invitation." : "This invitation does not ask for an answer.", 409);
    const account = this.requireAccount(m.accountId);
    if (account.paused) throw new MailError("This account is paused. Resume it to send mail.", 409);
    const word = { accepted: "Accepted", tentative: "Maybe", declined: "Declined" }[answer], who = account.senderName || account.email;
    const text = { accepted: `${who} accepted this invitation.`, tentative: `${who} might come.`, declined: `${who} declined this invitation.` }[answer];
    const { compose, recipients } = await this.outgoing({ accountId: account.id, to: [{ address: invite.organizer!.address }], subject: `${word}: ${invite.title}`, text, replyTo: m.id }, account, true);
    await this.submit(account, { ...compose, calendarReply: invitationReply(invite, { address: account.email, name: account.senderName }, answer, this.now()) }, recipients, undefined);
    // Die Antwort ist hinaus: lässt sie sich hier nicht vermerken, darf niemand sie deshalb noch einmal schicken.
    try {
      this.marks.answerInvite(m.accountId, key, invite.sequence, answer);
      this.bump();
      return this.inviteInfo(m.accountId, invite)!;
    } catch (e) {
      this.log.warning("mail: could not store the answer to an invitation", { error: e instanceof Error ? e.name : "unknown" });
      return { ...info, answer };
    }
  }

  /** Stand einer Einladung, wie `answerInvite` ihn zuletzt gab. */
  async invite(messageId: string): Promise<MailInvite> { return (await this.inviteOf(messageId)).info; }

  async linkInvite(messageId: string, eventId: string | null): Promise<MailInvite> {
    const { m, invite, key } = await this.inviteOf(messageId);
    this.marks.linkInvite(m.accountId, key, eventId);
    this.bump();
    return this.inviteInfo(m.accountId, invite)!;
  }

  /**
   * `callers`: wer gerade auf die Antwort wartet; `until`: bis dahin gilt die Suche auch ohne Wartenden als gewollt.
   * `late`: jemand bekam schon „sucht noch“ zur Antwort und erfährt das Ende über `wait`.
   */
  private readonly remoteSearches = new Map<string, { at: number; job?: Promise<unknown>; callers: number; until: number; late?: boolean }>();

  /** `done`: Treffer stehen im Zwischenspeicher (oder es gab nichts zu fragen); `running`: der Mailserver sucht noch. */
  private async searchServer(folders: readonly { accountId: string; path: string }[], query: SearchQuery, opts: MailListOptions = {}): Promise<"done" | "running"> {
    const searches = remoteSearches(query).map((terms) => ({ terms, ...remoteCriteria(terms) })).filter((s) => s.criteria.length > 0);
    const asked: { job?: Promise<unknown>; callers: number; until: number; late?: boolean }[] = [];
    for (const { f, terms, criteria, words } of folders.flatMap((f) => searches.map((s) => ({ f, ...s })))) {
      const w = this.workers.get(f.accountId);
      if (!w?.connected) continue;
      const key = [f.accountId, f.path, ...terms].join("\n");
      const last = this.remoteSearches.get(key);
      if (last?.job) { asked.push(last); continue; }
      if (last && this.now() - last.at < REMOTE_SEARCH_FRESH_MS) continue;
      const entry: { at: number; job?: Promise<unknown>; callers: number; until: number; late?: boolean } = { at: this.now(), callers: 0, until: 0 };
      const forget = () => { if (this.remoteSearches.get(key) === entry) this.remoteSearches.delete(key); };
      // Ein Konto arbeitet Aufträge nacheinander ab. Wer weitertippt, lässt überholte Suchen zurück: die fallen hier aus,
      // sonst wartete die richtige (und jede Mail, die man öffnet) hinter ihnen.
      entry.job = w.run(async (s) => (entry.callers > 0 || entry.late || this.now() < entry.until ? w.searchRemote(s, f.path, criteria, words, REMOTE_HITS) : forget()), SYNC)
        .catch(forget)
        .finally(() => { delete entry.job; if (entry.late) this.bump(); });
      this.remoteSearches.set(key, entry);
      if (this.remoteSearches.size > 200) this.remoteSearches.delete(this.remoteSearches.keys().next().value!);
      asked.push(entry);
    }
    if (asked.length === 0) return "done";
    if (opts.atOnce) {
      for (const e of asked) e.until = this.now() + REMOTE_SEARCH_GRACE_MS;
      return "running";
    }
    let left = false;
    // Wer abbricht, hat inzwischen etwas anderes gefragt: dann gilt auch die Frist von `atOnce` nicht mehr.
    const leave = () => { if (!left) { left = true; for (const e of asked) if (--e.callers === 0) e.until = 0; } };
    for (const e of asked) e.callers++;
    if (opts.signal?.aborted) leave(); else opts.signal?.addEventListener("abort", leave);
    try {
      if (await this.within(Promise.all(asked.map((e) => e.job)))) return "done";
      if (!left) for (const e of asked) if (e.job) e.late = true;
      return "running";
    } finally {
      opts.signal?.removeEventListener("abort", leave);
      leave();
    }
  }

  /** Höchstens `REMOTE_WAIT_MS` warten. `false`: läuft noch. */
  private within(job: Promise<unknown>): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      job.then(() => true, () => true),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), REMOTE_WAIT_MS); timer.unref?.(); }),
    ]).finally(() => clearTimeout(timer));
  }

  private resolve(id: string): string {
    let cur = id;
    for (let i = 0; i < 8; i++) { const next = this.aliases.get(cur); if (!next) break; cur = next; }
    return cur;
  }

  private full(m: MessageRow, body: MessageBody): MailMessage {
    const unsubscribe = this.unsubscribeInfo(m.accountId, body.list), invite = this.inviteInfo(m.accountId, body.invite);
    return { ...MailService.summary(m), snippet: m.snippet, bcc: body.bcc, replyTo: body.replyTo, text: body.text, ...(body.html !== undefined ? { html: body.html } : {}), remoteImages: body.remoteImages, attachments: body.attachments, ...(unsubscribe ? { unsubscribe } : {}), ...(invite ? { invite } : {}) };
  }

  /** Inhalt vom Server holen, lesen, zwischenspeichern. Gleichzeitige Anfragen teilen sich einen Abruf. */
  private load(m: MessageRow, fetched?: Promise<Buffer | undefined>, ahead = false): Promise<{ body: MessageBody; attachments: ParsedAttachment[] }> {
    const running = this.loading.get(m.id);
    if (running) return running;
    const job = (async () => {
      const w = this.workers.get(m.accountId);
      if (!w) throw new MailError(this.store.getAccount(m.accountId)?.paused ? "This account is paused. Resume it to read this message." : "This account is not connected to its mail server right now.", 503);
      let source: Buffer | undefined;
      try {
        const validity = this.validity(m);
        source = await (fetched ?? w.read((s) => s.fetchSource(m.folder, m.uid, validity), (r) => r !== undefined));
      } catch (e) {
        throw describeFailure(e, this.requireAccount(m.accountId), 502);
      }
      if (!source) {
        // Inzwischen verschoben: am neuen Ort lesen.
        const moved = this.resolve(m.id) !== m.id ? this.store.getMessage(this.resolve(m.id)) : undefined;
        if (moved) return this.load(moved);
        this.store.deleteMessages([m.id]);
        this.bump();
        throw new MailError("This message is no longer on the mail server.", 404);
      }
      const mail = await parseMail(source);
      const attachments = mail.attachments.map(({ bytes: _bytes, ...meta }) => meta);
      const body: MessageBody = { text: mail.text, html: mail.html, remoteImages: mail.remoteImages, bcc: mail.bcc, replyTo: mail.replyTo, attachments, ...(mail.list ? { list: mail.list } : {}), ...(mail.invite ? { invite: mail.invite } : {}), v: BODY_VERSION };
      const before = this.store.getMessage(m.id);
      this.store.saveBody(m, body, snippetOf(mail.text));
      if (++this.bodySaves % 50 === 0) this.store.trimBodies(m.accountId, this.host.opts.bodyCache);
      if (!ahead) this.remember(m.id, mail.attachments);
      const after = this.store.getMessage(m.id);
      if (before && after && (before.snippet !== after.snippet || before.hasAttachments !== after.hasAttachments)) this.bump();
      return { body, attachments: mail.attachments };
    })().finally(() => this.loading.delete(m.id));
    this.loading.set(m.id, job);
    return job;
  }

  /** UIDVALIDITY, unter der die Zeile entstand: hat der Ordner beim Anbieter eine neue, meint die UID dort eine andere Mail. */
  private validity(m: Pick<MessageRow, "accountId" | "folder">): string | undefined {
    return this.store.getFolder(m.accountId, m.folder)?.uidValidity || undefined;
  }

  /**
   * Inhalte mehrerer Nachrichten holen: je Ordner ein Abruf statt einer je Nachricht. Danach stehen sie in `loading`; wer
   * eine braucht, wartet mit `load` nur auf diese. `ahead`: im Voraus – ganz hinten in der Reihe und nur Kleines.
   */
  private loadMany(rows: readonly MessageRow[], ahead = false): Promise<void> {
    const jobs = this.grouped(rows.filter((m) => !this.loading.has(m.id))).map(async (g) => {
      const w = this.workers.get(g.accountId);
      if (!w || (g.rows.length < 2 && !ahead)) return;
      const validity = this.validity(g.rows[0]!);
      const waiting = new Map(g.rows.map((m) => {
        let settle!: (source: Buffer | undefined | Promise<Buffer | undefined>) => void;
        const source = new Promise<Buffer | undefined>((resolve) => { settle = resolve; });
        return [m.uid, { m, settle, source }];
      }));
      // Vorausgeholtes erst beim Eintreffen anmelden: wer die Mail vorher öffnet, soll nicht auf das Ende der Reihe warten.
      if (!ahead) for (const x of waiting.values()) void this.load(x.m, x.source).catch(() => undefined);
      const job = async (s: MailSession) => {
        if (!s.fetchSources) return false;
        await s.fetchSources(g.folder, [...waiting.keys()], validity, async (uid, source) => {
          const x = waiting.get(uid);
          if (!x) return;
          waiting.delete(uid);
          // Holt sie inzwischen jemand selbst, wartet dessen Auftrag auf das Ende von diesem hier: nicht auf ihn warten.
          if (ahead && (this.loading.has(x.m.id) || this.store.getMessage(x.m.id)?.body)) return;
          x.settle(source instanceof Error ? Promise.reject(source) : source);
          if (ahead && source instanceof Error) x.source.catch(() => undefined);
          // Eine nach der anderen lesen, damit nicht alle zugleich im Speicher liegen.
          else await this.load(x.m, x.source, ahead).then(() => undefined, () => undefined);
        }, ahead ? PREFETCH_BYTES : undefined);
        return waiting.size === 0;
      };
      if (ahead) { await w.run(job, IDLE).catch(() => undefined); return; }
      await w.read(job, (all) => all).catch(() => undefined);
      // Was fehlt (gelöscht, oder der gemeinsame Abruf ging schief), einzeln: dort steht auch, warum.
      for (const { m, settle } of waiting.values()) settle(w.read((s) => s.fetchSource(m.folder, m.uid, validity), (r) => r !== undefined));
    });
    return Promise.all(jobs).then(() => undefined);
  }

  /** Inhalte gerade eingetroffener, ungelesener Mails holen, bevor jemand sie öffnet. Der Mailserver erfährt kein „gelesen“ (PEEK). */
  private prefetch(ids: readonly string[]) {
    const rows = this.closed ? [] : this.store.getMessages(ids).filter((m) => m.unread).sort((a, b) => b.date - a.date).slice(0, this.options.prefetch ?? PREFETCH);
    if (rows.length) void this.loadMany(rows, true);
  }

  private remember(id: string, attachments: ParsedAttachment[]) {
    this.parsed.delete(id);
    if (attachments.length === 0 || attachments.reduce((n, a) => n + a.bytes.byteLength, 0) > (16 << 20)) return;
    this.parsed.set(id, attachments);
    while (this.parsed.size > 4) this.parsed.delete(this.parsed.keys().next().value!);
  }

  /** Der Inhalt wurde gelesen, bevor Based die heutigen Felder kannte, und lässt sich gerade neu holen. */
  private outdated(m: MessageRow): boolean {
    return (m.body?.v ?? 1) < BODY_VERSION && !!this.workers.get(m.accountId)?.connected;
  }

  async message(id: string): Promise<MailMessage> {
    const m = this.store.getMessage(this.resolve(id));
    if (!m) throw new MailError("This message does not exist (it may have been moved or deleted).", 404);
    if (m.body && !this.outdated(m)) return this.full(m, m.body);
    const { body } = m.body ? await this.load(m).catch(() => ({ body: m.body! })) : await this.load(m);
    return this.full(this.store.getMessage(m.id) ?? m, body);
  }

  /**
   * `mail:…` aus dem Workspace (Verbindung, Aufgabe aus einer Mail, based://mail/…): die undurchsichtige Kennung steht in
   * den Tabellen von `registerMailTasks`, dahinter kann aber auch direkt die Kennung der Unterhaltung stehen.
   */
  private linkedThread(id: string): { thread: string; account?: string | undefined } {
    if (!id.startsWith("mail:")) return { thread: id };
    for (const table of ["server_mail_sources", "server_mail_links"]) {
      if (!this.store.db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [table]).length) continue;
      const row = this.store.db.all(`SELECT account, thread FROM ${table} WHERE id = ? LIMIT 1`, [id])[0];
      if (row) return { thread: String(row.thread), account: String(row.account) };
    }
    return { thread: id.slice("mail:".length) };
  }

  /**
   * Die Nachrichten einer Unterhaltung, wie man sie liest: ohne Papierkorb, Spam und Entwürfe, jede Mail einmal. Aus
   * einem dieser Ordner geöffnet (`from`, Rolle oder Pfad) gehört dazu, was dort liegt; sonst fehlte gerade die angeklickte.
   */
  private conversation(id: string, bodies = true, drafts = false, from?: string): MessageRow[] {
    const linked = this.linkedThread(id);
    const all = (bodies ? this.store.threadMessages(linked.thread) : this.store.threadHeads(linked.thread)).filter((m) => linked.account === undefined || m.accountId === linked.account);
    if (all.length === 0) return [];
    const roles = new Map(this.store.folders(all[0]!.accountId).map((f) => [f.path, f.role]));
    // Papierkorb, Spam und Entwürfe gehören nicht in die Unterhaltung – außer sie besteht nur daraus.
    const opened = (m: MessageRow) => from !== undefined && (m.folder === from || roles.get(m.folder) === roleOf(from));
    const hidden = (m: MessageRow) => { const r = roles.get(m.folder); if (opened(m)) return false; return r === "trash" || r === "junk" || (r === "drafts" && !drafts); };
    const visible = all.some((m) => !hidden(m)) ? all.filter((m) => !hidden(m)) : all;
    // Dieselbe Mail in zwei Ordnern (Gmail: Posteingang und Alle Nachrichten) nur einmal; der Posteingang gewinnt.
    const rank = (m: MessageRow) => opened(m) ? -1 : ["inbox", "sent", "other", "archive", "drafts", "junk", "trash"].indexOf(roles.get(m.folder) ?? "other");
    const byMessageId = new Map<string, MessageRow>();
    const rows: MessageRow[] = [];
    for (const m of visible) {
      const key = m.messageId;
      const twin = key ? byMessageId.get(key) : undefined;
      if (!twin) { if (key) byMessageId.set(key, m); rows.push(m); continue; }
      if (rank(m) < rank(twin)) { rows[rows.indexOf(twin)] = m; byMessageId.set(key!, m); }
    }
    return rows;
  }

  /** Kennungen von Unterhaltungen in die ihrer Nachrichten auflösen, ohne Inhalte zu lesen oder zu holen; alles andere bleibt stehen. */
  async messageIds(ids: readonly string[]): Promise<{ ids: string[]; threads: number }> {
    const out = new Set<string>();
    let threads = 0;
    for (const id of ids) {
      const rows = this.conversation(id, false);
      if (rows.length) threads++;
      for (const m of rows.length ? rows.map((r) => r.id) : [id]) out.add(m);
    }
    return { ids: [...out], threads };
  }

  /** `drafts`: gesicherte Entwürfe mitgeben, sonst wäre eine gesicherte Antwort im Ordner Drafts nicht zu sehen (Prüfung 26.12.2026, C07-1). */
  async thread(id: string, opts: MailThreadOptions = {}): Promise<MailThread> {
    const rows = this.conversation(id, true, opts.drafts, opts.folder);
    if (rows.length === 0) throw new MailError("This conversation does not exist (it may have been moved or deleted).", 404);
    const messages: MailMessage[] = [];
    // Alle fehlenden Inhalte zugleich anfordern, dann der Reihe nach einsammeln.
    const missing = rows.filter((m) => !m.body);
    void this.loadMany(missing);
    const loads = new Map(missing.map((m) => [m.id, this.load(m)]));
    for (const l of loads.values()) l.catch(() => undefined);
    for (const m of rows) {
      // Vor `BODY_VERSION` gelesen: nur die neueste noch einmal holen, sonst hinge eine lange Unterhaltung am Mailserver.
      if (m.body && !(m === rows.at(-1) && this.outdated(m))) { messages.push(this.full(m, m.body)); continue; }
      try {
        const { body } = await (loads.get(m.id) ?? this.load(m));
        messages.push(this.full(this.store.getMessage(m.id) ?? m, body));
      } catch (e) {
        if (e instanceof MailError && e.status === 404) continue;
        // Nicht erreichbar: lieber die Vorschau zeigen als die ganze Unterhaltung verweigern.
        messages.push(m.body ? this.full(m, m.body) : { ...this.full(m, { text: m.snippet, remoteImages: false, bcc: [], replyTo: [], attachments: [] }), previewOnly: true });
      }
    }
    if (messages.length === 0) throw new MailError("This conversation does not exist (it may have been moved or deleted).", 404);
    const now = new Map(this.store.getMessages(messages.map((m) => m.id)).map((m) => [m.id, m]));
    const kept = rows.filter((m) => messages.some((x) => x.id === m.id)).map((m) => now.get(m.id) ?? m);
    return { ...this.withMarks([kept])[0]!, messageIds: kept.map((m) => m.id), messages };
  }

  async importMailbox(target: MailImportTarget, messages: string[]): Promise<MailImportResult> {
    const { accountId, path, email, create } = target;
    const worker = this.requireWorker(accountId);
    const records = prepareImport(messages);
    const result: MailImportResult = { imported: 0, duplicates: 0, remaining: records.length };
    const seen = new Set<string>();
    try {
      await worker.run(async session => {
        if (this.requireAccount(accountId).email !== email) throw new MailError("Check the destination account again.", 409);
        let folder = this.store.getFolder(accountId, path);
        if (!folder && create && path === MAIL_IMPORT_FOLDER) {
          await session.createFolder(path);
          folder = { accountId, path, name: path, role: "other", wanted: true, uidValidity: "", unread: 0, total: 0 };
          this.store.saveFolder(folder);
        }
        if (!folder || !mailImportDestination(folder)) throw new MailError("Select Archive or a personal folder.", 400);
        if (!folder.wanted) this.store.saveFolder({ ...folder, wanted: true });
        try {
          // A serialized account job covers both SEARCH and APPEND, including simultaneous retries.
          for (const record of records) {
            const key = record.id.toLowerCase();
            if (seen.has(key) || await session.hasMessageId(path, record.id)) result.duplicates++;
            else {
              await session.append(path, record.raw, ["\\Seen"]);
              result.imported++;
            }
            seen.add(key);
            result.remaining--;
          }
        } finally {
          try { await worker.syncFolder(session, path); }
          catch { result.warning = "Refresh the folder to see the latest messages."; }
          this.bump();
        }
      });
    } catch (e) {
      const failure = this.actionError(e, accountId, "Could not verify or add the next message. Check the folder before trying again.");
      if (result.remaining === records.length) throw failure;
      result.warning = failure.message;
    }
    return result;
  }

  /** Return the original RFC 822 message. Rebuilding from display text would lose headers and MIME parts. */
  async source(messageId: string): Promise<Buffer> {
    const m = this.store.getMessage(this.resolve(messageId));
    if (!m) throw new MailError("The original message is no longer available.", 404);
    const worker = this.requireWorker(m.accountId);
    try {
      const validity = this.store.getFolder(m.accountId, m.folder)?.uidValidity;
      if (!validity || messageIdFor(m.accountId, m.folder, validity, m.uid) !== m.id) throw new MailError("Refresh the folder and select the messages again.", 409);
      const data = await worker.read(s => s.fetchSource(m.folder, m.uid, validity), (r) => r !== undefined);
      if (!data) throw new MailError("The original message is no longer available.", 404);
      return data;
    } catch (e) {
      throw describeFailure(e, this.requireAccount(m.accountId), 502);
    }
  }

  async attachment(messageId: string, attachmentId: string): Promise<MailAttachmentContent> {
    const m = this.store.getMessage(this.resolve(messageId));
    if (!m) throw new MailError("This message does not exist (it may have been moved or deleted).", 404);
    const list = this.parsed.get(m.id) ?? (await this.load(m)).attachments;
    const a = list.find((x) => x.id === attachmentId);
    if (!a) throw new MailError("This attachment does not exist.", 404);
    return { filename: a.filename, contentType: a.contentType, bytes: a.bytes };
  }

  // MARK: Aktionen

  /** Freie Gmail-Labels. Systemordner, Systemflags und ähnlich benannte Ordner anderer Anbieter bleiben unberührt. */
  async gmailLabels(ids: string[], change?: { label: string; add: boolean }) {
    if (!ids.length || ids.length > 200) throw new MailError("Select up to 200 messages.", 400);
    const groups = this.groups(ids);
    const accountId = groups[0]?.accountId;
    if (!accountId || groups.some(g => g.accountId !== accountId) || !isGmail(this.requireAccount(accountId)))
      throw new MailError("Select messages from one Gmail account.", 400);
    if (groups.reduce((n, g) => n + g.rows.length, 0) !== ids.length)
      throw new MailError("The selection changed. Refresh your mail and try again.", 409);
    const worker = this.requireWorker(accountId);
    try {
      return await worker.run(async (session) => {
        if (!session.gmailLabels) throw new MailError("Gmail labels are unavailable.", 409);
        const names = (await session.listFolders())
          .filter(f => !f.specialUse && !/^(?:INBOX$|\\|\[(?:Gmail|Google Mail)\])/i.test(f.path)
            && !f.flags.some(flag => /^\\(?:NoSelect|Nonexistent|Important|Flagged|All|Sent|Junk|Trash|Drafts)$/i.test(flag)))
          .map(f => f.path);
        if (change && !names.includes(change.label)) throw new MailError("Choose an existing Gmail label.", 400);
        const counts = new Map<string, number>();
        // The label may itself be one of the selected folders. Its UIDs must be used before they disappear.
        if (change && !change.add) groups.sort((a, b) => Number(b.folder === change.label) - Number(a.folder === change.label));
        for (const { folder, rows } of groups) {
          const validity = this.store.getFolder(accountId, folder)?.uidValidity;
          if (!validity || rows.some(m => m.id !== messageIdFor(accountId, folder, validity, m.uid)))
            throw new MailError("The mailbox changed. Refresh your mail and try again.", 409);
          const results = await session.gmailLabels(folder, rows.map(m => m.uid), validity, change);
          for (const labels of results) for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
        }
        if (change) {
          await worker.syncFolder(session, change.label).catch(() => this.log.warning("mail: label refresh deferred"));
          this.bump();
        }
        return names.sort((a, b) => a.localeCompare(b)).map(name => ({
          name, state: counts.get(name) === ids.length ? "all" : counts.has(name) ? "some" : "none",
        }));
      });
    } catch (e) { throw this.actionError(e, accountId, "Could not update Gmail labels. Refresh your mail and try again."); }
  }

  private groups(ids: readonly string[]): { accountId: string; folder: string; rows: MessageRow[] }[] {
    return this.grouped(this.store.getMessages([...new Set(ids.map((i) => this.resolve(i)))]));
  }

  private grouped(rows: readonly MessageRow[]): { accountId: string; folder: string; rows: MessageRow[] }[] {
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

  async setFlags(ids: readonly string[], change: { unread?: boolean | undefined; flagged?: boolean | undefined; flagColor?: MailFlagColor | undefined }): Promise<void> {
    // Eine Farbe setzt die Flagge mit; ohne Farbe ist eine neue Flagge rot, und Entfernen räumt die Farbe weg.
    const flagged = change.flagColor ? true : change.flagged;
    const flags = { unread: change.unread, flagged, flagColor: change.flagColor ? flagColorIndex(change.flagColor) : flagged === false ? 0 : undefined };
    if (flags.unread === undefined && flags.flagged === undefined) throw new MailError("Nothing to change.", 400);
    const groups = this.groups(ids);
    if (groups.length === 0) throw new MailError("These messages do not exist (they may have been moved or deleted).", 404);
    // Zuerst alles hier ändern, damit auch der letzte Ordner nicht auf die Antworten zu den anderen wartet; dann die Server.
    const failures: unknown[] = [];
    const fields = (["unread", "flagged", "flagColor"] as const).filter((k) => flags[k] !== undefined);
    const value = (m: MessageRow, k: (typeof fields)[number]) => (k === "flagColor" ? m.flagColor ?? 0 : m[k]);
    const differ = (m: MessageRow) => fields.filter((k) => value(m, k) !== flags[k]);
    // Steht hier schon, was verlangt ist, weil dieselbe Änderung gerade läuft: ihr Ergebnis gilt auch für diese.
    const joined = groups.map((g) => new Set(g.rows.flatMap((m) => fields.flatMap((k) => (value(m, k) === flags[k] ? this.flagging.get(m.id + "\n" + k) ?? [] : [])))));
    const work = groups.flatMap((g, i) => {
      const changed = g.rows.filter((m) => differ(m).length > 0);
      if (changed.length === 0) return [];
      let w: AccountWorker;
      try { w = this.requireWorker(g.accountId); } catch (e) { failures[i] = e; return []; }
      const unreadDelta = flags.unread === undefined ? 0 : changed.filter((m) => m.unread !== flags.unread).length * (flags.unread ? 1 : -1);
      this.store.transaction(() => {
        for (const m of changed) this.store.setFlags(m.id, flags);
        this.store.adjustUnread(g.accountId, g.folder, unreadDelta);
      });
      let settle!: (error?: unknown) => void;
      const done = new Promise<unknown>((resolve) => { settle = resolve; });
      const keys = changed.flatMap((m) => differ(m).map((k) => m.id + "\n" + k));
      for (const k of keys) this.flagging.set(k, done);
      /** Hat inzwischen niemand sonst dieses Feld geändert? */
      const ours = (m: MessageRow, k: string) => (this.flagging.get(m.id + "\n" + k) ?? done) === done;
      return [{ g, i, w, changed, ours, validity: this.validity(g), settle: (e?: unknown) => { for (const k of keys) if (this.flagging.get(k) === done) this.flagging.delete(k); settle(e); } }];
    });
    if (work.length) this.bump();
    const add: string[] = [], remove: string[] = [];
    if (flags.unread !== undefined) (flags.unread ? remove : add).push("\\Seen");
    if (flags.flagged !== undefined) (flags.flagged ? add : remove).push("\\Flagged");
    if (flags.flagColor !== undefined) { const bits = flagColorChange(flags.flagColor); add.push(...bits.add); remove.push(...bits.remove); }
    // Je Konto der Reihe nach (dafür sorgt der Arbeiter), mehrere Konten zugleich.
    await Promise.all(work.map(async ({ g, i, w, changed, ours, validity, settle }) => {
      /** Hier noch einmal setzen (`want`), was davon abweicht – nur Felder, die seither niemand anders geändert hat. */
      const put = (want: (m: MessageRow, k: (typeof fields)[number]) => unknown) => {
        const now = new Map(this.store.getMessages(changed.map((m) => m.id)).map((m) => [m.id, m]));
        const off = changed.flatMap((m) => { const n = now.get(m.id), ks = n ? fields.filter((k) => ours(m, k) && value(n, k) !== want(m, k)) : []; return ks.length ? [{ m, ks }] : []; });
        if (off.length === 0) return;
        this.store.transaction(() => {
          for (const { m, ks } of off) this.store.setFlags(m.id, Object.fromEntries(ks.map((k) => [k, want(m, k)])));
          this.store.adjustUnread(g.accountId, g.folder, off.reduce((n, { m, ks }) => n + (ks.includes("unread") ? (want(m, "unread") ? 1 : -1) : 0), 0));
        });
        this.bump();
      };
      try {
        await w.run((s) => s.setFlags(g.folder, changed.map((m) => m.uid), { add, remove }, validity));
        w.touched(g.folder);
        // Ein Abgleich, der vor dem Befehl an der Reihe war, hat den alten Stand vom Server zurückgeschrieben – noch einmal setzen.
        put((_m, k) => flags[k]);
        settle();
      } catch (e) {
        w.touched(g.folder);
        failures[i] = e;
        try { put(value); } finally { settle(e); }
      }
    }));
    for (const [i, others] of joined.entries()) for (const other of others) failures[i] = await other ?? failures[i];
    const failure = failures.find((e) => e !== undefined);
    if (failure) throw this.actionError(failure, groups[0]!.accountId, "The change could not be saved on the mail server.");
  }

  private actionError(e: unknown, accountId: string, fallback: string): MailError {
    if (e instanceof MailError) return e;
    const a = this.store.getAccount(accountId);
    if (e instanceof MailTransportError && a && (e.reason || (e.kind !== "other" && e.kind !== "rejected"))) return describeFailure(e, a, 502);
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

  async move(ids: readonly string[], to: string): Promise<MailMoved> {
    const target = to.trim();
    if (!target) throw new MailError("Choose where to move the messages.", 400);
    // Wer eine ältere Kennung nennt, bekommt die neue zu genau dieser.
    const asked = ids.map((id) => [id, this.resolve(id)] as const), named = new Map<string, string>();
    const groups = this.groups(ids);
    if (groups.length === 0) throw new MailError("These messages do not exist (they may have been moved or deleted).", 404);
    // Wie bei den Flags: erst verschwinden alle hier, dann verschieben die Server – je Konto der Reihe nach. Das Ziel steht
    // vorher fest, je Konto einmal (ein fehlendes Archiv wird dabei angelegt).
    const failures: unknown[] = [];
    const targets = new Map<string, { w: AccountWorker; dest: FolderRow } | undefined>();
    for (const [i, g] of groups.entries()) {
      if (targets.has(g.accountId)) continue;
      try {
        const w = this.requireWorker(g.accountId);
        targets.set(g.accountId, { w, dest: await this.destination(w, g.accountId, target) });
      } catch (e) {
        targets.set(g.accountId, undefined);
        failures[i] = e;
      }
    }
    const work = groups.flatMap((g, i) => {
      const t = targets.get(g.accountId);
      if (!t || t.dest.path === g.folder) return [];
      // Mit Inhalt merken, damit ein Zurückstellen nichts verliert.
      const full = g.rows.map((m) => this.store.getMessage(m.id) ?? m);
      const unread = full.filter((m) => m.unread).length;
      const key = g.accountId + "\n" + g.folder;
      const leaving = this.moving.get(key) ?? new Set<number>();
      this.moving.set(key, leaving);
      for (const m of full) leaving.add(m.uid);
      const validity = this.validity(g), moves = validity ? full.map((m) => ({ uidValidity: validity, uid: m.uid })) : [];
      const settled = () => {
        t.w.touched(g.folder);
        for (const m of full) leaving.delete(m.uid);
        if (leaving.size === 0) this.moving.delete(key);
      };
      return [{ g, i, ...t, full, unread, settled, validity, moves }];
    });
    if (work.length) {
      this.store.transaction(() => {
        for (const { g, full, unread, moves } of work) {
          this.store.addMoves(g.accountId, g.folder, moves);
          this.store.deleteMessages(full.map((m) => m.id));
          this.store.adjustUnread(g.accountId, g.folder, -unread);
          this.store.db.run("UPDATE mail_folders SET total = max(0, total - ?) WHERE account_id = ? AND path = ?", [full.length, g.accountId, g.folder]);
        }
      });
      this.bump();
    }
    await Promise.all(work.map(async ({ g, i, w, dest, full, unread, settled, validity, moves }) => {
      try {
        const uids = full.map((m) => m.uid);
        let map: Map<number, number> | undefined;
        try {
          // Spam-Filter lernen am Verschieben; die üblichen Merker sagen es auch denen, die darauf achten.
          const wasJunk = this.store.getFolder(g.accountId, g.folder)?.role === "junk";
          const learn = (dest.role === "junk") !== wasJunk && (dest.role === "junk" || dest.role === "inbox")
            ? dest.role === "junk" ? { add: ["$Junk"], remove: ["$NotJunk"] } : { add: ["$NotJunk"], remove: ["$Junk"] } : undefined;
          if (learn) await w.run((s) => s.setFlags(g.folder, uids, learn, validity)).catch(() => undefined);
          map = await w.run((s) => s.move(g.folder, uids, dest.path, validity));
          settled();
        } catch (e) {
          settled();
          this.store.transaction(() => {
            for (const m of full) this.store.upsertMessage(m);
            this.store.dropMoves(g.accountId, g.folder, moves);
            this.store.adjustUnread(g.accountId, g.folder, unread);
            this.store.db.run("UPDATE mail_folders SET total = total + ? WHERE account_id = ? AND path = ?", [full.length, g.accountId, g.folder]);
          });
          this.bump();
          throw e;
        }
        try { this.store.dropMoves(g.accountId, g.folder, moves); } catch { /* der nächste Abgleich sieht nach */ }
        if (this.store.getFolder(g.accountId, g.folder)?.role === "inbox") this.marks.filed(g.accountId, new Set(full.map((m) => m.threadId)));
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
              named.set(m.id, id);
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
        failures[i] = e;
      }
    }));
    const failure = failures.find((e) => e !== undefined);
    if (failure) throw this.actionError(failure, groups[0]!.accountId, "The messages could not be moved on the mail server.");
    const moved = asked.flatMap(([id, was]) => { const now = named.get(was); return now === undefined ? [] : [[id, now] as const]; });
    return moved.length ? { moved: Object.fromEntries(moved) } : {};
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
      from: input.from ?? (account.senderName ? { name: account.senderName, address: account.email } : { address: account.email }),
      to, cc, bcc, attachments: input.attachments, subject: input.subject, text: input.text, ...(html ? { html } : {}), messageId: newMessageId(input.from?.address ?? account.email), date: new Date(this.now()),
      ...(original?.messageId ? { inReplyTo: original.messageId, references: [...original.references.filter((r) => r.toLowerCase() !== original!.messageId), original.messageId].slice(-30) } : {}),
    };
    return { compose, original, recipients: [...new Set([...to, ...cc, ...bcc].map((a) => a.address.trim()).filter(Boolean))] };
  }

  async send(input: MailSendInput) {
    const account = this.requireAccount(input.accountId);
    if (account.paused) throw new MailError("This account is paused. Resume it to send mail.", 409);
    const { compose, original, recipients } = await this.outgoing(input, account, true);
    const rejected = await this.submit(account, compose, recipients, original);
    if (rejected.length) return { rejected };
  }

  /**
   * „Redirect“ wie in Apple Mail: die ursprünglichen Bytes gehen unverändert an andere, davor nur `Resent-*`
   * (RFC 5322, 3.6.6). Es entsteht keine Kopie in „Gesendet“; der Empfänger sieht den ursprünglichen Absender.
   */
  async redirect(messageId: string, to: readonly MailAddress[]): Promise<void> {
    const m = this.store.getMessage(this.resolve(messageId));
    if (!m) throw new MailError("The original message is no longer available.", 404);
    const recipients = [...new Set(to.map((a) => a.address.trim()).filter(Boolean))];
    if (!recipients.length) throw new MailError("Add at least one recipient.", 400);
    const account = this.requireAccount(m.accountId);
    if (account.paused) throw new MailError("This account is paused. Resume it to send mail.", 409);
    const source = await this.source(m.id);
    const creds = this.credentials(this.requireAccount(account.id));
    if (!creds) throw new MailError("The saved password can no longer be read. Enter it again in the account settings.", 409, "password");
    const head = [`Resent-Date: ${new Date(this.now()).toUTCString().replace("GMT", "+0000")}`, `Resent-From: <${account.email}>`, `Resent-To: ${recipients.map((r) => `<${r}>`).join(",\r\n ")}`, `Resent-Message-ID: ${newMessageId(account.email)}`];
    try {
      await this.transport.sendMail(creds, { from: account.email, to: recipients, raw: Buffer.concat([Buffer.from(head.join("\r\n") + "\r\n"), source]) });
    } catch (e) {
      this.log.warning("mail: redirect failed", { kind: e instanceof MailTransportError ? e.kind : "other" });
      throw Object.assign(describeFailure(e, account, 502), definitelyNotSent(e) ? { notSent: true } : {});
    }
    this.log.info("mail: redirected", { recipients: recipients.length });
  }

  private async submit(account: AccountRow, compose: ComposeInput, recipients: string[], original: MessageRow | undefined, begin?: () => void, accepted?: (rejected: string[]) => void) {
    const raw = await composeMail(compose);
    const current = this.requireAccount(account.id);
    if (this.closed || current.paused || deliveryRoute(current) !== deliveryRoute(account)) throw new MailError("The sending account is unavailable or changed.", 409);
    const creds = this.credentials(current);
    if (!creds && this.store.sealedPassword(current.id)?.[0] === 2) throw new MailError("Sign in with Google again.", 409);
    if (!creds) throw new MailError("The saved password can no longer be read. Enter it again in the account settings.", 409, "password");
    begin?.();
    let rejected: string[] = [];
    try {
      const result = await this.transport.sendMail(creds, { from: compose.from.address, to: recipients, raw });
      if (result) rejected = result.rejected;
    } catch (e) {
      this.log.warning("mail: send failed", { kind: e instanceof MailTransportError ? e.kind : "other" });
      if (creds.accessToken && e instanceof MailTransportError && e.kind === "auth") throw new MailError("Sign in with Google again.", 409);
      // Für die Warteschlange (delivery.ts): vor dem Übertragen gescheitert oder ausdrücklich abgelehnt heißt „nicht
      // gesendet“ mit Grund – nicht „Zustellung ungewiss“.
      throw Object.assign(describeFailure(e, account, 502), definitelyNotSent(e) ? { notSent: true } : {});
    }
    this.log.info("mail: sent", { recipients: recipients.length, reply: !!original, ...(rejected.length ? { rejected: rejected.length } : {}) });
    // Ab hier ist die Mail verschickt – was jetzt scheitert (volle Platte), darf den Aufruf nicht mehr scheitern lassen: wer
    // „nicht gesendet“ liest, schickt sie noch einmal.
    const after = async (step: () => unknown) => { try { await step(); } catch (e) { this.log.warning("mail: could not finish after sending", { error: e instanceof Error ? e.name : "unknown" }); } };
    await after(() => accepted?.(rejected));
    // Sofort, nicht erst mit der Kopie in „Gesendet“ (die es nicht bei jedem Anbieter gibt); die ist danach nicht neuer.
    // Eine Mail, ein Zeitpunkt: alle Empfänger bekommen denselben.
    const sentAt = this.now();
    await after(() => this.contacts(recipients.filter((email) => !rejected.includes(email)).map((email) => ({ email, atMs: sentAt }))));
    const w = this.workers.get(account.id);
    if (original && !original.answered) {
      await after(() => { this.store.setFlags(original.id, { answered: true }); this.bump(); });
      if (w) void w.run((s) => s.setFlags(original.folder, [original.uid], { add: ["\\Answered"] }, this.validity(original))).catch((e: unknown) => this.log.warning("mail: could not mark as answered", { error: e instanceof MailTransportError ? e.kind : "other" }));
    }
    await after(async () => {
      const sent = this.store.folderByRole(account.id, "sent");
      if (w && sent && !providerStoresSent(account.imap.host, account.smtp.host, this.store.folders(account.id).map((f) => f.path))) {
        const copy = compose.bcc?.length ? await composeMail(compose, { keepBcc: true }) : raw;
        // Zuerst festhalten: ohne Verbindung oder nach einem Neustart fehlte die eigene Mail sonst für immer in „Sent“.
        try {
          this.store.addSentCopy(account.id, compose.messageId, this.vault.seal(compose.messageId, copy.toString("base64")), this.now());
        } catch {
          // Lässt sich hier nichts speichern, bleibt der direkte Weg.
          void w.run(async (s) => { await s.append(sent.path, copy, ["\\Seen"]); await w.syncFolder(s, sent.path); })
            .catch((e: unknown) => this.log.warning("mail: could not store the sent copy", { error: e instanceof MailTransportError ? e.kind : "other" }));
        }
        void this.storeCopies(account.id);
      } else if (w && sent) {
        void w.run((s) => w.syncFolder(s, sent.path)).catch(() => undefined);
      }
    });
    return rejected;
  }

  /** Festgehaltene Kopien in „Sent“ ablegen; was scheitert, kommt beim nächsten ganzen Abgleich wieder dran (eine Woche lang). */
  private async storeCopies(accountId: string): Promise<void> {
    const w = this.workers.get(accountId);
    try {
      this.store.dropSentCopies(accountId, this.now() - COPY_KEEP_MS);
      if (!w || !this.store.sentCopies(accountId).length) return;
      await w.run(async (s) => {
        const sent = this.store.folderByRole(accountId, "sent");
        // Erst hier lesen: ein früherer Auftrag kann sie schon abgelegt haben.
        for (const c of sent ? this.store.sentCopies(accountId) : []) {
          const raw = this.vault.open(c.messageId, this.store.sentCopy(c.messageId) ?? new Uint8Array());
          // Brach der letzte Versuch mittendrin ab, liegt sie vielleicht schon dort.
          if (raw !== undefined && !(c.tried && await s.hasMessageId(sent!.path, c.messageId))) {
            this.store.triedSentCopy(c.messageId);
            await s.append(sent!.path, Buffer.from(raw, "base64"), ["\\Seen"]);
          }
          this.store.dropSentCopy(c.messageId);
        }
        if (sent) await w.syncFolder(s, sent.path);
      });
    } catch (e) {
      this.log.warning("mail: could not store the sent copy", { error: e instanceof MailTransportError ? e.kind : "other" });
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

  async reviewCandidates(accountId: string) {
    return review.candidates(this, this.requireAccount(accountId), this.now());
  }
  async prepareReply(accountId: string, messageId: string, text: string) {
    await review.prepare(this, this.requireAccount(accountId), messageId, text, this.now());
    this.bump();
  }
  async reviewBatch(accountId: string) {
    return review.batch(this, this.requireAccount(accountId));
  }
  async dismissReply(messageId: string) {
    this.store.db.run("UPDATE mail_reply_review SET state='dismissed', body='' WHERE source=? AND state IN ('pending','uncertain')", [messageId]);
    this.bump();
  }
  async sendReviewed(input: ReviewSend) {
    try { await review.sendReviewed(this, input); } finally { this.bump(); }
  }

  // MARK: Long-Poll

  async wait(after: number, opts: { timeoutSeconds?: number | undefined; signal?: AbortSignal | undefined } = {}): Promise<MailChanges> {
    const reply = (): MailChanges => {
      const fresh = this.recent.filter((r) => r.seq > after);
      const reminders = fresh.flatMap((r) => r.reminder ?? []);
      return { seq: this.seq, events: fresh.flatMap((r) => r.event ?? []), ...(reminders.length ? { reminders } : {}) };
    };
    // `after` größer als der Zähler: der Zwischenspeicher wurde gelöscht – sofort antworten, der Client fängt neu an.
    if (this.seq !== after || opts.signal?.aborted || this.closed) return reply();
    if (this.waiters.size >= (this.options.waitLimit ?? MAX_WAITERS)) throw new MailError("Too many devices are waiting for new mail. Try again in a moment.", 429);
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
