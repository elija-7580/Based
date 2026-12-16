// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createHash } from "node:crypto";
import { archiveMessage, MAIL_ARCHIVE_BYTES, MAIL_ARCHIVE_COUNT, MAIL_ARCHIVE_LIMIT, MailError, mboxRecord } from "@based/brain/mail";

export interface ImportRecord { id: string; raw: Buffer }

/** Finish checking every message before the first IMAP mutation. No MIME rendering or SMTP. */
export function prepareImport(messages: string[]): ImportRecord[] {
  if (!messages.length || messages.length > MAIL_ARCHIVE_COUNT) throw new MailError(MAIL_ARCHIVE_LIMIT, 413);
  let size = 0;
  return messages.map(encoded => {
    const input = Buffer.from(encoded, "base64");
    if (input.toString("base64") !== encoded) throw new MailError("Invalid message encoding.", 400);
    if (input.length + size > MAIL_ARCHIVE_BYTES) throw new MailError(MAIL_ARCHIVE_LIMIT, 413);
    const { raw, messageId } = archiveMessage(input.toString("latin1"));
    // Never reserialize MIME. Normalize bare newlines for IMAP literal upload.
    const bytes = Buffer.from(raw.replace(/(?<!\r)\n/g, "\r\n"), "latin1");
    const id = messageId || "<" + createHash("sha256").update(bytes).digest("hex") + "@import.based.invalid>";
    const data = messageId ? bytes : Buffer.concat([Buffer.from("Message-ID: " + id + "\r\n"), bytes]);
    size += data.length;
    if (size > MAIL_ARCHIVE_BYTES) throw new MailError(MAIL_ARCHIVE_LIMIT, 413);
    return { id, raw: data };
  });
}

export async function exportMailbox(ids: string[], source: (id: string) => Promise<Buffer>): Promise<Buffer> {
  if (!ids.length || ids.length > MAIL_ARCHIVE_COUNT) throw new MailError(MAIL_ARCHIVE_LIMIT, 413);
  const records: Buffer[] = [];
  let size = 0;
  for (const id of new Set(ids)) {
    const raw = await source(id);
    if (raw.length + size > MAIL_ARCHIVE_BYTES) throw new MailError(MAIL_ARCHIVE_LIMIT, 413);
    const message = archiveMessage(raw.toString("latin1"));
    const date = Date.parse(/^Date:[ \t]*([^\r\n]+)$/im.exec(message.raw.slice(0, message.raw.search(/\r?\n\r?\n/)))?.[1] ?? "");
    const record = Buffer.from(mboxRecord(message.raw, Number.isFinite(date) ? new Date(date) : new Date()), "latin1");
    size += record.length;
    if (size > MAIL_ARCHIVE_BYTES) throw new MailError(MAIL_ARCHIVE_LIMIT, 413);
    records.push(record);
  }
  return Buffer.concat(records);
}
