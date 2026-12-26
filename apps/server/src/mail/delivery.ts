// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash } from "node:crypto";
import { MailError, type DeliveryEntry, type DeliveryRequest, type MailDeliveryApi, type MailSendInput } from "@based/brain/mail";
import type { SqlDatabase, SqlRow } from "@based/sync";
import type { MailVault } from "./store.js";
import type { ComposeInput } from "./message.js";

interface Snapshot {
  compose: ComposeInput;
  route: string;
  recipients: string[];
  originalID?: string;
}

interface Hooks {
  prepare(input: MailSendInput): Promise<Snapshot>;
  submit(accountID: string, prepared: Snapshot, begin: () => void, accepted: (rejected: string[]) => void): Promise<void>;
  /** Bind the authorization to the specific sender and SMTP endpoint, including after an account edit. */
  checkRoute(accountID: string, expected: string): void;
  changed(): void;
  unavailable(): void;
}

const day = 86_400_000;
const tooLate = 15 * 60_000;
const retryWarning = "Delivery is uncertain. Check Sent and contact the recipient before sending again.";
const unavailable = () => new MailError("Scheduled delivery needs a running Based server with persistent mail storage.", 503);
const key = (row: SqlRow) => JSON.stringify(["based-mail-queue-v1", row.id, row.account_id, row.due, row.zone]);
const columns = "id, account_id, due, zone, state, reason, summary, fingerprint";

/** One authoritative server owns the mail database. A claim is committed before SMTP.
 * A crash in that window must never cause a second transmission on restart. */
export class DeliveryQueue implements MailDeliveryApi {
  private timer?: ReturnType<typeof setTimeout> | undefined;
  private draining?: Promise<void> | undefined;
  private running = false;
  /** Results the database could not record yet. Written before the next message is claimed. */
  private readonly unsettled = new Map<string, () => void>();

  constructor(private db: SqlDatabase, private vault: MailVault | undefined, private now: () => number, private hooks: Hooks) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS mail_delivery (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL, due INTEGER NOT NULL, zone TEXT NOT NULL,
        state TEXT NOT NULL, updated INTEGER NOT NULL, reason TEXT, fingerprint TEXT NOT NULL,
        summary BLOB, payload BLOB);
      CREATE INDEX IF NOT EXISTS mail_delivery_time ON mail_delivery(state, due);
      CREATE INDEX IF NOT EXISTS mail_delivery_account ON mail_delivery(account_id, state, updated);
      CREATE TRIGGER IF NOT EXISTS mail_delivery_forget AFTER DELETE ON mail_accounts BEGIN
        DELETE FROM mail_delivery WHERE account_id=OLD.id;
      END;
    `);
  }

  start() {
    if (!this.vault || this.running) return;
    this.running = true;
    this.db.run("UPDATE mail_delivery SET state='uncertain', updated=?, reason=? WHERE state='sending'", [this.now(), retryWarning]);
    this.prune();
    this.arm();
  }

  async stop() {
    this.running = false;
    clearTimeout(this.timer);
    await this.draining?.catch(() => undefined);
    try { this.settle(); } catch { /* reported as uncertain after the restart */ }
  }

  private settle() {
    if (!this.unsettled.size) return;
    for (const [id, write] of this.unsettled) { write(); this.unsettled.delete(id); }
    this.hooks.changed();
  }

  private prune() {
    const now = this.now();
    this.db.run("UPDATE mail_delivery SET summary=NULL, payload=NULL WHERE state NOT IN ('queued','sending') AND summary IS NOT NULL AND updated <= ?", [now - 7 * day]);
    this.db.run("DELETE FROM mail_delivery WHERE state NOT IN ('queued','sending') AND updated <= ?", [now - 366 * day]);
  }

  private find(id: string, withPayload = false): SqlRow | undefined {
    return this.db.all("SELECT " + columns + (withPayload ? ", payload" : "") + " FROM mail_delivery WHERE id=?", [id])[0];
  }

  private entry(row: SqlRow): DeliveryEntry {
    const summary = row.summary instanceof Uint8Array ? this.vault?.open(key(row) + ":summary", row.summary) : undefined;
    return {
      id: String(row.id), accountId: String(row.account_id), at: Number(row.due), zone: String(row.zone),
      state: row.state as DeliveryEntry["state"],
      ...(summary ? JSON.parse(summary) : { subject: "Message details unavailable", first: "", recipients: 0, files: 0 }),
      ...(row.reason ? { reason: String(row.reason) } : {}),
    };
  }

  private read(row: SqlRow): Snapshot {
    const text = row.payload instanceof Uint8Array ? this.vault?.open(key(row), row.payload) : undefined;
    if (!text) throw new MailError("The saved message could not be opened.", 409);
    const snap = JSON.parse(text) as Snapshot;
    snap.compose.date = new Date(Number(row.due));
    return snap;
  }

  counts(accountId: string) {
    if (!this.running) return undefined;
    const row = this.db.all(`SELECT SUM(state IN ('queued','sending')) AS pending, SUM(state IN ('failed','uncertain')) AS attention
      FROM mail_delivery WHERE account_id=? AND (state IN ('queued','sending') OR updated>=?)`, [accountId, this.now() - 7 * day])[0]!;
    return { pending: Number(row.pending), attention: Number(row.attention) };
  }

  async list(): Promise<DeliveryEntry[]> {
    if (!this.running) throw unavailable();
    this.prune();
    return this.db.all("SELECT " + columns + " FROM mail_delivery WHERE summary IS NOT NULL ORDER BY CASE WHEN state IN ('queued','sending','uncertain','failed') THEN 0 ELSE 1 END, due")
      .map(row => this.entry(row));
  }

  async copy(id: string): Promise<MailSendInput> {
    if (!this.running) throw unavailable();
    this.prune();
    const row = this.find(id, true);
    if (!row || (row.state !== "failed" && row.state !== "cancelled")) throw new MailError("Only cancelled or unsent messages can be edited.", 409);
    const { compose, originalID } = this.read(row);
    return {
      accountId: String(row.account_id), subject: compose.subject, text: compose.text, to: [...compose.to],
      cc: [...(compose.cc ?? [])], bcc: [...(compose.bcc ?? [])],
      ...(compose.html ? { html: compose.html } : {}), ...(compose.attachments ? { attachments: compose.attachments } : {}),
      ...(originalID ? { replyTo: originalID } : {}),
    };
  }

  async enqueue({ id, timing, input }: DeliveryRequest): Promise<DeliveryEntry> {
    if (!this.running || !this.vault) throw unavailable();
    const digest = createHash("sha256").update(JSON.stringify([id, timing, input])).digest("hex");
    const existing = (): DeliveryEntry | undefined => {
      const row = this.find(id);
      if (!row) return;
      if (row.fingerprint !== digest) throw new MailError("This delivery was already submitted with different content. Check Scheduled.", 409);
      return this.entry(row);
    };
    const first = existing();
    if (first) return first;
    const { zone } = timing;
    try { new Intl.DateTimeFormat("en", { timeZone: zone }); }
    catch { throw new MailError("Choose a valid time zone.", 400); }
    const prepared = await this.hooks.prepare(input);
    if (!this.running) throw unavailable();
    const concurrent = existing();
    if (concurrent) return concurrent;
    this.hooks.checkRoute(input.accountId, prepared.route);
    const now = this.now();
    const at = "at" in timing ? timing.at : now + timing.delay * 1000;
    if (!Number.isSafeInteger(at) || at < now + 5000 || at > now + 365 * day) throw new MailError("Choose a time at least five seconds ahead and within a year.", 400);
    const aad = key({ id, account_id: input.accountId, due: at, zone });
    const summary = this.vault.seal(aad + ":summary", JSON.stringify({
      subject: input.subject, first: prepared.recipients[0], recipients: prepared.recipients.length, files: input.attachments?.length ?? 0,
    }));
    const payload = this.vault.seal(aad, JSON.stringify(prepared));
    this.prune();
    const cap = this.db.all("SELECT COUNT(*) AS n, SUM(LENGTH(payload)) AS bytes FROM mail_delivery WHERE payload IS NOT NULL")[0]!;
    if (Number(cap.n) >= 500 || Number(cap.bytes) + payload.length > 512 * 1024 * 1024) throw new MailError("The server’s scheduled mail storage is full.", 409);
    this.db.run("INSERT INTO mail_delivery(id,account_id,due,zone,state,updated,fingerprint,summary,payload) VALUES(?,?,?,?,'queued',?,?,?,?)",
      [id, input.accountId, at, zone, now, digest, summary, payload]);
    this.hooks.changed();
    this.arm();
    return this.entry(this.find(id)!);
  }

  async cancel(id: string) {
    if (!this.running) throw unavailable();
    const cancelled = this.db.all("UPDATE mail_delivery SET state='cancelled', updated=? WHERE id=? AND state='queued' RETURNING id", [this.now(), id]);
    if (!cancelled.length && this.find(id)?.state !== "cancelled") throw new MailError("Too late to cancel. Check Scheduled before sending again.", 409);
    this.hooks.changed();
    this.arm();
  }

  /**
   * Abnahme D2: scheitert das Senden nach den Sekunden zum Abbrechen, steht ein Hinweis mit „Retry“ in der Liste.
   * Dieselbe Nachricht geht noch einmal in die Warteschlange. Nur für `failed` (sicher nicht gesendet); eine ungewisse
   * Zustellung wird nie von selbst wiederholt. Der Schlüssel der Verschlüsselung hängt an der Zeit: neu versiegeln.
   */
  async retry(id: string): Promise<DeliveryEntry> {
    if (!this.running || !this.vault) throw unavailable();
    const row = this.find(id, true);
    if (!row || row.state !== "failed") throw new MailError("Only messages that were not sent can be sent again.", 409);
    const snap = this.read(row);
    const summary = row.summary instanceof Uint8Array ? this.vault.open(key(row) + ":summary", row.summary) : undefined;
    if (!summary) throw new MailError("The saved message could not be opened.", 409);
    this.hooks.checkRoute(String(row.account_id), snap.route);
    const now = this.now(), due = now + 5000;
    const aad = key({ ...row, due });
    const done = this.db.all("UPDATE mail_delivery SET state='queued', due=?, updated=?, reason=NULL, summary=?, payload=? WHERE id=? AND state='failed' RETURNING id",
      [due, now, this.vault.seal(aad + ":summary", summary), this.vault.seal(aad, JSON.stringify(snap)), id]);
    if (!done.length) throw new MailError("This message changed in the meantime. Check Scheduled.", 409);
    this.hooks.changed();
    this.arm();
    return this.entry(this.find(id)!);
  }

  async dismiss(id: string) {
    if (!this.running) throw unavailable();
    const done = this.db.all("UPDATE mail_delivery SET state='cancelled', updated=? WHERE id=? AND state IN ('failed','uncertain') RETURNING id", [this.now(), id]);
    if (!done.length && this.find(id)?.state !== "cancelled") throw new MailError("This message is not waiting for you.", 409);
    this.hooks.changed();
  }

  private arm() {
    clearTimeout(this.timer);
    if (!this.running || this.draining) return;
    try { this.startMaintenance(); }
    catch { this.retryMaintenance(); }
  }

  private retryMaintenance() {
    clearTimeout(this.timer);
    if (!this.running) return;
    this.hooks.unavailable();
    this.timer = setTimeout(() => this.arm(), 60_000);
    this.timer.unref?.();
  }

  private startMaintenance() {
    const due = this.db.all("SELECT MIN(due) AS due FROM mail_delivery WHERE state='queued'")[0]?.due;
    // Continue housekeeping when the last message has been delivered and nobody opens Scheduled.
    const expiry = this.db.all(`SELECT MIN(updated + CASE WHEN summary IS NULL THEN ? ELSE ? END) AS expiry
      FROM mail_delivery WHERE state NOT IN ('queued','sending')`, [366 * day, 7 * day])[0]?.expiry;
    if (due == null && expiry == null) return;
    const now = this.now();
    const wait = Math.min(due == null ? day : Math.min(60_000, Number(due) - now), expiry == null ? day : Number(expiry) - now);
    this.timer = setTimeout(() => {
      if (!this.running) return;
      if (expiry != null && Number(expiry) <= this.now()) {
        try { this.prune(); }
        catch { this.retryMaintenance(); return; }
      }
      void this.flush().catch(() => undefined);
    }, Math.max(0, wait));
    this.timer.unref?.();
  }

  flush(): Promise<void> {
    if (!this.running) return Promise.resolve();
    // A database that refuses writes would otherwise be asked again at once, without end.
    return this.draining ??= this.run().then(
      () => { this.draining = undefined; this.arm(); },
      (e: unknown) => { this.draining = undefined; this.retryMaintenance(); throw e; },
    );
  }

  private async run() {
    while (this.running) {
      this.settle();
      const now = this.now();
      const row = this.db.all("UPDATE mail_delivery SET state='sending', updated=? WHERE id=(SELECT id FROM mail_delivery WHERE state='queued' AND due<=? ORDER BY due, id LIMIT 1) AND state='queued' RETURNING *", [now, now])[0];
      if (!row) return;
      const finish = (state: DeliveryEntry["state"], reason: string | null) => {
        const at = this.now(), id = String(row.id);
        this.unsettled.set(id, () => this.db.run("UPDATE mail_delivery SET state=?, updated=?, reason=?, payload=CASE WHEN ?='sent' THEN NULL ELSE payload END WHERE id=? AND state='sending'",
          [state, at, reason, state, id]));
        this.settle();
      };
      let started = false;
      let accepted = false;
      try {
        if (now - Number(row.due) > tooLate) {
          finish("failed", "The server missed the delivery time by over 15 minutes. Review the message to reschedule.");
          continue;
        }
        const prepared = this.read(row);
        this.hooks.checkRoute(String(row.account_id), prepared.route);
        await this.hooks.submit(String(row.account_id), prepared, () => { started = true; }, (rejected) => {
          accepted = true;
          // Sending again would reach the others twice: say who is missing instead.
          const names = rejected.slice(0, 3).join(", ") + (rejected.length > 3 ? ` and ${rejected.length - 3} more` : "");
          finish("sent", rejected.length ? `Sent, but the mail server refused ${names}. Check the address and send the message to them again.` : null);
        });
      } catch (e) {
        if (accepted) { this.hooks.unavailable(); continue; }
        // Hat der Mailserver ausdrücklich abgelehnt (Postfach voll, Adresse unbekannt, Passwort falsch), ist nichts
        // ungewiss: der Grund steht an der Nachricht, und sie lässt sich ändern und neu planen.
        const told = e instanceof Error && (e as { notSent?: unknown }).notSent === true && e.message ? e.message : undefined;
        if (told) finish("failed", /Nothing was sent/.test(told) ? told : `Not sent. ${told}`);
        else finish(started ? "uncertain" : "failed", started ? retryWarning : "Not sent. Check the account, connection and message before rescheduling.");
      }
    }
  }
}
