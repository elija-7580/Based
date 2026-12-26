// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Welche Dateien ein Gast lesen darf (docs/sharing.md, „Files“). Eine Datei heißt nach ihrem SHA-256. Bisher genügte es,
// dass ein lesbarer Record den Hash nennt – wer irgendwo bearbeiten durfte und den Hash einer fremden Datei kannte,
// schrieb ihn in einen eigenen Block und lud die Datei. Jetzt zählt ein Verweis, den ein Gast neu schreibt, erst, wenn
// der Gast die Datei schon lesen durfte oder ihren ganzen Inhalt selbst hochgeladen hat. Der Record wird trotzdem
// angenommen: Ein Gerät schickt ihn oft vor der Datei.
// Verweise aus der Zeit davor und alles, was der Besitzer schreibt, zählen ohne Weiteres.
import { keyOf, type Block, type RecordKeyString, type WireRecord, type WorkspaceStore } from "@based/core";
import { asText, type SqlDatabase } from "@based/sync";
import { assetHashesIn } from "./assets.js";

const isHex = (c: number) => (c >= 48 && c <= 57) || (c >= 97 && c <= 102);

/** Jede Folge aus genau 64 Hex-Zeichen. Sie trifft immer genau eine der Stellen 63, 127, 191 …: nur dort nachsehen. */
function hashesInText(text: string, out: Set<string>) {
  for (let i = 63; i < text.length; i += 64) {
    if (!isHex(text.charCodeAt(i))) continue;
    let from = i, to = i + 1;
    while (from > 0 && i - from < 64 && isHex(text.charCodeAt(from - 1))) from--;
    while (to < text.length && to - from <= 64 && isHex(text.charCodeAt(to))) to++;
    if (to - from === 64) out.add(text.slice(from, to));
  }
}

/** Hashes, die ein Record nennt, auch innerhalb längerer Texte (`based-asset:<hash>` auf einem Board). */
export function namedIn(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof value === "string") {
    if (value.length >= 64) hashesInText(value, out);
  } else if (Array.isArray(value)) for (const x of value) namedIn(x, out);
  else if (typeof value === "object" && value !== null) {
    for (const k of Object.keys(value)) {
      if (k.length >= 64) hashesInText(k, out);
      // Zahlen, Ja/Nein und kurze Texte gleich hier überspringen: das Verzeichnis entsteht aus allen Records.
      const x = (value as Record<string, unknown>)[k];
      if (typeof x === "string" ? x.length >= 64 : typeof x === "object") namedIn(x, out);
    }
  }
  return out;
}

/** Wie viel ein Gast insgesamt hochladen darf: ohne Angabe unbegrenzt (`BASED_GUEST_STORAGE_MB`). */
export const DEFAULT_GUEST_STORAGE_BYTES = 0;

export class SharedAssets {
  /** Hash → Records, die ihn nennen. Entsteht mit der ersten Frage danach (Gast, Aufräumen) und folgt danach dem Store. */
  private byHash: Map<string, Set<RecordKeyString>> | undefined;
  private readonly byKey = new Map<RecordKeyString, Set<string>>();

  constructor(private readonly store: WorkspaceStore, private readonly db: SqlDatabase) {
    // `unproven`: Verweise, die noch nicht zählen. `proofs`: Dateien, deren Inhalt der Gast nachweislich hat(te).
    db.exec("CREATE TABLE IF NOT EXISTS share_asset_unproven (key TEXT NOT NULL, hash TEXT NOT NULL, who TEXT NOT NULL, PRIMARY KEY (key, hash))");
    // (Hinter einem Neustart ohne Gast gibt es das Verzeichnis unten noch nicht; `changed` räumt auch dann auf.)
    db.exec("CREATE TABLE IF NOT EXISTS share_asset_proofs (who TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (who, hash))");
    // `uploads`: was ein Gast seit dem 26.12.2026 selbst hochgeladen oder angefangen hat (`reserve`).
    db.exec("CREATE TABLE IF NOT EXISTS share_asset_uploads (who TEXT NOT NULL, hash TEXT NOT NULL, bytes INTEGER NOT NULL, PRIMARY KEY (who, hash))");
  }

  private index(): Map<string, Set<RecordKeyString>> {
    if (this.byHash) return this.byHash;
    this.byHash = new Map();
    for (const r of this.store.allRecords()) {
      const hashes = r.kind === "workspace" ? undefined : namedIn(r.data);
      if (hashes?.size) this.set(keyOf(r.kind, r.data.id), hashes);
    }
    return this.byHash;
  }

  private set(key: RecordKeyString, hashes: Set<string>) {
    for (const h of this.byKey.get(key) ?? []) {
      if (hashes.has(h)) continue;
      const keys = this.byHash!.get(h);
      keys?.delete(key);
      if (keys?.size === 0) this.byHash!.delete(h);
    }
    if (hashes.size === 0) this.byKey.delete(key);
    else this.byKey.set(key, hashes);
    for (const h of hashes) {
      const keys = this.byHash!.get(h);
      if (keys) keys.add(key);
      else this.byHash!.set(h, new Set([key]));
    }
  }

  /** Nach jeder Änderung am Store. */
  changed(keys: readonly RecordKeyString[]) {
    if (!this.byHash) {
      if (this.db.all("SELECT 1 FROM share_asset_unproven LIMIT 1").length === 0) return;
      this.index(); // steht schon auf dem neuen Stand
      for (const key of keys) for (const { hash } of this.db.all("SELECT hash FROM share_asset_unproven WHERE key = ?", [key])) {
        const h = asText(hash) ?? "";
        if (!this.byKey.get(key)?.has(h)) this.db.run("DELETE FROM share_asset_unproven WHERE key = ? AND hash = ?", [key, h]);
      }
      return;
    }
    for (const key of keys) {
      const r = this.store.record(key);
      const before = this.byKey.get(key);
      const now = r && r.kind !== "workspace" ? namedIn(r.data) : new Set<string>();
      if (!before && now.size === 0) continue;
      this.set(key, now);
      for (const h of before ?? []) if (!now.has(h)) this.db.run("DELETE FROM share_asset_unproven WHERE key = ? AND hash = ?", [key, h]);
    }
  }

  /** Alle Dateien, die irgendein Record nennt: dasselbe wie `referencedAssets`, ohne jedes Mal alle Records zu lesen. */
  referenced(): Set<string> {
    this.index();
    const out = assetHashesIn(this.store.workspace);
    // Nur Records mit einem Hash kommen in Frage; was als Verweis zählt, sagt weiter `assetHashesIn`.
    for (const key of this.byKey.keys()) assetHashesIn(this.store.record(key)?.data, out);
    return out;
  }

  /** Blöcke, die die Datei nennen, auch solche, deren Verweis noch nicht zählt. */
  blocksNaming(hash: string): Block[] {
    return [...(this.index().get(hash) ?? [])].map((k) => this.store.record(k)).flatMap((r) => (r?.kind === "block" ? [r.data] : []));
  }

  /** Records, deren Verweis auf die Datei zählt. */
  records(hash: string): WireRecord[] {
    const keys = this.index().get(hash);
    if (!keys) return [];
    const open = new Set(this.db.all("SELECT key FROM share_asset_unproven WHERE hash = ?", [hash]).map((r) => asText(r.key)));
    return [...keys].filter((k) => !open.has(k)).map((k) => this.store.record(k)).filter((r): r is WireRecord => r !== undefined);
  }

  /** Zählt der Verweis dieses Records noch nicht? Dann gibt auch der Server nichts aus der Datei in den Record. */
  unproven(key: RecordKeyString, hash: string): boolean {
    return this.db.all("SELECT 1 FROM share_asset_unproven WHERE key = ? AND hash = ?", [key, hash]).length > 0;
  }

  /**
   * Platz für eine Datei dieses Gastes vormerken; `false`: mit ihr käme er über `limit` (0 = ohne Grenze). Zählt auch,
   * wenn es die Datei auf dem Server schon gibt: sonst verriete die Grenze, dass es sie gibt. Aufgeräumte Dateien
   * (`here` sagt nein) zählen nicht mehr.
   */
  reserve(who: string, hash: string, bytes: number, limit: number, here: (hash: string) => boolean): boolean {
    const used = () => Number(this.db.all("SELECT COALESCE(SUM(bytes), 0) AS n FROM share_asset_uploads WHERE who = ? AND hash <> ?", [who, hash])[0]!.n);
    if (limit > 0 && used() + bytes > limit) {
      for (const r of this.db.all("SELECT hash FROM share_asset_uploads WHERE who = ?", [who])) { const h = asText(r.hash) ?? ""; if (h !== hash && !here(h)) this.release(who, h); }
      if (used() + bytes > limit) return false;
    }
    this.db.run("INSERT INTO share_asset_uploads(who, hash, bytes) VALUES(?, ?, ?) ON CONFLICT(who, hash) DO UPDATE SET bytes = excluded.bytes WHERE bytes <> excluded.bytes", [who, hash, bytes]);
    return true;
  }
  release(who: string, hash: string) {
    this.db.run("DELETE FROM share_asset_uploads WHERE who = ? AND hash = ?", [who, hash]);
  }

  proven(who: string, hash: string): boolean {
    return this.db.all("SELECT 1 FROM share_asset_proofs WHERE who = ? AND hash = ?", [who, hash]).length > 0;
  }

  /** Der Gast hat den ganzen Inhalt: seine Verweise auf die Datei zählen ab jetzt. */
  prove(who: string, hash: string) {
    this.db.run("INSERT OR IGNORE INTO share_asset_proofs(who, hash) VALUES(?, ?)", [who, hash]);
    this.db.run("DELETE FROM share_asset_unproven WHERE who = ? AND hash = ?", [who, hash]);
  }

  /**
   * Vor dem Push eines Gastes, mit dem Stand davor: neue Verweise vormerken, die (noch) nicht zählen. Was er entfernt
   * und lesen durfte, darf er wieder einsetzen (Undo, Ausschneiden und Einfügen).
   * Danach `settle` aufrufen: Was der Push nicht geschrieben hat (ein neuerer Stand gewann), wird vergessen.
   */
  beforePush(who: string, records: readonly WireRecord[], deletions: readonly RecordKeyString[], mayRead: (hash: string) => boolean): () => void {
    this.index();
    const added: [RecordKeyString, string][] = [];
    const removed = new Set<string>();
    const gone = (key: RecordKeyString, now: ReadonlySet<string>) => {
      for (const h of this.byKey.get(key) ?? []) if (!now.has(h) && !this.unproven(key, h)) removed.add(h);
    };
    for (const r of records) {
      const key = keyOf(r.kind, r.data.id), now = namedIn(r.data), before = this.byKey.get(key);
      gone(key, now);
      for (const h of now) if (!before?.has(h)) added.push([key, h]);
    }
    for (const key of deletions) gone(key, new Set());
    for (const h of removed) this.prove(who, h);
    const open = added.filter(([, h]) => !this.proven(who, h) && !mayRead(h));
    for (const [key, h] of open) this.db.run("INSERT OR REPLACE INTO share_asset_unproven(key, hash, who) VALUES(?, ?, ?)", [key, h, who]);
    return () => {
      for (const [key, h] of open) if (!this.byKey.get(key)?.has(h)) this.db.run("DELETE FROM share_asset_unproven WHERE key = ? AND hash = ?", [key, h]);
    };
  }
}
