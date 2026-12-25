// BSD-152: die kleinste SQLite-Schnittstelle, die der lokale Speicher braucht. Synchron, weil der Store
// synchron schreibt (wie in Swift). Im Browser läuft das deshalb in einem Worker (SQLite-WASM + OPFS),
// in Node/Tests über node:sqlite, später in Tauri/Capacitor über natives SQLite.

export type SqlValue = string | number | bigint | null | Uint8Array;
export type SqlRow = Record<string, SqlValue>;

export interface SqlDatabase {
  /** Eine oder mehrere Anweisungen ohne Parameter. */
  exec(sql: string): void;
  run(sql: string, params?: SqlValue[]): void;
  all(sql: string, params?: SqlValue[]): SqlRow[];
  /**
   * ADR 0017 A1: Zeilen einzeln durchreichen statt alle auf einmal zu sammeln (Laden großer Workspaces ohne
   * Speicherspitze). Optional; ohne nimmt der Aufrufer `all`. Während des Durchlaufs nicht in dieselbe Datenbank schreiben.
   */
  each?(sql: string, params: SqlValue[], row: (r: SqlRow) => void): void;
  /**
   * Konsistente Kopie vor einer Migration (`<datei>.bak-v<version>`), ältere Sicherungen entfernen.
   * Gibt den Namen der Sicherung zurück; `undefined` = nichts zu sichern (z. B. In-Memory).
   */
  backup?(version: number): string | undefined;
  /**
   * `backup` ist fertig, wenn es zurückkehrt (Datei auf der Platte). Im Browser (OPFS) wird die Kopie nicht
   * abgewartet; die Umstellung auf Property-Records (BSD-30) verlässt sich dort auf die Kopie der Datenbank-Records
   * in der Datei selbst (`property_migration_backup`).
   */
  backupIsComplete?: boolean;
  /** Niemand sonst kann in diese Datenbank schreiben (Browser: die Zugriffe auf die OPFS-Datei gehören diesem Worker). */
  exclusive?: boolean;
  close(): void;
}

export const first = (db: SqlDatabase, sql: string, params?: SqlValue[]): SqlRow | undefined => db.all(sql, params)[0];

export function asInt(v: SqlValue | undefined): number {
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "number") return v;
  if (typeof v === "string") return Number.parseInt(v, 10) || 0;
  return 0;
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** BLOB- oder TEXT-Spalte als Text (Swift schreibt JSON und Meta-Werte als BLOB). */
export function asText(v: SqlValue | undefined): string | undefined {
  if (v == null) return undefined;
  if (typeof v === "string") return v;
  if (v instanceof Uint8Array) return decoder.decode(v);
  return String(v);
}

export const utf8 = (s: string): Uint8Array => encoder.encode(s);
