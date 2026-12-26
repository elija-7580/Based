// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { closeSync, openSync, readSync } from "node:fs";

function readRange(path: string, offset: number, length: number): Uint8Array {
  const buf = Buffer.alloc(length);
  const fd = openSync(path, "r");
  try { return buf.subarray(0, readSync(fd, buf, 0, length, offset)); } finally { closeSync(fd); }
}

/** Datei auf der Platte, erst beim Lesen geladen: ein großer Export liegt nie ganz im Speicher. */
export const onDisk = (path: string, size: number) => ({ size, read: (offset: number, length: number) => readRange(path, offset, length) });
