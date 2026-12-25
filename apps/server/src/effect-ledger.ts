// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash } from "node:crypto";
import type { SqlDatabase } from "@based/sync";

// Never persist recipients, message content or raw credentials in this journal.
function fingerprint(tool: string, args: unknown) {
  const canonical = JSON.stringify([tool, args], (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((key) => [key, v[key]]))
      : v);
  return createHash("sha256").update(canonical).digest("hex");
}

export class EffectLedger {
  constructor(private readonly db: SqlDatabase, private readonly now = Date.now) {
    db.exec(`CREATE TABLE IF NOT EXISTS server_effects (
      id TEXT PRIMARY KEY, device TEXT, tool TEXT NOT NULL, digest TEXT NOT NULL,
      requested INTEGER NOT NULL, state TEXT NOT NULL, changed INTEGER NOT NULL
    )`);
  }

  /** Einmalige ausgehende Anfrage ohne Wiederholung nach einem Absturz. Keine Rohdaten. */
  beginOnce(id: string, tool: string): boolean {
    const at = this.now();
    return this.db.all(`INSERT INTO server_effects VALUES (?, NULL, ?, ?, ?, 'running', ?)
      ON CONFLICT(id) DO NOTHING RETURNING id`, [id, tool, fingerprint(tool, id), at, at]).length === 1;
  }

  /** Release a one-shot reservation only when the provider definitively rejected the write. */
  rejectedOnce(id: string, tool: string) {
    this.db.run("DELETE FROM server_effects WHERE id=? AND tool=? AND digest=? AND state='running'", [id, tool, fingerprint(tool, id)]);
  }

  record(id: string, device: string | undefined, tool: string, args: unknown) {
    const at = this.now();
    this.db.run("INSERT INTO server_effects VALUES (?, ?, ?, ?, ?, 'pending', ?)", [id, device ?? null, tool, fingerprint(tool, args), at, at]);
  }

  /** App-Zugang, über den die Anfrage kam. */
  device(id: string): string | undefined {
    const r = this.db.all("SELECT device FROM server_effects WHERE id=?", [id])[0];
    return r?.device == null ? undefined : String(r.device);
  }

  // This conditional UPDATE is the single winner, including across restarts or competing processes.
  claim(id: string, tool: string, args: unknown): boolean {
    const at = this.now();
    return this.db.all(`UPDATE server_effects SET state='running', changed=?
      WHERE id=? AND tool=? AND digest=? AND state='pending' AND requested BETWEEN ? AND ?
      AND (device IS NULL OR EXISTS (SELECT 1 FROM owner_devices WHERE owner_devices.id=server_effects.device))
      RETURNING id`, [at, id, tool, fingerprint(tool, args), at - 86400000, at]).length === 1;
  }

  revokeCommands(device: string, keep: ReadonlySet<string>) {
    const revoked: string[] = [];
    for (const row of this.db.all("SELECT id, tool FROM server_effects WHERE device=? AND state='pending'", [device])) {
      if (keep.has(String(row.tool))) continue;
      this.cancel(String(row.id));
      revoked.push(String(row.id));
    }
    return revoked;
  }

  cancel(id: string) {
    this.db.run("UPDATE server_effects SET state='cancelled', changed=? WHERE id=? AND state='pending'", [this.now(), id]);
  }

  finish(id: string, result: "done" | "uncertain") {
    this.db.run("UPDATE server_effects SET state=?, changed=? WHERE id=? AND state='running'", [result, this.now(), id]);
  }
}
