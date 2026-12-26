// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „KI überall“ (Elijá, 11.12.2026): die Drive-Werkzeuge der App, die Bytes brauchen – `drive_read` und
// `drive_write_text` (@based/brain/drive). Die Bytes kommen aus dem Dateispeicher dieses Geräts; PDF-Text liest pdf.js
// (derselbe Chunk wie die Anzeige). Auflisten, Ordner, Verschieben, Papierkorb laufen über die Werkzeug-Schicht.
import { decodeTextBytes, driveIndex, driveTrashed, previewKind, splitExtension, type AssetRef, type DriveFile, type DriveSnapshot } from "@based/core";
import { driveToolHost, textMime, type DriveSource, type DriveText } from "@based/brain/drive";
import type { ToolHost } from "@based/brain";
import type { StoreClient } from "../worker/client.js";
import { loadFile } from "./files.js";
import { pdfjs } from "./pdfjs.js";

/** Textdateien über dieser Größe werden nicht ganz geladen (der Anfang reicht für `drive_read` in Teilen nicht aus). */
const TEXT_MAX_BYTES = 8 * 1024 * 1024;

const NO_TEXT: Record<string, string> = {
  image: "it is an image.", audio: "it is an audio file.", video: "it is a video.",
  none: "this kind of file has no readable text here (Office documents and archives are not read yet).",
};

/** Text der Seiten `fromPage` … (höchstens `maxPages`) eines PDFs; Zeilenumbrüche, wo pdf.js ein Zeilenende meldet. */
export async function pdfText(bytes: ArrayBuffer, fromPage: number, maxPages: number): Promise<{ pages: string[]; pageCount: number }> {
  const { getDocument } = await pdfjs();
  // Kopie: pdf.js übergibt den Puffer an seinen Worker, das Original wäre danach leer.
  const doc = await getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
  try {
    const pages: string[] = [];
    for (let n = fromPage; n <= doc.numPages && pages.length < maxPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      let text = "";
      for (const item of content.items) {
        if (!("str" in item)) continue;
        text += item.str + (item.hasEOL ? "\n" : "");
      }
      pages.push(text.replace(/[ \t]+\n/g, "\n").trim());
    }
    return { pages, pageCount: doc.numPages };
  } finally {
    void doc.destroy();
  }
}

export function driveSource(client: StoreClient): DriveSource {
  return {
    // The worker acknowledges writes before the UI receives its next Drive event.
    // Read its current index for each tool call, including moves and trash changes.
    snapshot: (): Promise<DriveSnapshot> => client.driveSnapshot(),
    async text(file: DriveFile, o): Promise<DriveText> {
      const named = splitExtension(file.name)[1] ? file.name : file.asset.name;
      const kind = previewKind(named, file.asset.mime);
      if (kind !== "pdf" && kind !== "text" && kind !== "csv") return { kind: "none", reason: NO_TEXT[kind] ?? NO_TEXT.none! };
      if (kind !== "pdf" && (file.asset.size ?? 0) > TEXT_MAX_BYTES) return { kind: "none", reason: "the file is larger than 8 MB." };
      const loaded = await loadFile(client, file);
      if (!loaded.ok) return { kind: "none", reason: loaded.message };
      if (kind === "pdf") return { kind: "pdf", ...(await pdfText(loaded.bytes, o.fromPage, o.maxPages)) };
      const decoded = decodeTextBytes(new Uint8Array(loaded.bytes));
      return decoded ? { kind: "text", text: decoded.text } : { kind: "none", reason: "it is not a text file (binary content)." };
    },
    async writeText(o): Promise<DriveFile> {
      const bytes = new TextEncoder().encode(o.content);
      const info = await client.assetPut(o.name, bytes.buffer as ArrayBuffer, o.mime);
      const asset: AssetRef = { id: info.id, name: info.name, size: info.size, ...(info.mime ? { mime: info.mime } : { mime: o.mime }) };
      if (o.id) return client.drive<DriveFile>({ op: "replaceContent", id: o.id, asset });
      return client.drive<DriveFile>({ op: "addFile", asset, ...(o.folderID ? { folderID: o.folderID } : {}) });
    },
  };
}

/**
 * Codex-Review F18: Textdatei in Drive bearbeiten (neuer Inhalt, gleiche Datei). `file` ist der Stand, auf dem der
 * Entwurf beruht. Hat die Datei inzwischen einen anderen Inhalt oder gibt es sie nicht mehr, wird nichts überschrieben:
 * der Entwurf kommt als eigene Datei daneben (`copy: true`).
 */
export async function saveDriveText(client: StoreClient, file: DriveFile, content: string): Promise<{ file: DriveFile; copy: boolean }> {
  const mime = textMime(file.name);
  const put = async (name: string): Promise<AssetRef> => {
    const info = await client.assetPut(name, new TextEncoder().encode(content).buffer as ArrayBuffer, mime);
    return { id: info.id, name: info.name, size: info.size, mime: info.mime || mime };
  };
  const saved = await client.drive<DriveFile | undefined>({ op: "replaceContent", id: file.id, base: file.asset.id, asset: await put(file.asset.name || file.name) });
  if (saved) return { file: saved, copy: false };
  const [name, ext] = splitExtension(file.name);
  const asset = await put(`${name} (your edit)${ext}`);
  const add = (folderID?: string) => client.drive<DriveFile>({ op: "addFile", asset, ...(folderID ? { folderID } : {}) });
  const folderID = file.folderID;
  if (!folderID) return { file: await add(), copy: true };
  try { return { file: await add(folderID), copy: true }; }
  catch (e) {
    // Nur wenn der Ordner wirklich weg ist: dann oben in My Drive. Nach jedem anderen Fehler kann die Kopie schon da sein.
    const ix = driveIndex(await client.driveSnapshot()), folder = ix.byID.get(folderID);
    if (folder?.kind === "folder" && !driveTrashed(ix, folder)) throw e;
    return { file: await add(), copy: true };
  }
}

let host: ToolHost | undefined;
/** Die Drive-Werkzeuge des Chats (eine Instanz je App). */
export function driveTools(client: StoreClient): ToolHost {
  return (host ??= driveToolHost(driveSource(client)));
}
