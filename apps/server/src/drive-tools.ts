// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „KI überall, auch schreiben“ (Elijá, 11.12.2026): `drive_read` und `drive_write_text` am Server – für Agenten im
// Hintergrund und MCP-Clients. Die Bytes liegen im Dateispeicher des Servers (assets.ts), PDF-Text liest pdf.js
// (Node-Build). Form und Ausgabe kommen aus @based/brain/drive, wie in der App.
import { readFileSync } from "node:fs";
import { decodeTextBytes, DriveStore, previewKind, splitExtension, type DriveFile, type JSONValue } from "@based/core";
import { DRIVE_TOOL_SPECS, driveToolHost, type DriveSource, type DriveText } from "@based/brain/drive";
import { ToolError, type ToolCtx, type ToolDef } from "@based/brain/tools";
import type { AssetStore } from "./assets.js";
import { storeBytes } from "./board-files.js";

const TEXT_MAX_BYTES = 8 * 1024 * 1024;
const NO_TEXT: Record<string, string> = {
  image: "it is an image.", audio: "it is an audio file.", video: "it is a video.",
  none: "this kind of file has no readable text here (Office documents and archives are not read yet).",
};

/** Text der Seiten `fromPage` … eines PDFs (höchstens `maxPages`). */
export async function pdfTextNode(bytes: Uint8Array, fromPage: number, maxPages: number): Promise<{ pages: string[]; pageCount: number }> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  try {
    const pages: string[] = [];
    for (let n = fromPage; n <= doc.numPages && pages.length < maxPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      let text = "";
      for (const item of content.items) if ("str" in item) text += item.str + (item.hasEOL ? "\n" : "");
      pages.push(text.replace(/[ \t]+\n/g, "\n").trim());
    }
    return { pages, pageCount: doc.numPages };
  } finally {
    void doc.destroy();
  }
}

export function serverDriveSource(assets: AssetStore, ctx: ToolCtx, actor: () => Parameters<ToolCtx["callSync"]>[2]): DriveSource {
  return {
    snapshot: async () => new DriveStore(ctx.store).snapshot(),
    async text(file: DriveFile, o): Promise<DriveText> {
      const named = splitExtension(file.name)[1] ? file.name : file.asset.name;
      const kind = previewKind(named, file.asset.mime);
      if (kind !== "pdf" && kind !== "text" && kind !== "csv") return { kind: "none", reason: NO_TEXT[kind] ?? NO_TEXT.none! };
      const at = assets.locate(file.asset.id);
      if (!at) return { kind: "none", reason: "the file's content is not on this server (it was added on a device that has not synced it yet)." };
      if (kind !== "pdf" && at.size > TEXT_MAX_BYTES) return { kind: "none", reason: "the file is larger than 8 MB." };
      const bytes = readFileSync(at.path);
      if (kind === "pdf") return { kind: "pdf", ...(await pdfTextNode(bytes, o.fromPage, o.maxPages)) };
      const decoded = decodeTextBytes(new Uint8Array(bytes));
      return decoded ? { kind: "text", text: decoded.text } : { kind: "none", reason: "it is not a text file (binary content)." };
    },
    async writeText(o): Promise<DriveFile> {
      const ref = await storeBytes(assets, Buffer.from(o.content, "utf8"), o.name, o.mime);
      const r = ctx.callSync("drive_add_file", { ref, ...(o.id ? { id: o.id } : { name: o.name, ...(o.folderID ? { folder: o.folderID } : {}) }) }, actor());
      if (r.isError) throw new ToolError(r.text);
      const id = o.id ?? /\(id: ([^)]+)\)/.exec(r.text)?.[1];
      const f = id ? new DriveStore(ctx.store).item(id) : undefined;
      if (!f || f.kind !== "file") throw new ToolError(r.text);
      return f;
    },
  };
}

/** Als Werkzeuge der einen Schicht (Gruppe „files“). */
export function serverDriveTools(assets: AssetStore): (ctx: ToolCtx) => ToolDef[] {
  return (ctx) => DRIVE_TOOL_SPECS.map((spec): ToolDef => ({
    group: "files", write: spec.name === "drive_write_text", wait: true, spec,
    run: async (a, { actor }) => {
      const host = driveToolHost(serverDriveSource(assets, ctx, () => actor));
      const r = await host.call(spec.name, a as JSONValue);
      if (r.isError) throw new ToolError(r.text);
      return r.text;
    },
  }));
}
