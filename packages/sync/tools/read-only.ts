// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einen Workspace lesen, ohne die Datei oder ihren Ordner zu berühren. `openWorkspace` kommt dafür nicht in Frage: es
// migriert, legt Indizes an und stellt auf WAL um. Unlesbare Zeilen werden gemeldet, nie still übergangen.
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { archiveDamage, isArchive, isZip, loadArchive, safeParseRecordOfKind, type PlanWorkspace, type RecordKind, type WireRecord } from "@based/core";
import { decodeStamp } from "../src/persistence.js";
import { PROPERTY_RECORDS_SCHEMA_VERSION } from "../src/migrations.js";
import { asText, type SqlValue } from "../src/sql.js";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const KINDS = new Set<string>(["workspace", "block", "database", "view", "property"]);

const size = (path: string) => (existsSync(path) ? statSync(path).size : 0);
const state = (path: string) => [path, path + "-wal"].map((p) => (existsSync(p) ? `${statSync(p).size}:${statSync(p).mtimeMs}` : "-")).join("|");

function readSqlite(path: string): PlanWorkspace {
  if (size(path + "-journal") > 0) throw new Error(`${path} was not closed cleanly (-journal file). Open and quit Based once, or use a backup copy.`);
  // Noch nicht zurückgeschriebene Änderungen stehen in „-wal“. Sie zu lesen legt Dateien neben der Datenbank an: dann
  // wird eine Kopie gelesen. Ohne „-wal“ genügt `immutable`, das schreibt nirgends etwas.
  const copied = size(path + "-wal") > 0 ? mkdtempSync(join(tmpdir(), "based-plan-")) : undefined;
  try {
    let url = pathToFileURL(path);
    if (copied !== undefined) {
      const before = state(path);
      copyFileSync(path, join(copied, "copy.sqlite"));
      copyFileSync(path + "-wal", join(copied, "copy.sqlite-wal"));
      if (state(path) !== before) throw new Error(`${path} changed while it was being read. Quit Based and try again.`);
      url = pathToFileURL(join(copied, "copy.sqlite"));
    } else url.search = "?mode=ro&immutable=1";
    const db = new DatabaseSync(url, { readOnly: true });
    try {
      const all = (sql: string) => db.prepare(sql).iterate() as Iterable<Record<string, SqlValue>>;
      const tables = new Set([...all("SELECT name FROM sqlite_master WHERE type = 'table'")].map((r) => asText(r.name)));
      if (!tables.has("records")) throw new Error(`${path} is not a Based workspace (no records table).`);
      const version = Number([...all("PRAGMA user_version")][0]?.user_version ?? 0);
      if (version > PROPERTY_RECORDS_SCHEMA_VERSION) throw new Error(`${path} has format v${version}, this version knows up to v${PROPERTY_RECORDS_SCHEMA_VERSION}.`);
      const records: WireRecord[] = [];
      const unreadable: NonNullable<PlanWorkspace["unreadable"]> = [];
      for (const row of all("SELECT kind, id, data FROM records ORDER BY rowid")) {
        const kind = asText(row.kind) ?? "", id = asText(row.id) ?? "";
        const r = decode(kind, row.data);
        if (typeof r === "string") unreadable.push({ kind, id, error: r }); else records.push(r);
      }
      if (tables.has("quarantine")) for (const r of all("SELECT kind, id, reason FROM quarantine")) unreadable.push({ kind: asText(r.kind) ?? "", id: asText(r.id) ?? "", error: "quarantine: " + (asText(r.reason) ?? "") });
      const out: PlanWorkspace = { records, unreadable };
      if (tables.has("changes")) {
        const stamped = [...all("SELECT name FROM pragma_table_info('changes')")].some((r) => asText(r.name) === "deleted_stamp");
        out.deletions = [...all(`SELECT kind, id${stamped ? ", deleted_stamp" : ""} FROM changes WHERE deleted = 1`)].map((r) => {
          const at = decodeStamp(asText(r.deleted_stamp))?.millis;
          return { kind: asText(r.kind) ?? "", id: asText(r.id) ?? "", ...(at !== undefined ? { at } : {}) };
        });
      }
      return out;
    } finally {
      db.close();
    }
  } finally {
    if (copied !== undefined) rmSync(copied, { recursive: true, force: true });
  }
}

function decode(kind: string, raw: SqlValue | undefined): WireRecord | string {
  if (!KINDS.has(kind)) return `unknown record kind ${kind}`;
  try {
    const data = JSON.parse(asText(raw) ?? "") as { stamp?: { millis?: unknown } };
    // Halbe Millisekunden im Stempel (BSD-286) liest auch die App gerundet.
    if (typeof data.stamp?.millis === "number") data.stamp.millis = Math.round(data.stamp.millis);
    const r = safeParseRecordOfKind(kind as RecordKind, data);
    return r.ok ? r.record : r.error.message;
  } catch (e) {
    return String(e);
  }
}

/** `based.sqlite` oder ein Based-Archiv (`.based.zip`). */
export function readWorkspace(file: string): PlanWorkspace {
  const path = resolve(file);
  if (!existsSync(path) || !statSync(path).isFile()) throw new Error(`${path} does not exist.`);
  const head = readFileSync(path).subarray(0, 16);
  if (new TextDecoder().decode(head).startsWith("SQLite format 3")) return readSqlite(path);
  const bytes = new Uint8Array(readFileSync(path));
  if (!isZip(bytes) && !isArchive(bytes)) throw new Error(`${path} is neither a Based workspace nor a Based archive.`);
  const { read } = loadArchive(bytes);
  const damage = archiveDamage(read);
  return { records: read.records, ...(damage ? { unreadable: Array.from({ length: damage.expected - damage.readable }, (_, i) => ({ kind: "archive", id: `line ${i + 1}`, error: "missing or unreadable" })) } : {}) };
}
