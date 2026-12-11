// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „KI überall“ (Elijá, 11.12.2026): Werkzeuge `drive_list` und `drive_read` für Chat und Agenten – die Dateien und
// Ordner des Drive sehen und den Inhalt lesen (Text, CSV, Code und den Text von PDFs, seitenweise). Nur lesen. Die
// Bytes und das Lesen von PDFs hält der Host (die App, das Gerät); hier stehen Form, Auswahl und Ausgabe als Text.
import { driveIndex, driveParent, drivePath, driveTrashed, type DriveFile, type DriveIndex, type DriveItem, type DriveSnapshot, type JSONValue } from "@based/core";
import type { ToolHost, ToolResult } from "../engine.js";
import type { ToolSpec } from "../messages.js";

export const DRIVE_LIST_TOOL = "drive_list";
export const DRIVE_READ_TOOL = "drive_read";
/** So viele Zeichen gibt ein Aufruf von `drive_read` höchstens zurück. */
export const DRIVE_READ_MAX_CHARS = 24_000;
/** So viele PDF-Seiten liest ein Aufruf höchstens. */
export const DRIVE_READ_MAX_PAGES = 20;
const LIST_MAX = 200;

export const DRIVE_TOOL_SPECS: ToolSpec[] = [
  {
    name: DRIVE_LIST_TOOL,
    description: "Files and folders in the user's Drive (read-only): name, id, kind, size and the folder they are in. Without arguments: the top level. folder: what is in that folder. query: everything whose name contains the words, in any folder. Read a file's content with drive_read.",
    inputSchema: {
      type: "object",
      properties: {
        folder: { type: "string", description: "Folder id (from an earlier drive_list)" },
        query: { type: "string", description: "Words to find in file and folder names, across all folders" },
        limit: { type: "integer", minimum: 1, maximum: LIST_MAX, description: "Max items (default 50)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: DRIVE_READ_TOOL,
    description: `The content of one Drive file as text (read-only): text, Markdown, CSV and code files, and the text of PDFs page by page. Long content comes in parts: for a PDF pass from_page (up to ${DRIVE_READ_MAX_PAGES} pages a call), for text pass offset. Images, audio, video and Office files have no readable text here.`,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "File id (from drive_list)" },
        from_page: { type: "integer", minimum: 1, description: "PDF: first page to read (default 1)" },
        offset: { type: "integer", minimum: 0, description: "Text files: skip this many characters" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
];

/** Was der Host aus einer Datei liest. */
export type DriveText =
  | { kind: "text"; text: string }
  /** Text je Seite ab `fromPage` (höchstens `maxPages`), dazu die Seitenzahl des Dokuments. */
  | { kind: "pdf"; pages: string[]; pageCount: number }
  /** Kein lesbarer Text (Bild, Audio, Office …) oder die Datei fehlt auf diesem Gerät. */
  | { kind: "none"; reason: string };

export interface DriveSource {
  snapshot(): Promise<DriveSnapshot>;
  text(file: DriveFile, opts: { fromPage: number; maxPages: number }): Promise<DriveText>;
}

const size = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const kindOf = (f: DriveFile) => {
  const ext = /\.([a-z0-9]+)$/i.exec(f.name)?.[1] ?? /\.([a-z0-9]+)$/i.exec(f.asset.name)?.[1];
  return ext ? ext.toLowerCase() : f.asset.mime || "file";
};
const where = (ix: DriveIndex, it: DriveItem) => drivePath(ix, driveParent(ix.byID, it)).map((f) => f.name).join(" / ");

function line(ix: DriveIndex, it: DriveItem, withPath: boolean): string {
  const path = withPath ? where(ix, it) : "";
  const tail = `${it.starred ? " · starred" : ""}${path ? ` · in ${path}` : ""}`;
  if (it.kind === "folder") {
    const n = (ix.children.get(it.id) ?? []).filter((c) => c.trashedAt === undefined).length;
    return `- [folder] ${it.name} (id: ${it.id}) · ${n} item${n === 1 ? "" : "s"}${tail}`;
  }
  return `- ${it.name} (id: ${it.id}) · ${kindOf(it)}${it.asset.size ? ` · ${size(it.asset.size)}` : ""}${tail}`;
}

/** Die Liste als Text: Ordner zuerst, dann nach Name. */
export function formatDriveList(s: DriveSnapshot, o: { folder?: string | undefined; query?: string | undefined; limit?: number | undefined } = {}): ToolResult {
  const ix = driveIndex(s);
  const limit = Math.min(LIST_MAX, Math.max(1, o.limit ?? 50));
  const words = (o.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  let items: DriveItem[];
  let head: string;
  if (words.length) {
    items = [...ix.byID.values()].filter((it) => !driveTrashed(ix, it) && words.every((w) => it.name.toLowerCase().includes(w)));
    head = `Drive items matching “${o.query}”`;
  } else {
    if (o.folder !== undefined) {
      const f = ix.byID.get(o.folder);
      if (!f || f.kind !== "folder" || driveTrashed(ix, f)) return { text: `No folder with id ${o.folder} (drive_list without arguments shows the top level).`, isError: true };
      head = `Drive / ${drivePath(ix, f.id).map((x) => x.name).join(" / ")}`;
    } else head = "Drive (top level)";
    items = (ix.children.get(o.folder ?? "") ?? []).filter((it) => it.trashedAt === undefined);
  }
  if (!items.length) return { text: words.length ? `Nothing in the Drive matches “${o.query}”.` : o.folder !== undefined ? `${head} is empty.` : "The Drive is empty.", isError: false };
  items.sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder") || a.name.localeCompare(b.name));
  const lines = items.slice(0, limit).map((it) => line(ix, it, words.length > 0));
  if (items.length > limit) lines.push(`- … ${items.length - limit} more (raise limit or narrow the query)`);
  return { text: `${head}\n${lines.join("\n")}`, isError: false };
}

/** Der Inhalt als Text, gekürzt auf `DRIVE_READ_MAX_CHARS`, mit dem Hinweis, wie es weitergeht. */
export function formatDriveText(file: DriveFile, t: DriveText, o: { fromPage: number; offset: number }): ToolResult {
  if (t.kind === "none") return { text: `“${file.name}” can't be read as text: ${t.reason}`, isError: false };
  if (t.kind === "text") {
    if (o.offset >= t.text.length && t.text.length > 0) return { text: `“${file.name}” has ${t.text.length} characters; offset ${o.offset} is past the end.`, isError: true };
    const part = t.text.slice(o.offset, o.offset + DRIVE_READ_MAX_CHARS);
    const end = o.offset + part.length;
    const more = end < t.text.length ? `\n\n[… ${t.text.length - end} more characters; continue with offset: ${end}]` : "";
    return { text: `# ${file.name}${o.offset ? ` (from character ${o.offset})` : ""}\n\n${part || "(empty file)"}${more}`, isError: false };
  }
  if (o.fromPage > t.pageCount) return { text: `“${file.name}” has ${t.pageCount} page${t.pageCount === 1 ? "" : "s"}; from_page ${o.fromPage} is past the end.`, isError: true };
  const out: string[] = [`# ${file.name} (PDF, ${t.pageCount} page${t.pageCount === 1 ? "" : "s"})`];
  let used = 0, shown = 0;
  for (const [i, text] of t.pages.entries()) {
    const body = text.trim() || "(no text on this page; it may be a scan or an image)";
    // Die erste Seite kommt immer, auch wenn sie allein zu lang ist (dann gekürzt).
    if (shown > 0 && used + body.length > DRIVE_READ_MAX_CHARS) break;
    out.push(`## Page ${o.fromPage + i}`, body.length > DRIVE_READ_MAX_CHARS ? body.slice(0, DRIVE_READ_MAX_CHARS) + " […]" : body);
    used += body.length;
    shown += 1;
  }
  const next = o.fromPage + shown;
  if (next <= t.pageCount) out.push(`[… pages ${next}–${t.pageCount} not shown; continue with from_page: ${next}]`);
  return { text: out.join("\n\n"), isError: false };
}

export function driveToolHost(source: DriveSource): ToolHost {
  const int = (v: JSONValue | undefined, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : fallback);
  return {
    specs: DRIVE_TOOL_SPECS,
    isWrite: () => false,
    async call(name: string, input: JSONValue): Promise<ToolResult> {
      const a = (input !== null && typeof input === "object" && !Array.isArray(input) ? input : {}) as Record<string, JSONValue>;
      try {
        if (name === DRIVE_LIST_TOOL) {
          return formatDriveList(await source.snapshot(), { folder: typeof a.folder === "string" && a.folder ? a.folder : undefined, query: typeof a.query === "string" ? a.query : undefined, limit: typeof a.limit === "number" ? a.limit : undefined });
        }
        if (name === DRIVE_READ_TOOL) {
          if (typeof a.id !== "string" || !a.id) return { text: "Missing argument id (the file id from drive_list).", isError: true };
          const ix = driveIndex(await source.snapshot());
          const file = ix.byID.get(a.id);
          if (!file || driveTrashed(ix, file)) return { text: `No file with id ${a.id} (drive_list shows them).`, isError: true };
          if (file.kind === "folder") return { text: `“${file.name}” is a folder. List it with drive_list {folder: "${file.id}"}.`, isError: true };
          const fromPage = Math.max(1, int(a.from_page, 1));
          return formatDriveText(file, await source.text(file, { fromPage, maxPages: DRIVE_READ_MAX_PAGES }), { fromPage, offset: int(a.offset, 0) });
        }
        return { text: `Unknown tool ${name}`, isError: true };
      } catch (e) {
        return { text: `The Drive could not be read: ${e instanceof Error ? e.message : String(e)}`, isError: true };
      }
    },
  };
}
