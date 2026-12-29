// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme 22. 12. 2026: Starb der Server hart (Absturz, kill -9, Stromausfall), standen seine Läufe nach dem Neustart
// noch bis zu fünf Minuten als „Working“ da, weil die Lease des toten Prozesses erst ablaufen musste. Der Server merkt
// sich deshalb lokal (nicht im Workspace, nicht synchronisiert), unter welchen Kennungen er früher lief. Eine Lease
// mit einer solchen Kennung gehört sicher keinem lebenden Prozess mehr und wird sofort übernommen. Leases anderer
// Server oder Geräte, die denselben Workspace synchronisieren, stehen nicht in dieser Tabelle und bleiben unberührt.
import { randomUUID } from "node:crypto";
import type { SqlDatabase } from "@based/sync";

/** Länger als jede Lease (5 min): danach ist eine alte Kennung ohnehin abgelaufen. */
const KEEP_MS = 24 * 3600_000;

export class RunOwners {
  /** Kennung dieses Prozesses für Leases an Läufen und Aufträgen. */
  readonly owner = "server:" + randomUUID();
  private readonly earlier: ReadonlySet<string>;

  constructor(db: SqlDatabase, now: () => number = Date.now) {
    let earlier: string[] = [];
    try {
      db.exec("CREATE TABLE IF NOT EXISTS server_run_owners (id TEXT PRIMARY KEY, started INTEGER NOT NULL)");
      // Auch den letzten Start vor dem Zeitfenster behalten: der Prozess kann bis zum ersten Start im Fenster
      // gelaufen sein. Nach zwei schnellen Neustarts ist seine Lease noch frisch, sein Start aber womöglich Tage her.
      const at = now(), cutoff = at - KEEP_MS;
      const rows = db.all("SELECT id, started FROM server_run_owners ORDER BY rowid DESC");
      const previous = rows.find(row => Number(row.started) < cutoff);
      earlier = rows.filter(row => row === previous || Number(row.started) >= cutoff).map(row => String(row.id));
      if (previous) db.run("DELETE FROM server_run_owners WHERE started < ? AND id <> ?", [cutoff, String(previous.id)]);
      db.run("INSERT INTO server_run_owners VALUES (?, ?)", [this.owner, at]);
    } catch {
      // Platte voll oder schreibgeschützt: der Server startet trotzdem zum Lesen. Nach einem Absturz laufen die Leases
      // dieses Starts dann einfach ab (5 min), statt sofort übernommen zu werden.
    }
    this.earlier = new Set(earlier);
  }

  /** Lief unter dieser Kennung ein früherer Start dieses Servers? */
  readonly dead = (owner: string): boolean => this.earlier.has(owner);
}
