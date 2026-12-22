// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: was Based sich zu Unterhaltungen und Absendern merkt und IMAP nicht kennt (Maßstab Apple Mail, 22.12.2026):
// „Remind me“ (später wieder oben, oder nur, wenn niemand antwortet), stumme Unterhaltungen, VIP, blockierte Absender,
// „Bilder immer laden“ und abbestellte Listen. Steht in `<db>.mail.sqlite` neben den Konten, nie im Workspace.
//
// Zurückstellen ändert auf dem Mailserver nichts: die Mail bleibt dort im Posteingang, Based blendet sie nur bis zur
// gewählten Zeit aus. Geht der Based-Server verloren, ist also keine Mail weg.
import { MailError, type MailReminder, type MailReminderKind, type MailSender, type MailSenderPatch } from "@based/brain/mail";
import type { SqlDatabase, SqlRow } from "@based/sync";

const YEAR = 366 * 86_400_000;
/** Fällige Erinnerungen, um die sich niemand kümmert, verlieren nach dieser Zeit ihren Platz oben. */
const DUE_KEEP = 30 * 86_400_000;
const MAX_WAIT = 60_000;
/** Der Mailserver nennt den Eingang auf die Sekunde, und seine Uhr geht etwas anders. */
const CLOCK_SLACK = 5 * 60_000;

export interface DueReminder { accountId: string; threadId: string; kind: MailReminderKind; at: number }

/** Legt `MailStore` an, weil dessen Listen danach fragen. */
export const MARKS_SCHEMA = `
CREATE TABLE IF NOT EXISTS mail_reminders (
  account_id TEXT NOT NULL, thread_id TEXT NOT NULL, kind TEXT NOT NULL, at REAL NOT NULL,
  due INTEGER NOT NULL DEFAULT 0, anywhere INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL,
  PRIMARY KEY (account_id, thread_id));
CREATE INDEX IF NOT EXISTS mail_reminders_time ON mail_reminders(due, at);
CREATE TABLE IF NOT EXISTS mail_muted (account_id TEXT NOT NULL, thread_id TEXT NOT NULL, PRIMARY KEY (account_id, thread_id));
CREATE TABLE IF NOT EXISTS mail_senders (
  address TEXT PRIMARY KEY, name TEXT, vip INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0, images INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS mail_unsubscribed (account_id TEXT NOT NULL, list TEXT NOT NULL, at REAL NOT NULL, PRIMARY KEY (account_id, list));
CREATE TRIGGER IF NOT EXISTS mail_marks_forget AFTER DELETE ON mail_accounts BEGIN
  DELETE FROM mail_reminders WHERE account_id = OLD.id;
  DELETE FROM mail_muted WHERE account_id = OLD.id;
  DELETE FROM mail_unsubscribed WHERE account_id = OLD.id;
END;
`;

const address = (a: string) => a.trim().toLowerCase();

export class MailMarks {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;

  constructor(private readonly db: SqlDatabase, private readonly now: () => number, private readonly onDue: (due: DueReminder[]) => void) {}

  // MARK: Uhr

  start() {
    this.running = true;
    this.arm();
  }
  stop() {
    this.running = false;
    clearTimeout(this.timer);
  }

  private arm() {
    clearTimeout(this.timer);
    if (!this.running) return;
    const next = this.db.all("SELECT MIN(at) AS at FROM mail_reminders WHERE due = 0")[0]?.at;
    if (next === null || next === undefined) return;
    // Höchstens eine Minute am Stück: nach dem Ruhezustand oder einer gestellten Uhr stimmt die Zeit sonst nicht mehr.
    this.timer = setTimeout(() => this.fire(), Math.min(MAX_WAIT, Math.max(0, Number(next) - this.now())));
    this.timer.unref?.();
  }

  /** Alles Fällige nach oben holen. */
  fire() {
    if (!this.running) return;
    const now = this.now();
    this.db.run("DELETE FROM mail_reminders WHERE due = 1 AND at < ?", [now - DUE_KEEP]);
    const due = this.db.all("UPDATE mail_reminders SET due = 1 WHERE due = 0 AND at <= ? RETURNING account_id, thread_id, kind, at", [now])
      .map((r) => ({ accountId: String(r.account_id), threadId: String(r.thread_id), kind: r.kind as MailReminderKind, at: Number(r.at) }));
    if (due.length) this.onDue(due);
    this.arm();
  }

  // MARK: Erinnerungen

  /** `anywhere`: die Unterhaltung liegt nicht im Posteingang und soll zur Zeit trotzdem dort stehen. */
  remind(accountId: string, threadId: string, reminder: { at: number; kind: MailReminderKind; anywhere: boolean }) {
    const now = this.now();
    if (!Number.isSafeInteger(reminder.at) || reminder.at <= now || reminder.at > now + YEAR) throw new MailError("Choose a time in the future, within a year.", 400);
    this.db.run("INSERT OR REPLACE INTO mail_reminders(account_id, thread_id, kind, at, due, anywhere, created) VALUES(?, ?, ?, ?, 0, ?, ?)",
      [accountId, threadId, reminder.kind, reminder.at, reminder.anywhere ? 1 : 0, now]);
    this.arm();
  }
  clear(accountId: string, threadId: string) {
    this.db.run("DELETE FROM mail_reminders WHERE account_id = ? AND thread_id = ?", [accountId, threadId]);
    this.arm();
  }
  /** Der Mensch hat die Unterhaltung aus dem Posteingang geräumt: eine Erinnerung an sie im Posteingang ist erledigt. */
  filed(accountId: string, threadIds: Iterable<string>) {
    for (const t of threadIds) this.db.run("DELETE FROM mail_reminders WHERE account_id = ? AND thread_id = ? AND (anywhere = 0 OR due = 1)", [accountId, t]);
  }
  /** Woran es nichts mehr zu erinnern gibt: die Unterhaltung ist weg oder (bei Erinnerungen an den Posteingang) nicht mehr dort. */
  prune(accountId: string): boolean {
    const here = "SELECT m.thread_id FROM mail_messages m JOIN mail_folders f ON f.account_id = m.account_id AND f.path = m.folder WHERE m.account_id = ?";
    this.db.run(`DELETE FROM mail_reminders WHERE account_id = ? AND ((anywhere = 1 AND thread_id NOT IN (${here} AND f.role NOT IN ('trash', 'junk')))
      OR (anywhere = 0 AND thread_id NOT IN (${here} AND f.role = 'inbox')))`, [accountId, accountId, accountId]);
    return Number(this.db.all("SELECT changes() AS n")[0]!.n) > 0;
  }
  /** Neue Mail in der Unterhaltung (`at`: Eingang): sie steht von selbst wieder oben, und auf Antwort wartet niemand mehr. */
  arrived(accountId: string, threadId: string, at: number) {
    this.db.run("DELETE FROM mail_reminders WHERE account_id = ? AND thread_id = ? AND created <= ?", [accountId, threadId, at + CLOCK_SLACK]);
  }
  /** Eine Unterhaltung hat eine andere Kennung bekommen (die Mail, auf die geantwortet wurde, kam später). */
  rename(accountId: string, from: string, to: string) {
    for (const table of ["mail_reminders", "mail_muted"]) this.db.run(`UPDATE OR REPLACE ${table} SET thread_id = ? WHERE account_id = ? AND thread_id = ?`, [to, accountId, from]);
  }
  private static reminder(r: SqlRow): MailReminder {
    return { kind: r.kind as MailReminderKind, at: Number(r.at), due: Number(r.due) === 1 };
  }
  reminders(accountIds: readonly string[]): { accountId: string; threadId: string; reminder: MailReminder }[] {
    return this.db.all("SELECT * FROM mail_reminders ORDER BY due DESC, at").filter((r) => accountIds.includes(String(r.account_id)))
      .map((r) => ({ accountId: String(r.account_id), threadId: String(r.thread_id), reminder: MailMarks.reminder(r) }));
  }
  reminderOf(accountId: string, threadId: string): MailReminder | undefined {
    const r = this.db.all("SELECT * FROM mail_reminders WHERE account_id = ? AND thread_id = ?", [accountId, threadId])[0];
    return r && MailMarks.reminder(r);
  }
  waiting(accountId: string): number {
    return Number(this.db.all("SELECT COUNT(*) AS n FROM mail_reminders WHERE account_id = ? AND due = 0", [accountId])[0]!.n);
  }

  // MARK: Stumm

  setMuted(accountId: string, threadId: string, muted: boolean) {
    this.db.run(muted ? "INSERT OR IGNORE INTO mail_muted(account_id, thread_id) VALUES(?, ?)" : "DELETE FROM mail_muted WHERE account_id = ? AND thread_id = ?", [accountId, threadId]);
  }
  isMuted(accountId: string, threadId: string): boolean {
    return this.db.all("SELECT 1 AS x FROM mail_muted WHERE account_id = ? AND thread_id = ?", [accountId, threadId]).length > 0;
  }

  // MARK: Absender

  senders(): MailSender[] {
    return this.db.all("SELECT * FROM mail_senders ORDER BY COALESCE(name, address) COLLATE NOCASE, address").map((r) => ({
      address: String(r.address), ...(r.name ? { name: String(r.name) } : {}), vip: Number(r.vip) === 1, blocked: Number(r.blocked) === 1, images: Number(r.images) === 1,
    }));
  }
  sender(a: string): MailSender | undefined {
    const key = address(a);
    return key ? this.senders().find((s) => s.address === key) : undefined;
  }
  setSender(a: string, patch: MailSenderPatch): MailSender {
    const key = address(a);
    const old = this.sender(key) ?? { address: key, vip: false, blocked: false, images: false };
    const next: MailSender = { ...old, ...(patch.name?.trim() ? { name: patch.name.trim() } : {}), vip: patch.vip ?? old.vip, blocked: patch.blocked ?? old.blocked, images: patch.images ?? old.images };
    // Niemand ist zugleich wichtig und blockiert: die neuere Wahl gilt.
    if (patch.blocked) { next.vip = false; next.images = false; }
    else if (patch.vip) next.blocked = false;
    if (!next.vip && !next.blocked && !next.images) this.db.run("DELETE FROM mail_senders WHERE address = ?", [key]);
    else this.db.run("INSERT OR REPLACE INTO mail_senders(address, name, vip, blocked, images) VALUES(?, ?, ?, ?, ?)", [key, next.name ?? null, next.vip ? 1 : 0, next.blocked ? 1 : 0, next.images ? 1 : 0]);
    return next;
  }

  // MARK: Abbestellt

  unsubscribedAt(accountId: string, list: string): number | undefined {
    const at = this.db.all("SELECT at FROM mail_unsubscribed WHERE account_id = ? AND list = ?", [accountId, list])[0]?.at;
    return at === undefined || at === null ? undefined : Number(at);
  }
  noteUnsubscribed(accountId: string, list: string): number {
    const at = this.now();
    this.db.run("INSERT OR REPLACE INTO mail_unsubscribed(account_id, list, at) VALUES(?, ?, ?)", [accountId, list, at]);
    return at;
  }
}
