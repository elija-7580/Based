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

/** So lange darf ein anderer Server desselben Workspaces eine Zustimmung ausführen, die hier niemand angefragt hat. */
export const OTHER_SERVER_MS = 60_000;

export class EffectLedger {
  /** Zustimmungen ohne Eintrag hier: wann sie zuerst zu sehen waren. */
  private readonly unknown = new Map<string, number>();

  constructor(private readonly db: SqlDatabase, private readonly now = Date.now, readonly otherServerMs = OTHER_SERVER_MS) {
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

  isDone(id: string): boolean {
    return this.db.all("SELECT 1 FROM server_effects WHERE id=? AND state='done'", [id]).length === 1;
  }

  /** Release a one-shot reservation only when the provider definitively rejected the write. */
  rejectedOnce(id: string, tool: string) {
    this.db.run("DELETE FROM server_effects WHERE id=? AND tool=? AND digest=? AND state='running'", [id, tool, fingerprint(tool, id)]);
  }

  /**
   * Eine Anfrage mit Kennung (once.ts): nur `new` darf ausgeführt werden. `running` und `uncertain`: begonnen, Ausgang
   * unbekannt; `other`: dieselbe Kennung mit anderem Inhalt. `again`: eine begonnene (oder jede) darf noch einmal laufen.
   */
  beginRequest(id: string, tool: string, args: unknown, again?: "begun" | "any"): "new" | "running" | "done" | "uncertain" | "other" {
    const at = this.now(), digest = fingerprint(tool, args);
    if (this.db.all(`INSERT INTO server_effects VALUES (?, NULL, ?, ?, ?, 'running', ?)
      ON CONFLICT(id) DO NOTHING RETURNING id`, [id, tool, digest, at, at]).length) return "new";
    const row = this.db.all("SELECT digest, state FROM server_effects WHERE id=?", [id])[0];
    if (row?.digest !== digest) return "other";
    if (row.state === "done" && again !== "any") return "done";
    if (again) { this.db.run("UPDATE server_effects SET state='running', changed=? WHERE id=?", [at, id]); return "new"; }
    return row.state === "running" ? "running" : "uncertain";
  }

  /** Sicher nichts geschehen: dieselbe Kennung darf es noch einmal versuchen. */
  releaseRequest(id: string) {
    this.db.run("DELETE FROM server_effects WHERE id=? AND state='running'", [id]);
  }

  /** Anfragen mit Kennung, nach denen niemand mehr fragt (so lange wie erledigte Zustellungen, mail/delivery.ts). */
  pruneRequests(prefix: string, days = 366) {
    this.db.run("DELETE FROM server_effects WHERE substr(id, 1, ?)=? AND requested<=?", [prefix.length, prefix, this.now() - days * 86_400_000]);
  }

  record(id: string, device: string | undefined, tool: string, args: unknown) {
    const at = this.now();
    this.db.run("INSERT INTO server_effects VALUES (?, ?, ?, ?, ?, 'pending', ?)", [id, device ?? null, tool, fingerprint(tool, args), at, at]);
  }

  /**
   * Hat vermutlich ein anderer Server gefragt? Zwei eigene Server am selben Workspace sehen beide die Zustimmung, aber
   * nur einer kennt die Anfrage. Der andere wartet erst; meldet sich niemand, gilt sie als ungültig.
   */
  askedElsewhere(id: string): boolean {
    if (this.db.all("SELECT 1 FROM server_effects WHERE id=?", [id]).length) { this.unknown.delete(id); return false; }
    const at = Date.now(), since = this.unknown.get(id) ?? at;
    if (this.unknown.size > 1000) this.unknown.clear();
    this.unknown.set(id, since);
    return at - since < this.otherServerMs;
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
