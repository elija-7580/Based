// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Den Test-Workspace als Based-Archiv für die Web-App (`.based.zip`, packages/core/src/interop/archive.ts). Die App
// liest ein Archiv ganz in den Speicher; deshalb kommen für Bilder nur die Dateien der gewünschten Seiten mit, und bei einem sehr
// großen Workspace auch nur deren Inhalt. Struktur, Datenbanken, Zeilen und Ansichten sind immer vollständig.
import { ARCHIVE_VERSION, PACKAGE_RECORDS, archiveAssetRefs, archiveEntryPath, archiveHeaderLine, archiveRecordLine, compareArchiveRecords, isSkeletonBlock, writeZip,
  type WireRecord, type WorkspaceStore } from "@based/core";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const MAX_RECORD_BYTES = 350 * 1024 ** 2;
const MAX_ASSET_BYTES = 600 * 1024 ** 2;

/** Alles, was auf einer dieser Seiten zu sehen ist: ihr Inhalt, darin liegende Seiten als Titel, Zeilen ihrer Datenbanken. */
export function visibleBlocks(store: WorkspaceStore, pages: readonly string[]): Set<string> {
  const out = new Set<string>();
  const add = (id: string, open: boolean) => {
    const b = store.blocks.get(id);
    if (!b || (out.has(id) && !open)) return;
    out.add(id);
    const db = b.props?.databaseID;
    if (db !== undefined) for (const row of store.children("d:" + db)) out.add(row);
    if (b.type === "page" && !open) return;
    for (const child of store.children("b:" + id)) add(child, false);
  };
  for (const id of pages) add(id, true);
  return out;
}

export interface ViewArchive { zip: Uint8Array; records: number; assets: number; missing: number; /** Inhalt nur der gewünschten Seiten. */ partial: boolean; skippedAssets: number; /** Prüfsumme des Inhalts (ohne Zeitstempel). */ print: string }

export function viewArchive(store: WorkspaceStore, pages: readonly string[], assetsDir: string, limits: { recordBytes?: number; assetBytes?: number; allAssets?: boolean } = {}): ViewArchive {
  const visible = visibleBlocks(store, pages);
  const all = store.exportRecords().sort(compareArchiveRecords);
  const enc = new TextEncoder();
  const encode = (records: WireRecord[], max: number): Uint8Array[] | undefined => {
    const lines: Uint8Array[] = [];
    let size = 0;
    for (const r of records) {
      const line = enc.encode(archiveRecordLine(r));
      size += line.length;
      if (size > max) return undefined;
      lines.push(line);
    }
    return lines;
  };
  let records = all;
  let lines = encode(records, limits.recordBytes ?? MAX_RECORD_BYTES);
  const partial = lines === undefined;
  if (lines === undefined) {
    records = all.filter((r) => r.kind !== "block" || visible.has(r.data.id) || isSkeletonBlock(r.data));
    lines = encode(records, Infinity)!;
  }
  // Erst die Dateien der gewünschten Seiten; Icons der übrigen Seiten nur, solange Platz ist.
  const shown = archiveAssetRefs(records.filter((r) => r.kind === "block" && visible.has(r.data.id)));
  const icons = archiveAssetRefs(records.filter((r) => r.kind === "block" && r.data.type === "page").map((r) => ({ kind: "block", data: { props: { icon: (r.data as { props?: { icon?: unknown } }).props?.icon } } }) as unknown as WireRecord));
  const entries: { path: string; data: Uint8Array; compress: false }[] = [];
  const seen = new Set<string>();
  let budget = limits.assetBytes ?? MAX_ASSET_BYTES, missing = 0, skippedAssets = 0;
  for (const ref of [...shown, ...icons, ...(limits.allAssets ? archiveAssetRefs(records) : [])]) {
    if (seen.has(ref.id)) continue;
    seen.add(ref.id);
    if ((ref.size ?? 0) > budget) { skippedAssets += 1; continue; }
    try {
      const data = new Uint8Array(readFileSync(join(assetsDir, ref.id)));
      budget -= data.length;
      entries.push({ path: archiveEntryPath(ref), data, compress: false });
    } catch { missing += 1; }
  }
  const print = createHash("sha256");
  for (const l of lines) print.update(l);
  for (const e of entries) print.update(e.path);
  const head = enc.encode(archiveHeaderLine(records.length, store.workspace.name, ARCHIVE_VERSION, entries.length, new Date()));
  const text = new Uint8Array(lines.reduce((n, l) => n + l.length, head.length));
  text.set(head);
  let at = head.length;
  for (const l of lines) { text.set(l, at); at += l.length; }
  return { zip: writeZip([{ path: PACKAGE_RECORDS, data: text, compress: false }, ...entries]), records: records.length, assets: entries.length, missing, partial, skippedAssets, print: print.digest("hex") };
}
