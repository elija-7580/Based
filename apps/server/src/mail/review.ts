// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import {
  MailError, REVIEW_BATCH, REVIEW_MAX, replyDraft, withSignature,
  type MailMessage, type ReplyReview, type ReviewSend,
} from "@based/brain/mail";
import type { MailService } from "./service.js";
import type { AccountRow, MessageRow } from "./store.js";

const day = 86_400_000;
const stale = () => new MailError("This conversation has changed. Refresh Mail before replying.", 409);
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const valid = (s: string) => /^[^\s<>,;@"\\]+@[^\s<>,;@"\\]+$/u.test(s);

function eligible(mail: MailService, account: AccountRow, m: MessageRow): boolean {
  const inbox = mail.store.folderByRole(account.id, "inbox");
  if (!inbox || m.folder !== inbox.path || m.accountId !== account.id || m.answered || !valid(m.from.address)) return false;
  if (mail.store.accounts().some(a => same(m.from.address, a.email))) return false;
  if (/^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster)(?:[+@])/i.test(m.from.address)) return false;
  const tracked = new Set(mail.store.folders(account.id)
    .filter(f => f.role === "sent" || f.role === "drafts" || f.role === "inbox").map(f => f.path));
  return !mail.store.threadMessages(m.threadId).some(other => other.id !== m.id && tracked.has(other.folder)
    && !(other.folder === m.folder && m.messageId && other.messageId === m.messageId && same(other.from.address, m.from.address))
    && (other.date > m.date || (other.date === m.date && (other.folder !== m.folder || other.uid > m.uid))));
}

function display(account: AccountRow, m: MailMessage, text = "", uncertain = false): ReplyReview | undefined {
  const draft = replyDraft(m, "reply", account.email);
  const to = draft.to[0];
  // Unusual Reply-To, distribution lists and address changes require the normal composer.
  if (draft.to.length !== 1 || !to || !same(m.from.address, to.address) || !valid(to.address)) return undefined;
  return { messageId: m.id, accountId: account.id, date: m.date, subject: draft.subject, from: m.from, to,
    source: m.text.length <= 4000 ? m.text : m.text.slice(0, 4000) + "…", text, uncertain };
}

export async function candidates(mail: MailService, account: AccountRow, now: number): Promise<ReplyReview[]> {
  if (account.paused) throw new MailError("The account is paused.", 409);
  const inbox = mail.store.folderByRole(account.id, "inbox");
  if (!inbox) throw new MailError("Wait for the first inbox sync before preparing replies.", 409);
  const rows: ReplyReview[] = [];
  for (const thread of mail.store.threads({ folders: [inbox], limit: 50 })) {
    const m = thread.at(-1);
    if (!m || m.date < now - day || m.date > now || !eligible(mail, account, m)) continue;
    if (mail.store.db.all("SELECT 1 FROM mail_reply_review WHERE source = ?", [m.id]).length) continue;
    const view = display(account, await mail.message(m.id));
    if (view?.source.trim()) rows.push(view);
    if (rows.length === REVIEW_BATCH) break;
  }
  return rows;
}

export async function prepare(mail: MailService, account: AccountRow, source: string, text: string, now: number) {
  if (!text.trim() || text.length > REVIEW_MAX) throw new MailError("Enter a shorter non-empty reply.", 422);
  const m = mail.store.getMessage(source);
  if (!m || account.paused || m.date < now - day || m.date > now || !eligible(mail, account, m)) throw stale();
  const msg = await mail.message(source);
  const current = mail.store.getMessage(source);
  if (!current || !eligible(mail, account, current) || !display(account, msg)) throw stale();
  mail.store.db.run("INSERT OR IGNORE INTO mail_reply_review(source, account_id, body, state, created) VALUES(?, ?, ?, 'pending', ?)",
    [source, account.id, text.trim(), now]);
  if (!mail.store.db.all("SELECT changes() AS n")[0]?.n) throw new MailError("This message has already been reviewed or has a pending reply.", 409);
}

export function pending(mail: MailService, account: AccountRow) {
  return mail.store.db.all("SELECT source, body, state FROM mail_reply_review WHERE account_id = ? AND state IN ('pending','uncertain') ORDER BY created, source", [account.id])
    .filter(p => {
      const m = mail.store.getMessage(String(p.source));
      return !!m && eligible(mail, account, m);
    });
}

export async function batch(mail: MailService, account: AccountRow) {
  const rows: ReplyReview[] = [];
  for (const p of pending(mail, account)) {
    const m = mail.store.getMessage(String(p.source));
    if (!m) continue;
    if (rows.length === REVIEW_BATCH) return { rows, more: true };
    const view = display(account, await mail.message(m.id), String(p.body), p.state === "uncertain");
    if (view) rows.push(view);
  }
  return { rows, more: false };
}

// The UI submits only the final body and signature slot. Compare-and-set BEFORE SMTP, so a retry,
// a second device or a lost response cannot send the same suggestion a second time.
export async function sendReviewed(mail: MailService, input: ReviewSend) {
  const { messageId: source, text, signature } = input;
  if (!text.trim() || text.length > REVIEW_MAX) throw new MailError("Enter a shorter non-empty reply.", 422);
  const msg = await mail.message(source);
  const account = mail.store.getAccount(msg.accountId);
  const m = mail.store.getMessage(source);
  if (!account || account.paused || !m || !eligible(mail, account, m)) throw stale();
  const view = display(account, msg);
  if (!view) throw stale();
  const sign = signature === "none" ? undefined : account[signature];
  if (signature !== "none" && !sign) throw stale();
  const body = sign ? withSignature({ text: text.trim() }, sign) : { text: text.trim() };
  const db = mail.store.db;
  db.run("UPDATE mail_reply_review SET state='uncertain', body=? WHERE source=? AND account_id=? AND state='pending'", [text.trim(), source, account.id]);
  if (!db.all("SELECT changes() AS n")[0]?.n) throw stale();
  await mail.send({ accountId: account.id, to: [view.to], subject: view.subject, ...body, replyTo: source });
  db.run("UPDATE mail_reply_review SET state='sent', body='' WHERE source=?", [source]);
}
