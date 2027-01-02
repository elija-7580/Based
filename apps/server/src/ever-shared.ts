// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Did anybody but the owner ever have access to this workspace: another account, a guest, or a link that may change
// something? Kept once true, since a removed guest leaves text behind. Local to this server.
import type { SqlDatabase } from "@based/sync";
import type { ShareState } from "./share.js";

/** What the log of an earlier version still tells about accounts and guests that are gone. */
const JOINED = ["member_joined", "share_invite_accepted"] as const;

const mayChange = ({ kind, role }: ShareState["links"][number]): boolean => kind === "access" && role !== "view";

export class EverShared {
  private known = false;

  constructor(private readonly db: SqlDatabase, private readonly state: () => Pick<ShareState, "users" | "links">) {
    db.exec("CREATE TABLE IF NOT EXISTS server_ever_shared (id INTEGER PRIMARY KEY CHECK (id = 1))");
  }

  /** Also called after every change to accounts, guests and links, so that access given for a moment counts. */
  check(): boolean {
    if (this.known) return true;
    const marked = this.db.all("SELECT 1 FROM server_ever_shared").length > 0;
    if (!marked && !this.others()) return false;
    // A change that is taken back takes the mark with it: only what is stored is remembered.
    if (marked) this.known = true;
    else this.db.run("INSERT OR IGNORE INTO server_ever_shared(id) VALUES (1)");
    return true;
  }

  private others(): boolean {
    const { users, links } = this.state();
    return users.length > 0 || links.some(mayChange) || this.has("member_accounts")
      || this.has("audit_log", `WHERE action IN (${JOINED.map(() => "?").join(", ")})`, JOINED);
  }

  private has(table: string, where = "", values: readonly string[] = []): boolean {
    return this.db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [table]).length > 0
      && this.db.all(`SELECT 1 FROM ${table} ${where} LIMIT 1`, [...values]).length > 0;
  }
}
