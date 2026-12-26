// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: die schmale Schnittstelle zwischen dem Dienst (Abgleich, Zwischenspeicher, Ereignisse) und dem Netz. Die
// echte Umsetzung spricht IMAP und SMTP (`imap-transport.ts`: imapflow, nodemailer); Tests nehmen eine Attrappe.
// Nichts hier kennt SQLite oder HTTP.
import type { MailServerSettings } from "@based/brain/mail";

/** Zugangsdaten eines Kontos im Klartext – nur im Speicher, nie im Protokoll. */
export interface MailCredentials {
  user: string;
  password: string;
  /** Liefert für jede neue IMAP-, IDLE- oder SMTP-Verbindung ein gültiges XOAUTH2-Token. */
  accessToken?: (fresh?: boolean) => Promise<string>;
  imap: MailServerSettings;
  smtp: MailServerSettings;
}

/** Warum eine Verbindung scheiterte; der Dienst macht daraus eine Meldung für den Menschen. */
export type MailFailure = "auth" | "host" | "refused" | "tls" | "timeout" | "network" | "rejected" | "oversize" | "other";

/**
 * Was der Server ausdrücklich abgelehnt hat (Abnahme D1/D2: „Postfach voll“ muss dastehen, nicht „Check the recipients“):
 * `temporary` – gerade nicht (4xx), `mailbox-full` – Postfach des Empfängers voll, `unknown-recipient` – Adresse gibt es
 * nicht, `too-large` – Nachricht zu groß, `own-quota` – das eigene Postfach ist voll (IMAP).
 */
export type MailRejection = "temporary" | "mailbox-full" | "unknown-recipient" | "too-large" | "own-quota";

export class MailTransportError extends Error {
  /** Genauerer Grund einer Ablehnung, wenn der Server ihn nennt. */
  reason?: MailRejection;
  /** Abgelehnte Empfänger (nur Adressen, höchstens drei), für die Meldung. */
  recipients?: string[];
  constructor(readonly kind: MailFailure, readonly side: "imap" | "smtp", message = `${side} ${kind}`) {
    super(message);
    this.name = "MailTransportError";
  }
}

/** Vor dem Übertragen gescheitert oder vom Server ausdrücklich abgelehnt: sicher nicht gesendet. */
export const definitelyNotSent = (e: unknown): boolean =>
  e instanceof MailTransportError && e.side === "smtp" && ["auth", "host", "refused", "tls", "rejected"].includes(e.kind);

export interface RemoteFolder {
  /** IMAP-Pfad. */
  path: string;
  /** Letzter Abschnitt des Pfads. */
  name: string;
  /** Special-Use des Servers (`\Sent`, `\Trash`, `\All` …), wenn er eines nennt. */
  specialUse?: string | undefined;
  /** LIST-Flags (`\Noselect` …). */
  flags: string[];
}

export interface RemoteFolderStatus {
  /** Ändert sie sich, gelten alle bekannten UIDs des Ordners nicht mehr. */
  uidValidity: string;
  uidNext: number;
  total: number;
  unread: number;
  /** Höchste Änderungsnummer des Ordners (CONDSTORE); fehlt, wenn der Server keine führt. Gleich heißt: keine Flags geändert. */
  modseq?: string | undefined;
}

export interface RemoteAddress { name?: string | undefined; address: string }

/** Kopf einer Nachricht, wie der Abgleich ihn braucht (ohne Inhalt). */
export interface RemoteEnvelope {
  uid: number;
  flags: string[];
  /** Datum der Mail (ms); fehlt es, das Eingangsdatum des Servers. */
  date: number;
  receivedAt?: number | undefined;
  subject: string;
  from?: RemoteAddress | undefined;
  to: RemoteAddress[];
  cc: RemoteAddress[];
  /** Message-ID mit spitzen Klammern. */
  messageId?: string | undefined;
  inReplyTo?: string | undefined;
  /** References, ältester zuerst. */
  references: string[];
  /** Unterhaltung laut Server (Gmail `X-GM-THRID`). */
  serverThreadId?: string | undefined;
  hasAttachments: boolean;
  /** Anfang des Texts für die Vorschauzeile (roh; `html`: muss erst zu Text werden). */
  preview?: { text: string; html: boolean } | undefined;
}

/**
 * Eine Bedingung der Suche auf dem Mailserver (IMAP SEARCH). Felder einer Bedingung und alle Bedingungen einer Suche
 * gelten zusammen (UND). `text`: Kopfzeilen und Inhalt.
 */
export interface RemoteSearch {
  text?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  subject?: string | undefined;
  /** Eingang vor / ab diesem Tag (ms). */
  before?: number | undefined;
  since?: number | undefined;
  unread?: boolean | undefined;
  flagged?: boolean | undefined;
  answered?: boolean | undefined;
}

/**
 * Welche Köpfe: `newest` – die neuesten n; `fromUid` – alle ab dieser UID (einschließlich); `uids` – genau diese
 * (Treffer einer Suche); `beforeUid` – die `count` höchsten UIDs unter dieser (älteres Nachladen).
 */
export type EnvelopeRange = { newest: number } | { fromUid: number } | { uids: readonly number[] } | { beforeUid: number; count: number };

/** Eine angemeldete IMAP-Sitzung. Aufrufe laufen nacheinander (der Dienst reiht sie ein). */
export interface MailSession {
  listFolders(): Promise<RemoteFolder[]>;
  gmailLabels?(path: string, uids: readonly number[], validity: string, change?: { label: string; add: boolean }): Promise<string[][]>;
  status(path: string): Promise<RemoteFolderStatus>;
  /** Aufsteigend nach UID. */
  fetchEnvelopes(path: string, range: EnvelopeRange): Promise<RemoteEnvelope[]>;
  /** UIDs der Nachrichten im Ordner, auf die alle Bedingungen passen, aufsteigend. Fehlt die Methode, gibt es nur die Suche im Zwischenspeicher. */
  search?(path: string, criteria: readonly RemoteSearch[]): Promise<number[]>;
  /** UIDs und Flags ab `fromUid` – zum Abgleich von Gelesen/Markiert und Gelöschtem. */
  fetchFlags(path: string, fromUid: number): Promise<{ uid: number; flags: string[] }[]>;
  /** Ganze Nachricht (RFC 822); `undefined`, wenn es sie nicht mehr gibt. */
  fetchSource(path: string, uid: number, validity?: string): Promise<Buffer | undefined>;
  /**
   * Mehrere ganze Nachrichten in einem Abruf, eine nach der anderen an `each` (die nächste erst, wenn `each` fertig ist).
   * Zu große kommen als Fehler, fehlende gar nicht. `skipAbove`: größere (Bytes) gar nicht erst holen und nicht melden.
   */
  fetchSources?(path: string, uids: readonly number[], validity: string | undefined, each: (uid: number, source: Buffer | MailTransportError) => Promise<void>, skipAbove?: number): Promise<void>;
  /** `validity`: passt die UIDVALIDITY nicht mehr, scheitert der Befehl, statt fremde Nachrichten zu treffen. */
  setFlags(path: string, uids: readonly number[], change: { add?: readonly string[] | undefined; remove?: readonly string[] | undefined }, validity?: string): Promise<void>;
  /** Verschieben; gibt alte UID → neue UID zurück, wenn der Server sie nennt (UIDPLUS). `validity` wie bei `setFlags`. */
  move(path: string, uids: readonly number[], destination: string, validity?: string): Promise<Map<number, number> | undefined>;
  hasMessageId(path: string, id: string): Promise<boolean>;
  append(path: string, raw: Buffer, flags: readonly string[]): Promise<{ uid?: number | undefined }>;
  createFolder(path: string): Promise<void>;
  renameFolder(path: string, to: string): Promise<void>;
  /** Löscht den Ordner samt Inhalt auf dem Mailserver. */
  deleteFolder(path: string): Promise<void>;
  /**
   * Auf Änderungen im Ordner warten (IDLE). `onChange` heißt nur „schau nach“. Gibt eine Funktion zum Beenden zurück.
   * Kann der Server kein IDLE, tut das hier nichts – der Dienst fragt ohnehin regelmäßig nach.
   */
  watch(path: string, onChange: () => void): Promise<() => void>;
  /** Die Verbindung ist weg (nicht von uns geschlossen). */
  onClose(listener: () => void): void;
  close(): Promise<void>;
}

export interface OutgoingMail {
  /** Absender für den Umschlag (nur die Adresse). */
  from: string;
  /** Alle Empfänger (To, Cc, Bcc) für den Umschlag. */
  to: string[];
  /** Fertige Nachricht (RFC 822) ohne Bcc-Zeile. */
  raw: Buffer;
}

export interface MailTransport {
  /** IMAP anmelden. Wirft `MailTransportError`. */
  connect(creds: MailCredentials): Promise<MailSession>;
  /** SMTP-Anmeldung prüfen, nichts senden. */
  verifySmtp(creds: MailCredentials): Promise<void>;
  /** Wirft, wenn niemand sie bekommt. `rejected`: diese Empfänger hat der Server abgelehnt, die anderen bekommen die Mail. */
  sendMail(creds: MailCredentials, mail: OutgoingMail): Promise<{ rejected: string[] } | void>;
}
