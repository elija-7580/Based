// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Text der Drive-Dateien für die Suche im Inhalt: PDFs seitenweise (dieselbe Auslese wie für Chat und Agenten,
// aiTools.ts), Text und CSV als eine Seite. Gemerkt je Inhalt (Asset-ID = SHA-256 der Bytes, ändert sich also nie)
// für die Dauer der Sitzung; nichts wird gespeichert oder verschickt.
import { previewKind, splitExtension, type DriveFile } from "@based/core";
import type { StoreClient } from "../worker/client.js";
import { pdfText } from "./aiTools.js";
import { loadFile } from "./files.js";

export interface FileText { pages: string[]; paged: boolean }

/** Mehr Seiten eines PDFs liest die Suche nicht. */
export const CONTENT_MAX_PAGES = 300;
/** Größere Textdateien werden nur bis hierher durchsucht. */
export const CONTENT_MAX_TEXT_BYTES = 2 * 1024 * 1024;

const cache = new Map<string, Promise<FileText | undefined>>();

/** Kann diese Datei im Inhalt durchsucht werden? */
export function searchableKind(file: DriveFile): "pdf" | "text" | undefined {
  const named = splitExtension(file.name)[1] ? file.name : file.asset.name;
  const kind = previewKind(named, file.asset.mime);
  return kind === "pdf" ? "pdf" : kind === "text" || kind === "csv" ? "text" : undefined;
}

/** Text einer Datei; `undefined`, wenn sie keinen lesbaren Text hat oder (noch) nicht auf diesem Gerät liegt. */
export function fileText(client: StoreClient, file: DriveFile): Promise<FileText | undefined> {
  const kind = searchableKind(file);
  if (!kind) return Promise.resolve(undefined);
  const key = file.asset.id;
  let p = cache.get(key);
  if (!p) {
    p = (async (): Promise<FileText | undefined> => {
      const loaded = await loadFile(client, file);
      if (!loaded.ok) throw new Error(loaded.message);
      if (kind === "pdf") return { pages: (await pdfText(loaded.bytes, 1, CONTENT_MAX_PAGES)).pages, paged: true };
      return { pages: [new TextDecoder().decode(new Uint8Array(loaded.bytes, 0, Math.min(loaded.bytes.byteLength, CONTENT_MAX_TEXT_BYTES)))], paged: false };
    })();
    cache.set(key, p);
    // Fehlt die Datei noch oder ist das PDF kaputt: beim nächsten Suchen neu versuchen.
    p.catch(() => cache.delete(key));
  }
  return p.catch(() => undefined);
}
