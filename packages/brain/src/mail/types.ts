// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail (Elija 11.12.2026: ein Mail-Bereich, Agenten und Routinen sortieren und fassen zusammen). Hier steht nur die
// gemeinsame Form: Konten, Ordner, Unterhaltungen, Nachrichten, das Ereignis „neue Mail“ und die Schnittstelle
// `MailApi`, über die App, Werkzeuge und Server dasselbe sprechen. IMAP und SMTP laufen im Based-Server
// (apps/server/src/mail, Routen /mail/v1/…); Konten und Mails liegen dort in `<db>.mail.sqlite`, nie im Workspace
// und nie im Sync.
import type { InviteAnswer, Invitation } from "../calendar/invite.js";

/** `reconnect`: Anmeldung abgelehnt oder Server auf Dauer nicht erreichbar – der Mensch muss etwas tun. */
export type MailAccountState = "connecting" | "connected" | "paused" | "reconnect";

export interface MailServerSettings {
  host: string;
  port: number;
  /** true: TLS von Anfang an (993, 465); false: STARTTLS (143, 587). Unverschlüsselt gibt es nicht. */
  secure: boolean;
}

/**
 * Signatur eines Kontos. `text` ist immer da (aus dem HTML abgeleitet, wenn nur HTML eingegeben wurde); `html` ist die
 * gestaltete Fassung für das Branding (Logo, Tabelle, Links), vom Server beim Speichern bereinigt.
 */
export interface MailSignature {
  text: string;
  html?: string | undefined;
}

/** Was der Mensch eingibt. Das Passwort (bei Gmail und iCloud ein App-Passwort) geht nur an den eigenen Server. */
export interface MailAccountInput {
  /** Anzeigename des Kontos („Work“); Standard: die Adresse. */
  name?: string | undefined;
  /** Name des Absenders in gesendeten Mails. */
  senderName?: string | undefined;
  email: string;
  /** Anmeldename; Standard: die Adresse. */
  user?: string | undefined;
  password: string;
  imap: MailServerSettings;
  smtp: MailServerSettings;
  /** Signatur des Kontos; `null` oder leerer Text und leeres HTML entfernt sie. Höchstens 200 KB. */
  signature?: MailSignature | null | undefined;
  /** Context overrides. An empty slot inherits the default signature for this account. */
  replySignature?: MailSignature | null | undefined;
  forwardSignature?: MailSignature | null | undefined;
}

export interface MailAccount {
  /** Nur der Anmeldetyp, keine Zugangsdaten. Ältere Konten verwenden ein Passwort. */
  auth?: "google";
  id: string;
  name: string;
  senderName?: string | undefined;
  email: string;
  user: string;
  imap: MailServerSettings;
  smtp: MailServerSettings;
  state: MailAccountState;
  /** Kurzer Grund in Menschensprache („The password was rejected.“). */
  stateText?: string | undefined;
  /** Zuletzt vollständig abgeglichen (ms). */
  syncedAt?: number | undefined;
  /** Ungelesene im Posteingang. */
  unread: number;
  /** Local reply suggestions awaiting individual review. */
  replyReviewCount?: number | undefined;
  /** Present only if the server supports a persistent, encrypted outbox. */
  delivery?: { pending: number; attention: number } | undefined;
  /** Unterhaltungen, an die Based noch erinnert. Fehlt die Zahl, kennt der Server weder Erinnerungen noch Absender-Regeln. */
  reminders?: number | undefined;
  /** Der Server kennt `MailSendInput.from`. Fehlt es, ginge ein Entwurf mit anderer Adresse still unter der des Kontos hinaus. */
  sendAs?: true | undefined;
  /** Schlägt Based hier vor, bei gesendeten Fragen ohne Antwort nachzufassen? Fehlt es, kennt der Server das nicht. */
  followUps?: boolean | undefined;
  /** Signatur, die App und Werkzeuge unter den eigenen Text und über das Zitat setzen. */
  signature?: MailSignature | undefined;
  replySignature?: MailSignature | undefined;
  forwardSignature?: MailSignature | undefined;
}

export type MailAccountPatch = Partial<Omit<MailAccountInput, "email">> & { paused?: boolean | undefined; followUps?: boolean | undefined };

export interface MailAddress { name?: string | undefined; address: string }

export type MailFolderRole = "inbox" | "sent" | "drafts" | "archive" | "trash" | "junk" | "other";
/** Rollen, die als Ziel und Filter gelten (statt eines Ordnerpfads). */
export const MAIL_ROLES: readonly MailFolderRole[] = ["inbox", "sent", "drafts", "archive", "trash", "junk"];

export interface MailFolder {
  accountId: string;
  /** IMAP-Pfad („INBOX“, „[Gmail]/Sent Mail“). */
  path: string;
  /** Anzeigename (letzter Abschnitt; Rollen heißen einheitlich „Inbox“, „Sent“ …). */
  name: string;
  role: MailFolderRole;
  unread: number;
  total: number;
}

/** Kennungen sind Text ohne Bedeutung für den Aufrufer. Nach einem Verschieben bekommt eine Nachricht eine neue. */
export interface MailMessageSummary {
  id: string;
  accountId: string;
  /** IMAP-Pfad des Ordners. */
  folder: string;
  threadId: string;
  from: MailAddress;
  to: MailAddress[];
  cc: MailAddress[];
  subject: string;
  /** Anfang des Texts ohne Zitate, höchstens 200 Zeichen. */
  snippet: string;
  /** Datum der Mail (ms). */
  date: number;
  unread: boolean;
  flagged: boolean;
  /** Farbe der Flagge, wenn es eine gibt; fehlt bei älteren Servern. */
  flagColor?: MailFlagColor | undefined;
  answered: boolean;
  hasAttachments: boolean;
}

/** Farben der Flagge wie in Apple Mail, in der Reihenfolge ihrer Kennzeichen am Mailserver. */
export const MAIL_FLAG_COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "gray"] as const;
export type MailFlagColor = (typeof MAIL_FLAG_COLORS)[number];

export interface MailAttachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  /** Im HTML eingebettet (cid:), nicht als Anhang zeigen. */
  inline: boolean;
}

export interface MailMessage extends MailMessageSummary {
  bcc: MailAddress[];
  replyTo: MailAddress[];
  /** Immer vorhanden (aus dem HTML abgeleitet, wenn die Mail keinen Textteil hat). */
  text: string;
  /** Der Mailserver gab den Inhalt gerade nicht her: `text` ist nur die Vorschau. */
  previewOnly?: true | undefined;
  /**
   * HTML der Mail, vom Server bereinigt (keine Skripte, Formulare, Ereignis-Attribute; `cid:`-Bilder als data:).
   * Die App zeigt es trotzdem nur in einem iframe mit `sandbox` und ohne Netz (CSP), bis der Mensch Bilder erlaubt.
   */
  html?: string | undefined;
  /** Die Mail lädt Bilder aus dem Netz (Tracking möglich). */
  remoteImages: boolean;
  attachments: MailAttachment[];
  /** Die Mail kommt von einer Liste, die sich abbestellen lässt (Kopfzeile List-Unsubscribe). */
  unsubscribe?: MailUnsubscribe | undefined;
  /** Die Mail enthält eine Termineinladung, eine Absage oder die Antwort auf eine Einladung. */
  invite?: MailInvite | undefined;
}

export type MailInviteAnswer = InviteAnswer;
/** Termineinladung (iTIP). Zeiten wie in `Invitation`: mit `wall` sind sie Wandzeiten, als UTC gerechnet. */
export interface MailInvite extends Omit<Invitation, "echo" | "sequence"> {
  /** Die eigene Antwort auf diesen Stand der Einladung. */
  answer?: MailInviteAnswer | undefined;
  /** Based kann dem Einladenden antworten. */
  canAnswer: boolean;
  /** Eine spätere Mail hat den Termin geändert oder abgesagt. */
  later?: "changed" | "cancelled" | undefined;
  /** Der Termin im Based-Kalender, den die App dazu angelegt hat. */
  eventId?: string | undefined;
}

/**
 * Abbestellen: `request` – der Based-Server bittet die Liste mit einem Aufruf (RFC 8058); `email` – er schickt vom Konto
 * eine Mail an die Liste; `web` – nur über eine Seite der Liste, die der Mensch selbst öffnet.
 */
export interface MailUnsubscribe {
  how: "request" | "email" | "web";
  /** Wohin die Bitte geht: Name des Servers oder Adresse. */
  to: string;
  /** Nur bei `web`. */
  url?: string | undefined;
  /** Schon abbestellt (ms). */
  at?: number | undefined;
}

/**
 * `later`: zur Zeit wieder oben im Posteingang; `no-reply`: nur, wenn bis dahin niemand geantwortet hat; `follow-up`:
 * Based schlägt von selbst vor, bei einer gesendeten Frage ohne Antwort nachzufassen.
 */
export type MailReminderKind = "later" | "no-reply" | "follow-up";
export interface MailReminder {
  kind: MailReminderKind;
  /** Wann (ms). */
  at: number;
  /** Die Zeit ist da: die Unterhaltung steht oben im Posteingang. */
  due: boolean;
}

/** Was für einen Absender gilt, in allen Konten. */
export interface MailSender {
  address: string;
  name?: string | undefined;
  /** Eigene Ansicht „VIP“, Benachrichtigung auch bei „VIP only“. */
  vip: boolean;
  /** Neue Mail geht gleich in den Spam-Ordner. */
  blocked: boolean;
  /** Bilder aus dem Netz immer laden. */
  images: boolean;
}
export type MailSenderPatch = { name?: string | undefined; vip?: boolean | undefined; blocked?: boolean | undefined; images?: boolean | undefined };

/** Was mit neuer Mail im Posteingang geschieht, die zu einer gespeicherten Suche passt. */
export interface MailSavedAction {
  /** Rolle („archive“, „trash“ …) oder IMAP-Pfad (dann mit `accountId`); ohne bleibt sie im Posteingang. */
  to?: string | undefined;
  read?: boolean | undefined;
  flag?: boolean | undefined;
}
/** Gespeicherte Suche: steht als eigene Ansicht in der Leiste (`folder: "saved:<id>"`) und räumt auf Wunsch neue Mail weg. */
export interface MailSavedSearch {
  id: string;
  name: string;
  /** Suchzeile wie in der App (`from:bank -newsletter`). */
  q: string;
  /** Nur in diesem Konto; ohne in allen. */
  accountId?: string | undefined;
  apply?: MailSavedAction | undefined;
  /** Ungelesene Unterhaltungen darin, höchstens 99. */
  unread?: number | undefined;
}
export type MailSavedInput = Omit<MailSavedSearch, "id" | "unread"> & { id?: string | undefined };
export const savedView = (id: string): string => `saved:${id}`;
/** Kennung der gespeicherten Suche hinter einer Ansicht, sonst nichts. */
export const savedIDOf = (view: string): string | undefined => /^saved:([\w-]{1,64})$/.exec(view)?.[1];

export interface MailThreadSummary {
  id: string;
  accountId: string;
  subject: string;
  /** Absender der Nachrichten, ältester zuerst, ohne Doppelte. */
  participants: MailAddress[];
  /**
   * Empfänger (An und Cc) der neuesten Nachricht, ohne Doppelte. Für „Sent“ und „Drafts“, wo der Absender immer man
   * selbst ist. Ältere Server nennen das Feld nicht.
   */
  recipients?: MailAddress[] | undefined;
  /** Aus der neuesten Nachricht. */
  snippet: string;
  date: number;
  count: number;
  unread: boolean;
  flagged: boolean;
  /** Farbe der neuesten Flagge; fehlt ohne Flagge und bei älteren Servern. */
  flagColor?: MailFlagColor | undefined;
  hasAttachments: boolean;
  /** Nachrichten der Unterhaltung im abgefragten Ordner, älteste zuerst. Leer, wenn nur eine Erinnerung sie dort zeigt. */
  messageIds: string[];
  /** Nur in gespeicherten Suchen, die über alle Ordner gehen: Rolle oder Pfad des Ordners, aus dem `messageIds` stammen. */
  origin?: string | undefined;
  /** „Remind me“: wartet noch oder ist fällig. */
  reminder?: MailReminder | undefined;
  /** Platz in der Liste, wenn er vom Datum abweicht (fällige Erinnerung; ms). Zum Weiterblättern statt `date` nehmen. */
  sortAt?: number | undefined;
  /** Keine Benachrichtigungen für diese Unterhaltung. */
  muted?: boolean | undefined;
  /** Ein Absender ist VIP. */
  vip?: boolean | undefined;
}

export interface MailThread extends MailThreadSummary { messages: MailMessage[] }

export interface MailThreadQuery {
  /** Ohne: alle Konten. */
  accountId?: string | undefined;
  /** Rolle, IMAP-Pfad (dann mit `accountId`), „reminders“ (woran Based noch erinnert), „vip“ (Posteingang, nur VIP) oder „saved:<id>“. Standard „inbox“. */
  folder?: string | undefined;
  /** Suche in Absender, Betreff und Text. */
  q?: string | undefined;
  unread?: boolean | undefined;
  flagged?: boolean | undefined;
  /** Nur Unterhaltungen, deren neueste Nachricht älter ist (ms) – zum Weiterblättern. */
  before?: number | undefined;
  /** Bei gleichem Datum folgen IDs in aufsteigender Reihenfolge. */
  beforeId?: string | undefined;
  /** 1…100, Standard 50. */
  limit?: number | undefined;
}

/** Wie eine Liste geholt wird; ältere Server übergehen `atOnce` und warten wie immer. */
export interface MailListOptions {
  /** Bei einer Suche nicht auf den Mailserver warten: was schon da ist, kommt sofort, `searching` sagt, dass mehr kommen kann. */
  atOnce?: boolean | undefined;
  /** Niemand braucht die Antwort mehr: die Suche hört auf. */
  signal?: AbortSignal | undefined;
}

export const MAIL_FILE_BYTES = 15 << 20;
export const MAIL_FILE_COUNT = 20;

/** Always inline bytes supplied by the user. The server never opens an arbitrary path or URL. */
export type OutgoingAttachment = { filename: string; contentType: string; base64: string };

export interface MailSendInput {
  attachments?: readonly OutgoingAttachment[] | undefined;
  accountId: string;
  /** Andere eigene Adresse als die des Kontos (Alias, eigene Domain); nur mit `MailAccount.sendAs`. Ob sie erlaubt ist, entscheidet der Anbieter. */
  from?: MailAddress | undefined;
  to: MailAddress[];
  cc?: MailAddress[] | undefined;
  bcc?: MailAddress[] | undefined;
  subject: string;
  text: string;
  /**
   * Die ganze Nachricht noch einmal als HTML (mit Signatur und Zitat). Der Server bereinigt es und schickt dann
   * multipart/alternative (Text und HTML); ohne dieses Feld geht reiner Text hinaus. Wer sendet, baut beide Fassungen
   * (`withSignature`) – der Server hängt selbst keine Signatur an.
   */
  html?: string | undefined;
  /** Antwort auf diese Nachricht (Kennung): der Server setzt In-Reply-To und References und markiert sie als beantwortet. */
  replyTo?: string | undefined;
}

/** Das Ereignis für Routinen und Agenten. Nie für Mails vom ersten Abgleich, nie für selbst gesendete. */
export interface MailReceivedEvent {
  type: "mail.received";
  accountId: string;
  /** Adresse des Kontos. */
  account: string;
  messageId: string;
  threadId: string;
  folder: string;
  from: MailAddress;
  to: string[];
  subject: string;
  snippet: string;
  receivedAt: number;
  unread: boolean;
  hasAttachments: boolean;
  /** Der Absender ist VIP bzw. die Unterhaltung ist stumm – für die Benachrichtigung. */
  vip?: boolean | undefined;
  muted?: boolean | undefined;
}
export type MailEvent = MailReceivedEvent;

/** Eine Erinnerung ist fällig (für die Benachrichtigung in der App; Routinen hören darauf nicht). */
export interface MailReminderEvent { type: "mail.reminder"; accountId: string; threadId: string; kind: MailReminderKind; subject: string; from: MailAddress; at: number }

/** Antwort des Long-Polls: `seq` steigt bei jeder Änderung (Konten, Ordner, Nachrichten); `events` seit `after`. */
export interface MailChanges { seq: number; events: MailEvent[]; reminders?: MailReminderEvent[] | undefined }

/**
 * Antwort auf ein Verschieben: verlangte Kennung → neue Kennung. Nur, was der Mailserver selbst genannt hat (COPYUID);
 * was hier fehlt, ist trotzdem verschoben. Ältere Server nennen nichts.
 */
export interface MailMoved { moved?: Readonly<Record<string, string>> | undefined }

/** Fehler der Schnittstelle mit einer Meldung, die man dem Menschen zeigen kann. */
export class MailError extends Error {
  constructor(message: string, readonly status = 500, readonly field?: "email" | "user" | "password" | "imap" | "smtp" | undefined) {
    super(message);
    this.name = "MailError";
  }
}

/** Was jemand prüfen soll, bevor er es noch einmal versucht, wenn offen ist, ob es geschah. App und Server sagen dasselbe. */
export const MAIL_UNSURE = {
  send: "It may already have been sent. Check Sent before you send it again.",
  draft: "The draft may already be saved. Check Drafts before you save it again.",
  redirect: "It may already have been redirected. Ask the recipient before you try again.",
  invite: "Your answer may already have been sent. Check Sent before you answer again.",
} as const;

export interface MailMarkChange { remind?: { at: number; kind: MailReminderKind } | null | undefined; muted?: boolean | undefined }

/**
 * Eine Schnittstelle für alle: der Server erfüllt sie direkt (`MailService`), die App über HTTP (`httpMailApi`),
 * Tests mit einer Attrappe. Alle Fehler sind `MailError`.
 *
 * Routen (alle nur für den Besitzer, JSON; Fehler `{error, field?}`):
 *   GET    /mail/v1/accounts                         → {accounts}
 *   POST   /mail/v1/accounts            MailAccountInput → 201 {account}   (prüft IMAP- und SMTP-Anmeldung; 422 bei Ablehnung;
 *                                                                           `signature` wird bereinigt, über 200 KB → 413)
 *   POST   /mail/v1/accounts/test       MailAccountInput → {ok: true}       (nur prüfen, nichts speichern)
 *   PATCH  /mail/v1/accounts/:id        MailAccountPatch → {account}        (`signature: null` entfernt die Signatur)
 *   DELETE /mail/v1/accounts/:id                     → {ok: true}           (Konto und alle zwischengespeicherten Mails)
 *   POST   /mail/v1/accounts/:id/sync                → {ok: true}
 *   GET    /mail/v1/folders?account=                 → {folders}
 *   GET    /mail/v1/correspondents?q=&limit=          → {people: MailAddress[]} (Adressvorschläge)
 *   GET    /mail/v1/threads?account=&folder=&q=&unread=1&flagged=1&before=&beforeId=&limit= → {threads, more, searching?}
 *                                                    (`atOnce=1`: bei einer Suche nicht auf den Mailserver warten;
 *                                                     mit `q` sucht auch der Mailserver im ganzen Ordner; am Ende des
 *                                                     Zwischenspeichers werden ältere Köpfe nachgeladen)
 *   GET    /mail/v1/threads/:id                      → {thread, texts}      (mit Nachrichten und Inhalt; `?have=<texts>`: ohne `text`/`html`, `same: true`; `?drafts=1`: mit gesicherten Entwürfen; `?folder=junk`: auch, was in diesem Ordner liegt)
 *   GET    /mail/v1/messages/:id                     → {message}
 *   GET    /mail/v1/messages/:id/source               → original .eml bytes
 *   GET    /mail/v1/messages/:id/attachments/:att    → Bytes (Content-Disposition: attachment)
 *   POST   /mail/v1/messages/flags      {ids, unread?, flagged?, flagColor?} → {ok: true}  (`flagColor` setzt die Flagge mit)
 *   POST   /mail/v1/messages/:id/invite {answer?, eventId?} → {invite}  (`eventId: null` löst den Termin)
 *   POST   /mail/v1/messages/:id/redirect {to} → {ok: true}  (die Mail unverändert weiterreichen)
 *   POST   /mail/v1/messages/move       {ids, to}    → {ok: true, moved?}   (`to`: Rolle oder IMAP-Pfad; `moved`: alte → neue Kennung, soweit bekannt)
 *   POST   /mail/v1/images                {urls}       → {images}             (Bilder einer Mail über den Server; ohne `data` = nicht geladen)
 *   POST   /mail/v1/messages/:id/unsubscribe          → {unsubscribe}        (bittet die Liste; 409, wenn es nur eine Seite gibt)
 *   POST   /mail/v1/threads/marks       {ids, remind?, muted?} → {ok: true}  (`remind`: {at, kind} oder null)
 *   POST   /mail/v1/threads/messages    {ids} → {ids, threads}  (Unterhaltungen in Nachrichten auflösen, ohne Inhalte)
 *   GET    /mail/v1/senders                          → {senders}            (VIP, blockiert, Bilder erlaubt)
 *   POST   /mail/v1/senders             {address, name?, vip?, blocked?, images?} → {sender}
 *   GET    /mail/v1/searches                         → {searches}           (gespeicherte Suchen)
 *   POST   /mail/v1/searches            {id?, name, q, accountId?, apply?} → {search}
 *   POST   /mail/v1/searches/delete     {id} → {ok: true}
 *   POST   /mail/v1/outbox/send or /outbox/drafts     → MailSendInput with explicitly attached files
 *   POST   /mail/v1/send                MailSendInput → {ok: true, rejected?: string[]} (mit `html`: multipart/alternative, HTML bereinigt)
 *   POST   /mail/v1/accounts/:id/share  {url, token} → {pending}            (Konto auf einen anderen Based-Server legen; das Passwort geht nur dorthin)
 *   POST   /mail/v1/drafts              MailSendInput → {ok: true}           (legt den Entwurf im Ordner Drafts ab)
 *   Was sendet oder etwas anlegt, nimmt `?op=<Kennung>` (operation.ts): dieselbe Kennung bekommt das erste Ergebnis. Bleibt
 *   offen, ob es geschah, hat der Fehler `uncertain: true`.
 *   GET    /mail/v1/wait?after=&timeout= → MailChanges                       (Long-Poll, 1…55 s, Standard 25)
 */
/** Ein über den Server geholtes Bild (`MailApi.images`). */
export interface MailImage { url: string; type?: string | undefined; data?: string | undefined }

export interface MailThreadOptions { drafts?: boolean | undefined; folder?: string | undefined }

export interface MailApi extends Partial<import("./review.js").ReplyReviewApi> {
  /** Only the owner UI calls these endpoints. No delivery queue agent tools. */
  delivery?: import("./delivery.js").MailDeliveryApi;
  accounts(): Promise<MailAccount[]>;
  addAccount(input: MailAccountInput): Promise<MailAccount>;
  testAccount(input: MailAccountInput): Promise<void>;
  updateAccount(id: string, patch: MailAccountPatch): Promise<MailAccount>;
  removeAccount(id: string): Promise<void>;
  syncAccount(id: string): Promise<void>;
  folders(accountId?: string): Promise<MailFolder[]>;
  /** Eigene Ordner des Kontos verwalten. Fehlt bei älteren Servern. `deleteFolder` löscht auch den Inhalt auf dem Mailserver. */
  createFolder?(accountId: string, name: string): Promise<MailFolder>;
  renameFolder?(accountId: string, path: string, name: string): Promise<MailFolder>;
  deleteFolder?(accountId: string, path: string): Promise<void>;
  /** Adressvorschläge beim Schreiben: frühere Empfänger zuerst, dann Absender. Fehlt bei älteren Servern. */
  correspondents?(q: string, limit?: number): Promise<MailAddress[]>;
  /** `searching`: der Mailserver sucht noch in älteren Mails; die Liste ändert sich über `wait`, sobald er fertig ist. */
  threads(query?: MailThreadQuery, opts?: MailListOptions): Promise<{ threads: MailThreadSummary[]; more: boolean; searching?: boolean | undefined }>;
  /**
   * `drafts`: gesicherte Entwürfe der Unterhaltung mitgeben (beim Öffnen aus dem Ordner Drafts); ältere Server lassen sie weg.
   * `folder`: aus diesem Ordner geöffnet (Rolle oder Pfad); seine Nachrichten sind dabei, auch aus Spam und Papierkorb.
   */
  thread(id: string, opts?: MailThreadOptions): Promise<MailThread>;
  /** Kennungen von Unterhaltungen in die ihrer Nachrichten auflösen, ohne Inhalte; andere bleiben stehen. Fehlt bei älteren Servern (404). */
  messageIds?(ids: readonly string[]): Promise<{ ids: string[]; threads: number }>;
  message(id: string): Promise<MailMessage>;
  /** Bytes eines Anhangs, für `mail_read` mit `attachment`. */
  attachment?(messageId: string, attachmentId: string): Promise<{ filename: string; contentType: string; bytes: Uint8Array }>;
  setFlags(ids: readonly string[], flags: { unread?: boolean | undefined; flagged?: boolean | undefined; flagColor?: MailFlagColor | undefined }): Promise<void>;
  /** `to`: Rolle („archive“, „trash“, „inbox“ …) oder IMAP-Pfad. */
  move(ids: readonly string[], to: string): Promise<MailMoved | void>;
  /** Erinnern (`remind: null` hebt auf) und stumm schalten. Kennungen von Unterhaltungen. Fehlt bei älteren Servern, wie die drei darunter. */
  mark?(threadIds: readonly string[], change: MailMarkChange): Promise<void>;
  senders?(): Promise<MailSender[]>;
  setSender?(address: string, patch: MailSenderPatch): Promise<MailSender>;
  /** Gespeicherte Suchen; `saveSearch` legt an oder ersetzt (`id`). Kein Werkzeug für Agenten. Fehlt bei älteren Servern. */
  searches?(): Promise<MailSavedSearch[]>;
  saveSearch?(input: MailSavedInput): Promise<MailSavedSearch>;
  deleteSearch?(id: string): Promise<void>;
  /**
   * Bilder einer Mail über den Based-Server holen: das Gerät fragt nie selbst beim Absender an. Jede Adresse steht in
   * der Antwort, ohne `data` (Base64), wenn sie nicht geladen werden konnte. Kein Werkzeug für Agenten. Fehlt bei älteren Servern.
   */
  images?(urls: readonly string[]): Promise<MailImage[]>;
  /** Die Liste einer Nachricht abbestellen – nur auf Knopfdruck des Menschen, kein Werkzeug für Agenten. */
  unsubscribe?(messageId: string): Promise<MailUnsubscribe>;
  /** Auf eine Termineinladung antworten: eine Mail an den Einladenden. */
  answerInvite?(messageId: string, answer: MailInviteAnswer, op?: string): Promise<MailInvite>;
  /** Merken, welcher Termin im Based-Kalender zu dieser Einladung gehört; `null` vergisst ihn. */
  linkInvite?(messageId: string, eventId: string | null): Promise<MailInvite>;
  /** Eine Mail unverändert an andere weiterreichen („Redirect“): Absender und Inhalt bleiben, Antworten gehen an den Absender. */
  redirect?(messageId: string, to: readonly MailAddress[], op?: string): Promise<void>;
  /** `op`: Kennung der Handlung (operation.ts); ein zweiter Aufruf mit derselben sendet nicht noch einmal. */
  /** Teilerfolg ist ein abgeschlossener Versand. Nur abgewiesene Adressen erneut anschreiben. */
  send(input: MailSendInput, op?: string): Promise<{ rejected: string[] } | void>;
  saveDraft(input: MailSendInput, op?: string): Promise<void>;
  wait(after: number, opts?: { timeoutSeconds?: number | undefined; signal?: AbortSignal | undefined }): Promise<MailChanges>;
}
