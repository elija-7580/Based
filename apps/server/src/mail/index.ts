// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail im Based-Server: Dienst (`MailService`, erfüllt `MailApi`), Routen /mail/v1, Transport (IMAP/SMTP oder
// Attrappe). Übersicht in docs/mail.md.
import type { SqlDatabase } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import type { Logger } from "../log.js";
import { createImapSmtpTransport } from "./imap-transport.js";
import { MailService, type MailServiceOptions } from "./service.js";
import type { MailTransport } from "./transport.js";

export { MailService, describeFailure, MAIL_EVENT_BUFFER, MAIL_EVENTS_PER_SYNC, type MailServiceOptions, type MailAttachmentContent } from "./service.js";
export { registerMailRoutes, contentDisposition, MAIL_SEND_BODY_LIMIT } from "./routes.js";
export { MailTransportError, type MailTransport, type MailSession, type MailCredentials, type MailFailure, type OutgoingMail, type RemoteEnvelope, type RemoteFolder, type RemoteFolderStatus, type RemoteAddress } from "./transport.js";
export { createImapSmtpTransport, classifyError, type ImapSmtpOptions } from "./imap-transport.js";
export { FakeMailTransport, FakeMailbox, type FakeMailInput, type FakeFailure } from "./fake-transport.js";
export { MailStore, MailVault, messageIdFor } from "./store.js";
export { assignRoles, folderRole, providerStoresSent } from "./roles.js";
import { mailImageLoader } from "./images.js";
export { mailImageLoader, MAIL_IMAGE_COUNT, MAIL_IMAGE_BYTES, type LoadedMailImage } from "./images.js";
export { sanitizeMailHtml, scrubCss, type SanitizedHtml, type InlineImage } from "./sanitize.js";
export { parseMail, composeMail, threadKey, threadIdFor, safeFilename } from "./message.js";

/** `AppOptions.mail`: Einstellungen für Tests und besondere Aufstellungen; im Betrieb bleibt alles beim Standard. */
export interface MailAppOptions extends Pick<MailServiceOptions, "googleFetch" | "pollMs" | "resyncMs" | "retryMs" | "inboxLimit" | "folderLimit" | "bodyCache" | "now"> {
  /** Statt IMAP/SMTP (Tests: eine Attrappe). */
  transport?: MailTransport | undefined;
  /** Zwischenspeicher: Datei oder offene Datenbank (Standard `<db>.mail.sqlite`, bei einer Datenbank im Speicher ebenfalls im Speicher). */
  file?: string | SqlDatabase | undefined;
  /** Schlüsseldatei für die Passwörter (Standard `<db>.mail.key`; ohne Datei gilt der Schlüssel nur für diesen Prozess). */
  keyFile?: string | undefined;
  /** Wann nach einer eigenen Mail an den Hauptagenten in „Sent“ nachgesehen wird (Tests: sofort). */
  sentChecksMs?: readonly number[] | undefined;
  /** Holt die Bilder einer Mail (Tests: ohne Netz). Standard: geschützt über `guardedGet`. */
  imageGet?: Parameters<typeof mailImageLoader>[0] | undefined;
}

/** Wo Zwischenspeicher und Schlüssel neben der Hauptdatenbank liegen (`undefined` = im Speicher). */
export function mailFiles(db: string | undefined): { file: string | undefined; keyFile: string | undefined } {
  if (db === undefined || db === ":memory:") return { file: undefined, keyFile: undefined };
  return { file: db.replace(/(\.sqlite)?$/, ".mail.sqlite"), keyFile: db.replace(/(\.sqlite)?$/, ".mail.key") };
}

/**
 * Den Dienst für eine App bauen (noch nicht gestartet). Lässt sich der Zwischenspeicher nicht öffnen (kaputte Datei,
 * keine Schreibrechte), läuft Mail für diesen Start nur im Arbeitsspeicher – der Server mit den Notizen startet trotzdem.
 */
export function createMailService(opts: { db: string | undefined; log: Logger; mail?: MailAppOptions | undefined }): MailService {
  const { transport, file, keyFile, ...rest } = opts.mail ?? {};
  const files = mailFiles(opts.db);
  const target = file ?? files.file ?? ":memory:";
  const common = { ...rest, transport: transport ?? createImapSmtpTransport(), log: opts.log };
  let db: SqlDatabase | undefined;
  try {
    db = typeof target === "string" ? openNodeDatabase(target) : target;
    return new MailService({
      ...common,
      db,
      // Eine eigene Datei bekommt ihren eigenen Schlüssel daneben; im Speicher braucht es keinen auf der Platte.
      keyFile: keyFile ?? (typeof file === "string" && file !== ":memory:" ? file.replace(/(\.sqlite)?$/, ".key") : file === undefined ? files.keyFile : undefined),
    });
  } catch (e) {
    if (typeof target !== "string" || target === ":memory:") throw e;
    opts.log.error("mail: the cache could not be opened, mail runs in memory for this start", { error: e instanceof Error ? e.name : "unknown" });
    try { db?.close(); } catch { /* war nicht offen */ }
    return new MailService({ ...common, db: openNodeDatabase(":memory:") });
  }
}
