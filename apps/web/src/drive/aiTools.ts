// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „KI überall“ (Elijá, 11.12.2026): das Drive für Chat und Agenten der App – `drive_list` und `drive_read`
// (@based/brain/drive). Die Bytes kommen aus dem Dateispeicher dieses Geräts; PDF-Text liest pdf.js (derselbe Chunk
// wie die Anzeige). Nur lesen: nichts wird verschoben, umbenannt oder gelöscht.
import { decodeTextBytes, previewKind, splitExtension, type DriveFile, type DriveSnapshot } from "@based/core";
import { driveToolHost, type DriveSource, type DriveText } from "@based/brain/drive";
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
    snapshot: async (): Promise<DriveSnapshot> => client.getState().drive ?? (await client.driveSnapshot()),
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
  };
}

let host: ToolHost | undefined;
/** Die Drive-Werkzeuge des Chats (eine Instanz je App). */
export function driveTools(client: StoreClient): ToolHost {
  return (host ??= driveToolHost(driveSource(client)));
}
