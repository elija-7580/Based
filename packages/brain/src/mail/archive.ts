// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MailError, type MailFolder } from "./types.js";

export const MAIL_ARCHIVE_BYTES = 20 << 20;
export const MAIL_ARCHIVE_COUNT = 200;
export const MAIL_IMPORT_FOLDER = "Based imports";
export const MAIL_ARCHIVE_LIMIT = "Choose up to 200 messages totalling 20 MiB or less.";

/** A byte string, never decoded as UTF-8 for storage. Only header text enters the local preview. */
export interface ArchivedMail {
  raw: string;
  subject: string;
  from: string;
  messageId: string;
}

export interface MailImportTarget {
  accountId: string;
  email: string;
  path: string;
  create: boolean;
}

export interface MailImportResult {
  imported: number;
  duplicates: number;
  remaining: number;
  warning?: string;
}

/** Don't inject historical mail into inbox automations, special folders or delivery queues. */
export function mailImportDestination(folder: Pick<MailFolder, "role" | "path" | "name">): boolean {
  return (folder.role === "archive" || folder.role === "other") &&
    !/^(?:outbox|scheduled|postausgang|geplant|unsent messages|queue)$/i.test(folder.name.trim());
}

function displayHeader(bytes: string): string {
  const decode = (raw: string, charset = "utf-8") => new TextDecoder(charset).decode(Uint8Array.from(raw, c => c.charCodeAt(0)));
  return decode(bytes.slice(0, 1024)).replace(/\?=[ \t]+(?==\?)/g, "?=")
    .replace(/=\?([^?\s]+)\?([bq])\?([^?]+)\?=/gi, (word, charset: string, encoding: string, value: string) => {
      try {
        const raw = encoding.toLowerCase() === "b" ? atob(value)
          : value.replace(/_/g, " ").replace(/=([a-f0-9]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
        return decode(raw, charset);
      } catch { return word; }
    }).replace(/[\p{Cc}\p{Cf}]/gu, " ").trim();
}

export function archiveMessage(raw: string): ArchivedMail {
  const invalid = () => new MailError("Invalid email. Choose an original EML file or an MBOX archive.", 400);
  if (raw.length > MAIL_ARCHIVE_BYTES) throw new MailError(MAIL_ARCHIVE_LIMIT, 413);
  const end = raw.slice(0, 128 << 10).search(/\r?\n\r?\n/);
  if (end < 1 || raw.includes("\0")) throw invalid();
  const headers = new Map<string, string>();
  for (const line of raw.slice(0, end).replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon < 1 || !/^[!-9;-~]+$/.test(line.slice(0, colon)) || line.includes("\r")) throw invalid();
    const name = line.slice(0, colon).toLowerCase();
    if (name === "message-id" && headers.has(name)) throw invalid();
    if (!headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
  }
  if (!["from", "subject", "date", "to", "message-id"].some(key => headers.get(key))) throw invalid();
  const messageId = headers.get("message-id") ?? "";
  if (headers.has("message-id") && (!/^<[!-~]{1,990}>$/.test(messageId) || /[<>]/.test(messageId.slice(1, -1)))) throw invalid();
  return { raw, messageId, subject: displayHeader(headers.get("subject") ?? ""), from: displayHeader(headers.get("from") ?? "") };
}

/** Read common Unix/Apple/Takeout mboxrd. Only an envelope line followed by headers begins a message. */
export function splitMailArchive(bytes: string): ArchivedMail[] {
  if (bytes.length > MAIL_ARCHIVE_BYTES) throw new MailError(MAIL_ARCHIVE_LIMIT, 413);
  if (!bytes.startsWith("From ")) return [archiveMessage(bytes)];
  const envelope = /^From (?=[^\r\n]{1,998}\r?\n)[^\r\n]*\d{1,2}:\d{2}[^\r\n]*\r?\n(?=[!-9;-~]+:)/gm;
  let match = envelope.exec(bytes);
  if (match?.index !== 0) throw new MailError("The MBOX envelope is missing or invalid.", 400);
  const result: ArchivedMail[] = [];
  while (match) {
    if (result.length >= MAIL_ARCHIVE_COUNT) throw new MailError(MAIL_ARCHIVE_LIMIT, 413);
    const start = envelope.lastIndex;
    match = envelope.exec(bytes);
    const part = bytes.slice(start, match?.index ?? bytes.length);
    const message = archiveMessage(part);
    const delimiter = /\r?\n\r?\n/.exec(part)!;
    const boundary = delimiter.index + delimiter[0].length;
    const body = part.slice(boundary).replace(/^>(?=>*From )/gm, "");
    // mboxrd separates messages with an extra blank line. Retain a valid empty-body delimiter.
    message.raw = part.slice(0, boundary) + (/(?:^|\n)\r?\n$/.test(body) ? body.replace(/\r?\n$/, "") : body);
    result.push(message);
  }
  return result;
}

/** Quote even already-quoted From lines so repeated export/import is reversible. */
export function mboxRecord(raw: string, date: Date): string {
  const stamp = date.toUTCString();
  const envelope = stamp.slice(0, 3) + " " + stamp.slice(8, 11) + " " + stamp.slice(5, 7) + " " + stamp.slice(17, 25) + " " + stamp.slice(12, 16);
  const escaped = raw.replace(/^>*From /gm, ">$&");
  return "From MAILER-DAEMON " + envelope + "\n" + escaped + (escaped.endsWith("\n") ? "" : "\r\n") + "\n";
}
