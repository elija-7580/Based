// Treiber für Node (Tests, CLI, Server-Werkzeuge) über das eingebaute node:sqlite (Node ≥ 22.5).
import type { DatabaseSync as DatabaseSyncType, SQLInputValue } from "node:sqlite";
import { readdirSync, renameSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import type { SqlDatabase, SqlRow, SqlValue } from "../sql.js";

// Über require geladen: Vite/Vitest 2 kennen node:sqlite noch nicht als eingebautes Modul.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

export function openNodeDatabase(path = ":memory:"): SqlDatabase {
  const db: DatabaseSyncType = new DatabaseSync(path);
  // Hält ein anderer Prozess die Datei kurz (Backup, sqlite3 von Hand), warten statt sofort mit „locked“ zu scheitern.
  db.exec("PRAGMA busy_timeout = 5000");
  if (path !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL");
    // Große Schreibwellen (erster Abgleich, Import): mehr Seiten im Speicher, das WAL erst ab 16 statt 4 MB in die Datei
    // zurückschreiben. Jede Transaktion wartet weiter auf die Platte (`synchronous` bleibt FULL). Beides gilt nur für
    // diese Verbindung.
    db.exec("PRAGMA cache_size = -16384; PRAGMA wal_autocheckpoint = 4000");
  }
  const statements = new Map<string, ReturnType<DatabaseSyncType["prepare"]>>();
  const prepare = (sql: string) => {
    let st = statements.get(sql);
    if (!st) {
      st = db.prepare(sql);
      statements.set(sql, st);
    }
    return st;
  };
  return {
    exec: (sql) => db.exec(sql),
    run: (sql, params = []) => void prepare(sql).run(...(params as SQLInputValue[])),
    all: (sql, params = []) => prepare(sql).all(...(params as SQLInputValue[])) as SqlRow[],
    each: (sql, params, row) => {
      for (const r of prepare(sql).iterate(...(params as SQLInputValue[]))) row(r as SqlRow);
    },
    backupIsComplete: true,
    backup(version) {
      if (path === ":memory:") return undefined;
      const target = `${path}.bak-v${version}`;
      // Erst fertig schreiben, dann ersetzen: scheitert die Kopie (Platte voll), bleibt die vorige.
      const part = `${target}.part`;
      rmSync(part, { force: true });
      db.exec(`VACUUM INTO '${part.replaceAll("'", "''")}'`);
      renameSync(part, target);
      const prefix = basename(path) + ".bak-v";
      for (const name of readdirSync(dirname(path))) {
        // Nur eigene: `<datei>.bak-v<zahl>`, keine umbenannte Kopie des Nutzers.
        if (name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)) && name !== basename(target)) rmSync(join(dirname(path), name), { force: true });
      }
      return target;
    },
    close: () => db.close(),
  };
}

export type { SqlValue };
