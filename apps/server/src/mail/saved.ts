// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: gespeicherte Suchen (Maßstab Apple Mail: „Intelligente Postfächer“ und „Regeln“, hier eine Sache). Eine Suche
// mit Namen steht in der Leiste; auf Wunsch räumt der Server neue Mail im Posteingang, die dazu passt, gleich weg.
// Steht in `<db>.mail.sqlite` neben den Konten, nie im Workspace. Agenten können keine anlegen.
import { randomUUID } from "node:crypto";
import { MailError, type MailSavedAction, type MailSavedInput, type MailSavedSearch } from "@based/brain/mail";
import type { SqlDatabase, SqlRow } from "@based/sync";
import { parseSearch } from "./search.js";

/** Bei jeder neuen Mail wird jede Suche geprüft; mehr hätte in der Leiste auch keinen Platz. */
export const MAX_SAVED = 30;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS mail_saved (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, q TEXT NOT NULL, account_id TEXT, apply TEXT, created REAL NOT NULL);
CREATE TRIGGER IF NOT EXISTS mail_saved_forget AFTER DELETE ON mail_accounts BEGIN DELETE FROM mail_saved WHERE account_id = OLD.id; END;
`;

export class MailSaved {
  constructor(private readonly db: SqlDatabase, private readonly now: () => number) { db.exec(SCHEMA); }

  private static row(r: SqlRow): MailSavedSearch {
    return {
      id: String(r.id), name: String(r.name), q: String(r.q), ...(r.account_id ? { accountId: String(r.account_id) } : {}),
      ...(r.apply ? { apply: JSON.parse(String(r.apply)) as MailSavedAction } : {}),
    };
  }
  list(): MailSavedSearch[] { return this.db.all("SELECT * FROM mail_saved ORDER BY created, id").map(MailSaved.row); }
  get(id: string): MailSavedSearch | undefined {
    const r = this.db.all("SELECT * FROM mail_saved WHERE id = ?", [id])[0];
    return r && MailSaved.row(r);
  }

  /** Anlegen (ohne `id`) oder ersetzen. Eine unbekannte `id` legt neu an: so holt „Undo“ eine gelöschte Suche zurück. */
  save(input: MailSavedInput): MailSavedSearch {
    const q = input.q.trim(), name = input.name.trim() || q;
    if (!parseSearch(q).length) throw new MailError("Enter something to search for.", 400);
    // Ein Pfad gilt nur in seinem Konto; eine Rolle („archive“) kennt jedes.
    const to = input.apply?.to?.trim();
    const apply: MailSavedAction = { ...(to ? { to } : {}), ...(input.apply?.read ? { read: true } : {}), ...(input.apply?.flag ? { flag: true } : {}) };
    const old = input.id ? this.get(input.id) : undefined, id = input.id ?? randomUUID();
    if (!old && this.list().length >= MAX_SAVED) throw new MailError(`You can save up to ${MAX_SAVED} searches. Delete one first.`, 409);
    this.db.run(`INSERT INTO mail_saved(id, name, q, account_id, apply, created) VALUES(?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, q = excluded.q, account_id = excluded.account_id, apply = excluded.apply`,
      [id, name, q, input.accountId ?? null, Object.keys(apply).length ? JSON.stringify(apply) : null, this.now()]);
    return this.get(id)!;
  }
  remove(id: string) { this.db.run("DELETE FROM mail_saved WHERE id = ?", [id]); }

  /** Ein eigener Ordner heißt jetzt anders oder ist weg (`to` fehlt): Suchen, die dorthin räumen, ziehen mit oder lassen die Mail liegen. */
  retarget(accountId: string, from: string, to?: string) {
    for (const s of this.list()) if (s.accountId === accountId && s.apply?.to === from) this.save({ ...s, apply: { ...s.apply, to } });
  }
}
