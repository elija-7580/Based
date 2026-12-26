// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createHash } from "node:crypto";
import { routineRunID, type RoutineFire } from "@based/brain";
import type { SqlDatabase } from "@based/sync";
import type { Logger } from "../log.js";
import type { Scheduler } from "../scheduler.js";
import type { AccountRow, MessageRow } from "./store.js";

/** A short-lived outbox in the same transaction as the IMAP envelope. The run ID makes replay safe. */
export class MailRoutines {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private stopped = false;

  constructor(private db: SqlDatabase, private scheduler: Scheduler, private log: Logger) {}

  add(account: AccountRow, row: MessageRow, newArrival = true) {
    // The mailbox ID is still the handle for mail_read, mail_move and mail_draft. UIDs are not delivery IDs.
    // Two senders can use the same Message-ID, so the sender belongs to the key of a delivery.
    const hash = (parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
    const sender = row.from.address.toLowerCase(), messageId = row.messageId?.trim().toLowerCase();
    const earlier = hash([account.id, messageId || row.id]); // key before 26.12.2026, still used by older runs
    const key = messageId ? hash([account.id, messageId, sender]) : earlier;
    // Rebind an unfinished delivery to a new UID without trusting the sender's header alone.
    const prior = this.db.all("SELECT delivery FROM mail_triage WHERE delivery IN (?, ?) AND sender=?", [key, earlier, sender])[0];
    if (prior) {
      this.db.run(`UPDATE mail_triage SET source=? WHERE delivery=? AND active=1
        AND NOT EXISTS (SELECT 1 FROM mail_messages m WHERE m.id=mail_triage.source)`, [row.id, String(prior.delivery)]);
    }
    if (!newArrival) return;
    let claimed = !!prior;
    const event = { messageId: row.id, key, accountID: account.id, account: account.email, subject: row.subject, from: { address: row.from.address, ...(row.from.name ? { name: row.from.name } : {}) }, snippet: row.snippet };
    for (const fire of this.scheduler.mailRules(event)) {
      if (key !== earlier && (this.scheduler.hasRun(routineRunID(fire.routineID, fire.cause.key!.replace(key, earlier)))
        || this.db.all("SELECT 1 FROM mail_routine_pending WHERE id=?", [fire.routineID + "/" + earlier]).length)) continue;
      if (fire.cause.mailTriage && fire.cause.key) {
        // Review replies has one slot per message. The first matching triage rule owns it.
        if (claimed) continue;
        claimed = true;
        this.db.run("INSERT INTO mail_triage(run, source, account_id, sender, message_id, delivery) VALUES (?, ?, ?, ?, ?, ?)",
          [routineRunID(fire.routineID, fire.cause.key), row.id, account.id, sender, row.messageId ?? null, key]);
      }
      this.db.run("INSERT OR IGNORE INTO mail_routine_pending(account_id, id, fire) VALUES (?, ?, ?)",
        [account.id, fire.routineID + "/" + key, JSON.stringify({ ...fire, mail: event })]);
    }
  }

  release(account: string) {
    for (const row of this.db.all("SELECT run FROM mail_triage WHERE account_id=? AND active=1", [account])) {
      if (this.scheduler.mailFinished(String(row.run)))
        this.db.run("UPDATE mail_triage SET active=0 WHERE run=?", [String(row.run)]);
    }
  }

  flush(account: string) {
    if (this.stopped || this.timers.has(account)) return;
    let retry = false;
    try {
      for (const row of this.db.all("SELECT id, fire, attempts FROM mail_routine_pending WHERE account_id = ? ORDER BY rowid", [account])) {
        const fire = JSON.parse(String(row.fire)) as RoutineFire;
        try {
          const run = this.scheduler.deliverMail(fire, Number(row.attempts));
          // Verworfen, weil die Routine geändert wurde: die Mail nicht länger für einen Lauf festhalten.
          if (!run && fire.cause.mailTriage && fire.cause.key) {
            const id = routineRunID(fire.routineID, fire.cause.key);
            if (!this.scheduler.hasRun(id)) this.db.run("UPDATE mail_triage SET active=0 WHERE run=?", [id]);
          }
          this.db.run("DELETE FROM mail_routine_pending WHERE id = ?", [String(row.id)]);
        } catch {
          retry = true;
          this.db.run("UPDATE mail_routine_pending SET attempts = attempts + 1 WHERE id = ?", [String(row.id)]);
        }
      }
    } catch { retry = true; }
    if (retry) {
      this.log.warning("mail: pending routine delivery will retry");
      const timer = setTimeout(() => { this.timers.delete(account); this.flush(account); }, 5000);
      timer.unref();
      this.timers.set(account, timer);
    }
  }

  close() {
    this.stopped = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}
