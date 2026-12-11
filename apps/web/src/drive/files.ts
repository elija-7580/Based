// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Drive: Bytes einer Datei aus dem Dateispeicher (lokal oder vom Sync-Server) und „Download“. Der MIME-Typ einer
// Blob-URL kommt aus den ersten Bytes (safeBlobType), nie aus dem Namen – eine als Bild getarnte HTML-Datei wird so
// nicht ausgeführt.
import type { DriveFile } from "@based/core";
import { safeBlobType } from "@based/sync";
import { assetNotice } from "../assetBridge.js";
import type { StoreClient } from "../worker/client.js";

export type FileBytes = { ok: true; bytes: ArrayBuffer } | { ok: false; code: string; message: string };

/** Bytes laden; bei einem Fehler der Satz, den auch Seiten für fehlende Dateien zeigen. */
export async function loadFile(client: StoreClient, file: DriveFile): Promise<FileBytes> {
  try {
    const r = await client.assetGet(file.asset.id);
    return r.ok ? r : { ok: false, code: r.code, message: assetNotice(r.code) };
  } catch (e) {
    return { ok: false, code: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

export const sniffedBlob = (bytes: ArrayBuffer): Blob => new Blob([bytes], { type: safeBlobType(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 16))) });

/** Name für den Download: der heutige Name, mit der Endung der hochgeladenen Datei, falls sie beim Umbenennen verloren ging. */
export function downloadName(file: DriveFile): string {
  const ext = (n: string) => { const i = n.lastIndexOf("."); return i > 0 && n.length - i <= 12 ? n.slice(i) : ""; };
  return ext(file.name) ? file.name : file.name + ext(file.asset.name);
}

/** Datei über einen unsichtbaren Link speichern (wie die Exporte). Wirft mit dem Hinweis, wenn die Bytes fehlen. */
export async function downloadFile(client: StoreClient, file: DriveFile, known?: ArrayBuffer): Promise<void> {
  let bytes = known;
  if (!bytes) {
    const r = await loadFile(client, file);
    if (!r.ok) throw new Error(r.message);
    bytes = r.bytes;
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = downloadName(file);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
