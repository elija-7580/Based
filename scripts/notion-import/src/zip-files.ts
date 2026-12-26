// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Export-ZIPs von der Platte lesen, ohne sie in den Speicher zu holen. Notion packt große Exporte doppelt: ein äußeres
// ZIP mit „…-Part-1.zip“ darin. Ein solcher Teil wird als Bereich der äußeren Datei gelesen; ist er zusätzlich gepackt,
// wird er einmal in den Ausgabeordner entpackt (sonst läge er ganz im Speicher).
import { ZipError, isExportArchive, readZipEntries, subSource, zipEntryStart, type ByteSource } from "@based/core";
import { closeSync, createReadStream, createWriteStream, existsSync, fstatSync, mkdirSync, openSync, readSync, renameSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createInflateRaw } from "node:zlib";

export interface OpenFile extends ByteSource { path: string; close(): void }

/** Datei als Quelle: jede Anfrage liest genau ihren Bereich. */
export function fileSource(path: string): OpenFile {
  const fd = openSync(path, "r");
  const size = fstatSync(fd).size;
  return {
    path, size,
    read(offset, length) {
      if (offset < 0 || length < 0 || offset + length > size) throw new RangeError("read past end");
      const out = new Uint8Array(length);
      for (let at = 0; at < length;) {
        const n = readSync(fd, out, at, Math.min(length - at, 1 << 30), offset + at);
        if (n <= 0) throw new RangeError("read past end");
        at += n;
      }
      return out;
    },
    close: () => closeSync(fd),
  };
}

type Entry = ReturnType<typeof readZipEntries>[number];
const junk = (p: string) => p.endsWith("/") || p.startsWith("__MACOSX/") || p.endsWith(".DS_Store");
const nested = (e: Entry) => /\.zip$/i.test(e.path) && !junk(e.path) && isExportArchive(e.path);

export interface ExportFiles {
  sources: ByteSource[];
  /** So viele Bytes braucht das Entpacken gepackter Teile auf der Platte. */
  unpackBytes: number;
  close(): void;
}

/** Bytes, die `openExportFiles` für gepackte Teile schreiben wird. */
export function packedPartBytes(paths: readonly string[], partsDir: string): number {
  let sum = 0;
  for (const p of paths) {
    const f = fileSource(p);
    try {
      readZipEntries(f).filter((e) => nested(e) && e.method !== 0).forEach((e, i) => { if (!existsSync(partPath(partsDir, p, i))) sum += e.uncompressedSize; });
    } finally { f.close(); }
  }
  return sum;
}
const partPath = (dir: string, outer: string, i: number) => join(dir, `${basename(outer, ".zip")}-${statSync(outer).size}-${i}.zip`);

export async function openExportFiles(paths: readonly string[], partsDir: string): Promise<ExportFiles> {
  const sources: ByteSource[] = [];
  const open: OpenFile[] = [];
  let unpackBytes = 0;
  const file = (p: string) => { const f = fileSource(p); open.push(f); return f; };
  try {
    for (const p of paths) {
      const outer = file(p);
      const entries = readZipEntries(outer);
      const parts = entries.filter(nested);
      if (parts.length === 0) { sources.push(outer); continue; }
      if (entries.some((e) => /\.html?$/i.test(e.path) && !nested(e) && e.path.includes("/"))) throw new ZipError("unsupported", `${basename(p)} mixes pages and inner ZIP files; unpack it once and pass the inner ZIP files`);
      let packed = 0;
      for (const e of parts) {
        const start = zipEntryStart(outer, e);
        if (e.method === 0) { sources.push(subSource(outer, start, e.compressedSize)); continue; }
        if (e.method !== 8) throw new ZipError("unsupported", `compression method ${e.method}`);
        const target = partPath(partsDir, p, packed++);
        if (!existsSync(target) || statSync(target).size !== e.uncompressedSize) {
          mkdirSync(partsDir, { recursive: true });
          await pipeline(createReadStream(p, { start, end: start + e.compressedSize - 1 }), createInflateRaw(), createWriteStream(target + ".tmp"));
          if (statSync(target + ".tmp").size !== e.uncompressedSize) throw new ZipError("corrupt", basename(e.path));
          renameSync(target + ".tmp", target);
          unpackBytes += e.uncompressedSize;
        }
        sources.push(file(target));
      }
    }
  } catch (e) { for (const f of open) f.close(); throw e; }
  return { sources, unpackBytes, close: () => { for (const f of open) f.close(); } };
}
