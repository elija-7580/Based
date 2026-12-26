// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: eine Nachricht lesen (RFC 822 → Text, bereinigtes HTML, Anhänge; postal-mime, MIT-0), eine schreiben
// (MailComposer aus nodemailer, MIT-0) und Unterhaltungen bestimmen (References / In-Reply-To). Ohne Netz, ohne SQLite.
import { createHash, randomUUID } from "node:crypto";
import PostalMime from "postal-mime";
import { htmlToText, MAIL_FILE_BYTES, MAIL_FILE_COUNT, MailError, type OutgoingAttachment, type MailAddress, type MailAttachment } from "@based/brain/mail";
import { sanitizeMailHtml, type InlineImage } from "./sanitize.js";
import { readInvitation, type Invitation } from "@based/brain/calendar";
import { listInfo, type ListInfo } from "./unsubscribe.js";

/** HTML über dieser Größe zeigt Based nicht (nur den Text) – solche Mails sind fast immer kaputt oder bösartig. */
export const MAX_HTML_BYTES = 1 << 20;
/** Text über dieser Länge wird im Zwischenspeicher gekürzt. */
export const MAX_TEXT_CHARS = 400_000;

/** Größer ist keine Einladung, sondern ein ganzer Kalender; der bleibt ein Anhang. */
const MAX_INVITE_BYTES = 256 * 1024;

export interface ParsedAttachment extends MailAttachment { bytes: Uint8Array }

export interface ParsedMail {
  text: string;
  html?: string | undefined;
  remoteImages: boolean;
  bcc: MailAddress[];
  replyTo: MailAddress[];
  attachments: ParsedAttachment[];
  list?: ListInfo | undefined;
  invite?: Invitation | undefined;
}

type PostalAddress = { name?: string; address?: string | undefined; group?: { name: string; address: string }[] | undefined };

function addresses(list: readonly PostalAddress[] | undefined): MailAddress[] {
  const out: MailAddress[] = [];
  for (const a of list ?? []) {
    for (const one of a.group ?? [a]) {
      if (!one.address) continue;
      out.push(one.name ? { name: one.name, address: one.address } : { address: one.address });
    }
  }
  return out;
}

const toBytes = (content: ArrayBuffer | Uint8Array | string): Uint8Array =>
  typeof content === "string" ? Buffer.from(content, "utf8") : content instanceof Uint8Array ? content : new Uint8Array(content);

/** Dateiname ohne Pfad und Steuerzeichen; nie leer. */
export function safeFilename(name: string | null | undefined, fallback = "attachment"): string {
  // eslint-disable-next-line no-control-regex
  const base = (name ?? "").replace(/[\u0000-\u001f\u007f]/g, "").split(/[\\/]/).pop()!.trim().replace(/^\.+/, "");
  // An ganzen Zeichen kürzen: ein halbes Emoji am Ende lässt sich nicht als Adresse kodieren.
  return [...(base || fallback)].slice(0, 200).join("");
}

/** Ganze Nachricht lesen. Anhänge behalten ihre Bytes (für den Download), der Aufrufer speichert nur die Angaben. */
export async function parseMail(source: Uint8Array): Promise<ParsedMail> {
  const mail = await PostalMime.parse(source, { attachmentEncoding: "arraybuffer" });
  const all = mail.attachments.map((a, i) => ({ a, id: String(i + 1), bytes: toBytes(a.content), contentId: (a.contentId ?? "").replace(/^<|>$/g, "") }));
  const inline: InlineImage[] = all.filter((x) => x.contentId).map((x) => ({ contentId: x.contentId, contentType: x.a.mimeType, bytes: x.bytes }));
  let html: string | undefined, remoteImages = false, inlined = new Set<string>();
  if (mail.html && Buffer.byteLength(mail.html) <= MAX_HTML_BYTES) {
    const clean = sanitizeMailHtml(mail.html, { inline });
    if (clean.html.trim()) { html = clean.html; remoteImages = clean.remoteImages; inlined = new Set(clean.inlined); }
  }
  const text = ((mail.text ?? "").trim() ? mail.text! : mail.html ? htmlToText(mail.html.slice(0, MAX_HTML_BYTES)) : "").slice(0, MAX_TEXT_CHARS);
  const list = listInfo(mail.headers);
  const calendar = all.find((x) => /^(text\/calendar|application\/ics)$/i.test(x.a.mimeType) && x.bytes.byteLength <= MAX_INVITE_BYTES);
  // Ein kaputter Kalender-Anhang darf die Mail selbst nicht unlesbar machen.
  let invite: Invitation | undefined;
  try { invite = calendar && readInvitation(Buffer.from(calendar.bytes).toString("utf8")); } catch { /* bleibt ein Anhang */ }
  return {
    text,
    html,
    remoteImages,
    ...(list ? { list } : {}),
    ...(invite ? { invite } : {}),
    bcc: addresses(mail.bcc),
    replyTo: addresses(mail.replyTo),
    attachments: all.map(({ a, id, bytes, contentId }) => ({
      id,
      filename: safeFilename(a.filename, a.mimeType.startsWith("image/") ? "image" : a.mimeType === "message/rfc822" ? "message.eml" : "attachment"),
      contentType: a.mimeType || "application/octet-stream",
      size: bytes.byteLength,
      // Nur was wirklich im HTML steht, gilt als eingebettet – ein zu großes Bild bleibt ein Anhang zum Laden.
      inline: !!contentId && inlined.has(contentId.toLowerCase()),
      bytes,
    })),
  };
}

// MARK: Schreiben

export interface ComposeInput {
  attachments?: readonly OutgoingAttachment[] | undefined;
  from: MailAddress;
  to: readonly MailAddress[];
  cc?: readonly MailAddress[] | undefined;
  bcc?: readonly MailAddress[] | undefined;
  subject: string;
  text: string;
  /** Dieselbe Nachricht als HTML (schon bereinigt): dann multipart/alternative. */
  html?: string | undefined;
  messageId: string;
  date: Date;
  inReplyTo?: string | undefined;
  references?: readonly string[] | undefined;
  /** Antwort auf eine Termineinladung (iCalendar), neben dem Text. */
  calendarReply?: string | undefined;
}

/** `<zufällig@domain>` – die Domain der Absenderadresse, damit die Kennung zum Konto passt. */
export function newMessageId(email: string): string {
  const domain = email.split("@")[1]?.toLowerCase().replace(/[^a-z0-9.-]/g, "") || "based.invalid";
  return `<${randomUUID()}@${domain}>`;
}

const composeAddress = (a: MailAddress) => (a.name ? { name: a.name, address: a.address } : a.address);

/** Nachricht als RFC 822. `keepBcc`: für die Kopie in „Gesendet“/„Entwürfe“ (über SMTP geht nie eine Bcc-Zeile). */
/**
 * data:-Bilder im (bereinigten) HTML – das Logo einer Signatur – als eingebettete Anhänge mit `cid:`: viele Postfächer
 * zeigen data:-Adressen nicht. Dasselbe Bild wird nur einmal angehängt.
 */
function embedDataImages(html: string, domain: string) {
  const attachments: { content: Buffer; contentType: string; cid: string; filename: string; contentDisposition: "inline" }[] = [];
  const known = new Map<string, string>();
  const out = html.replace(/(<img\b[^>]*?\ssrc=")data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=]+)(")/gi, (_all, before: string, type: string, data: string, after: string) => {
    let cid = known.get(data);
    if (!cid) {
      cid = `${randomUUID()}@${domain}`;
      known.set(data, cid);
      const ext = type.toLowerCase().split("/")[1]!.replace("jpeg", "jpg").replace(/[^a-z0-9]/g, "");
      attachments.push({ content: Buffer.from(data, "base64"), contentType: type.toLowerCase(), cid, filename: `image${attachments.length + 1}.${ext}`, contentDisposition: "inline" });
    }
    return `${before}cid:${cid}${after}`;
  });
  return { html: out, attachments };
}

function filesForComposer(files: readonly OutgoingAttachment[]) {
  if (files.length > MAIL_FILE_COUNT) throw new MailError("Too many mail attachments.", 413);
  let total = 0;
  return files.map(file => {
    if (file.base64.length > Math.ceil((MAIL_FILE_BYTES - total) / 3) * 4) throw new MailError("Attachments must total 15 MiB or less.", 413);
    const content = Buffer.from(file.base64, "base64");
    if (content.toString("base64") !== file.base64) throw new MailError("An attachment could not be decoded.", 400);
    total += content.length;
    if (total > MAIL_FILE_BYTES) throw new MailError("Attachments must total 15 MiB or less.", 413);
    const contentType = /^[a-z0-9.+_-]+\/[a-z0-9.+_-]+$/i.test(file.contentType) ? file.contentType : "application/octet-stream";
    return { filename: safeFilename(file.filename), content, contentType, contentDisposition: "attachment" as const };
  });
}

export async function composeMail(input: ComposeInput, opts: { keepBcc?: boolean } = {}): Promise<Buffer> {
  const html = input.html ? embedDataImages(input.html, input.messageId.replace(/^.*@|>$/g, "") || "based.invalid") : undefined;
  const attachments = [...(html?.attachments ?? []), ...filesForComposer(input.attachments ?? [])];
  // Erst beim Schreiben einer Mail laden, nicht bei jedem Start.
  const { default: MailComposer } = await import("nodemailer/lib/mail-composer");
  const composer = new MailComposer({
    disableFileAccess: true,
    disableUrlAccess: true,
    from: composeAddress(input.from),
    to: input.to.map(composeAddress),
    ...(input.cc?.length ? { cc: input.cc.map(composeAddress) } : {}),
    ...(input.bcc?.length ? { bcc: input.bcc.map(composeAddress) } : {}),
    subject: input.subject,
    text: input.text,
    ...(html ? { html: html.html } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(input.calendarReply ? { icalEvent: { method: "REPLY", content: input.calendarReply } } : {}),
    messageId: input.messageId,
    date: input.date,
    ...(input.inReplyTo ? { inReplyTo: input.inReplyTo } : {}),
    ...(input.references?.length ? { references: [...input.references] } : {}),
    // Kein Hinweis auf das Programm (X-Mailer) – der sagt Fremden nur, was hier läuft.
    xMailer: false,
  });
  const node = composer.compile();
  if (opts.keepBcc) (node as unknown as { keepBcc: boolean }).keepBcc = true;
  return new Promise((resolve, reject) => node.build((err: Error | null, message: Buffer) => (err ? reject(err) : resolve(message))));
}

// MARK: Unterhaltungen

/** `<a@b> <c@d>` → einzelne Kennungen mit Klammern. */
export function messageIds(value: string | undefined): string[] {
  return value ? (value.match(/<[^<>\s]+>/g) ?? []) : [];
}

/** Kennung einer Unterhaltung aus ihrem Schlüssel; je Konto eigene Kennungen. */
export function threadIdFor(accountId: string, key: string): string {
  return "t" + createHash("sha256").update(accountId + "\n" + key).digest("hex").slice(0, 24);
}

/**
 * Der Schlüssel, unter dem eine Nachricht zu ihrer Unterhaltung findet, ohne die anderen Nachrichten zu kennen:
 * die Unterhaltung des Servers (Gmail), sonst die Wurzel der Kette – erste Kennung in References, sonst In-Reply-To,
 * sonst die eigene. Der Dienst schaut zusätzlich nach, ob er die Mail kennt, auf die geantwortet wird (dann zählt
 * deren Unterhaltung – manche Programme schicken nur In-Reply-To).
 */
export function threadKey(m: { serverThreadId?: string | undefined; references?: readonly string[] | undefined; inReplyTo?: string | undefined; messageId?: string | undefined }, unique: string): string {
  if (m.serverThreadId) return "srv:" + m.serverThreadId;
  const root = m.references?.[0] ?? messageIds(m.inReplyTo)[0] ?? m.messageId;
  return root ? "ref:" + root.toLowerCase() : "one:" + unique;
}
