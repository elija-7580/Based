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
    db.exec("CREATE TABLE IF NOT EXISTS server_run_owners (id TEXT PRIMARY KEY, started INTEGER NOT NULL)");
    db.run("DELETE FROM server_run_owners WHERE started < ?", [now() - KEEP_MS]);
    this.earlier = new Set(db.all("SELECT id FROM server_run_owners").map((row) => String(row.id)));
    db.run("INSERT INTO server_run_owners VALUES (?, ?)", [this.owner, now()]);
  }

  /** Lief unter dieser Kennung ein früherer Start dieses Servers? */
  readonly dead = (owner: string): boolean => this.earlier.has(owner);
}
