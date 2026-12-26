// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Anhänge einer Mail als Text für `mail_read` (Elijá, 25.12.2026: „jeder agent soll in theorie auf alles zugreifen
// können“): Text, CSV, HTML, PDF seitenweise, Word, Excel und PowerPoint. Rein; pdf.js bringt der Host mit.
// Die Dateien stammen von Fremden: Archive haben enge Grenzen, und XML wird ohne Rekursion in einem Durchgang gelesen.
import { decodeEntities, decodeTextBytes, isZip, previewKind, readZipEntries, zipEntryData } from "@based/core";
import { htmlToText } from "./text.js";

export interface MailFile { filename: string; contentType: string; bytes: Uint8Array }
/** Text der Seiten ab `fromPage` (höchstens `maxPages`) und die Seitenzahl des Dokuments. */
export type PdfText = (bytes: Uint8Array, fromPage: number, maxPages: number) => Promise<{ pages: string[]; pageCount: number }>;

export type AttachmentText =
  | { kind: "text"; text: string }
  | { kind: "pdf"; pages: string[]; pageCount: number }
  /** Kein lesbarer Text; `reason` ist ein Satzteil nach „because“. */
  | { kind: "none"; reason: string };

/** Größere Textdateien und Archive werden nicht gelesen, PDFs bis zur zweiten Grenze. */
const TEXT_MAX_BYTES = 8 << 20;
const PDF_MAX_BYTES = 32 << 20;
/** So viel darf aus einer Office-Datei entpackt werden (alle gelesenen Teile zusammen). */
const OFFICE_MAX_BYTES = 24 << 20;
const OFFICE_MAX_ENTRIES = 10_000;
/** Excel: höchstens so viele Zeilen je Datei; Lücken zwischen Spalten werden nur so weit mitgezählt. */
const ROWS_MAX = 20_000;
const GAP_MAX = 50;

const NO_TEXT: Record<string, string> = { image: "it is an image", audio: "it is an audio file", video: "it is a video" };
const extension = (name: string) => /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase() ?? "";
const OFFICE_TYPES: Record<string, Office> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
};
type Office = "docx" | "xlsx" | "pptx";
const OFFICE_EXT: Record<string, Office> = { docx: "docx", docm: "docx", xlsx: "xlsx", xlsm: "xlsx", pptx: "pptx", pptm: "pptx" };

export async function attachmentText(file: MailFile, opts: { fromPage: number; maxPages: number; pdf?: PdfText | undefined }): Promise<AttachmentText> {
  const { bytes } = file;
  const type = file.contentType.toLowerCase().split(";")[0]!.trim();
  const ext = extension(file.filename);
  if (!bytes.length) return { kind: "none", reason: "the file is empty" };
  // Mailprogramme schicken PDFs oft als „octet-stream“ oder ohne Endung: der Anfang der Datei entscheidet mit.
  const looksPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  const kind = looksPdf ? "pdf" : previewKind(file.filename, type);
  if (kind === "pdf") {
    if (!opts.pdf) return { kind: "none", reason: "PDFs cannot be read here" };
    if (bytes.length > PDF_MAX_BYTES) return { kind: "none", reason: "the PDF is larger than 32 MB" };
    try { return { kind: "pdf", ...(await opts.pdf(bytes, opts.fromPage, opts.maxPages)) }; }
    catch (e) { return { kind: "none", reason: /password/i.test(e instanceof Error ? `${e.name} ${e.message}` : "") ? "the PDF is protected with a password" : "the PDF is damaged" }; }
  }
  if (bytes.length > TEXT_MAX_BYTES) return { kind: "none", reason: "the file is larger than 8 MB" };
  const office = OFFICE_EXT[ext] ?? OFFICE_TYPES[type];
  if (office) {
    // Eine Office-Datei mit Passwort ist kein ZIP mehr.
    if (!isZip(bytes)) return { kind: "none", reason: "the Office file is protected with a password or damaged" };
    try { return { kind: "text", text: officeText(office, bytes) }; }
    catch (e) { return { kind: "none", reason: e instanceof TooLarge ? "the Office file is too large when unpacked" : "the Office file is damaged" }; }
  }
  if (kind !== "text" && kind !== "csv") return { kind: "none", reason: NO_TEXT[kind] ?? "this kind of file has no readable text here" };
  const decoded = decodeTextBytes(bytes);
  if (!decoded) return { kind: "none", reason: "it is not a text file" };
  return { kind: "text", text: type === "text/html" || ext === "html" || ext === "htm" ? htmlToText(decoded.text) : decoded.text };
}

// MARK: Office

class TooLarge extends Error {}

function officeText(kind: Office, bytes: Uint8Array): string {
  const entries = readZipEntries(bytes);
  if (entries.length > OFFICE_MAX_ENTRIES) throw new TooLarge();
  const byPath = new Map(entries.map((e) => [e.path.replace(/^\//, ""), e]));
  let left = OFFICE_MAX_BYTES;
  const part = (path: string): string | undefined => {
    const e = byPath.get(path);
    if (!e) return undefined;
    left -= e.uncompressedSize;
    if (left < 0) throw new TooLarge();
    return new TextDecoder().decode(zipEntryData(bytes, e));
  };
  const need = (path: string): string => { const xml = part(path); if (xml === undefined) throw new Error(`missing ${path}`); return xml; };
  if (kind === "docx") return [paragraphs(need("word/document.xml"), "w"), paragraphs(part("word/footnotes.xml") ?? "", "w")].filter(Boolean).join("\n\n");
  if (kind === "pptx") {
    const slides = [...byPath.keys()].map((p) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(p)).filter((m) => m !== null).sort((a, b) => Number(a[1]) - Number(b[1]));
    if (!slides.length) throw new Error("no slides");
    return slides.map((m) => `Slide ${m[1]}\n${paragraphs(need(m[0]), "a")}`).join("\n\n");
  }
  return workbook(need, part);
}

/** Jedes Element und jeden Text der Reihe nach: `open` (auch bei `<x/>`), `close`, `text`. */
function walk(xml: string, on: { open?(name: string, attrs: string): void; close?(name: string): void; text?(s: string): void }) {
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w:.-]*)([^<>]*)>|([^<]+)/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    if (m[1] !== undefined) on.text?.(m[1]);
    else if (m[5] !== undefined) on.text?.(decodeEntities(m[5]));
    else if (m[2]) on.close?.(m[3]!);
    else { on.open?.(m[3]!, m[4]!); if (m[4]!.endsWith("/")) on.close?.(m[3]!); }
  }
}
const attr = (attrs: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? decodeEntities(m[1] ?? m[2] ?? "") : undefined;
};

/** Absätze aus Word (`w:`) und PowerPoint (`a:`); Tabellenzeilen stehen in einer Zeile. Gelöschter Text (`w:delText`) fehlt. */
function paragraphs(xml: string, ns: "w" | "a"): string {
  let out = "", inText = false, stops = false, cells = 0, fallback = 0;
  const p = `${ns}:p`, t = `${ns}:t`, tc = `${ns}:tc`, tr = `${ns}:tr`;
  walk(xml, {
    open(name) {
      if (name === "mc:Fallback") fallback++;
      else if (fallback) return;
      else if (name === t) inText = true;
      else if (name === "w:tabs") stops = true; // Tabstopps des Absatzes, kein Text
      else if (name === `${ns}:tab`) out += stops ? "" : "\t";
      else if (name === `${ns}:br` || name === `${ns}:cr`) out += cells ? " " : "\n";
      else if (name === tc) cells++;
    },
    close(name) {
      if (name === "mc:Fallback") fallback = Math.max(0, fallback - 1);
      else if (fallback) return;
      else if (name === t) inText = false;
      else if (name === "w:tabs") stops = false;
      else if (name === p) out += cells ? " " : "\n";
      else if (name === tc) { cells = Math.max(0, cells - 1); out += "\t"; }
      else if (name === tr) out += "\n";
    },
    text(s) { if (inText && !fallback) out += s; },
  });
  return out.replace(/ *\t */g, "\t").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

const BUILTIN_DATES = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
/** Excel zählt Tage ab 1900 (oder 1904): ohne Umrechnung läse das Modell „46017“ statt eines Datums. */
function excelDate(value: number, base1904: boolean): string {
  if (value < 0 || value > 2_958_465) return String(value);
  const time = Math.round((value % 1) * 86_400);
  const clock = new Date(time * 1000).toISOString().slice(11, 19);
  if (value < 1) return clock;
  // Excel kennt fälschlich den 29.02.1900 (Tag 60): davor liegt der Anfang einen Tag später.
  const start = base1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, value < 60 ? 31 : 30);
  const day = new Date(start + Math.floor(value) * 86_400_000 + (time === 86_400 ? 86_400_000 : 0)).toISOString().slice(0, 10);
  return time % 86_400 ? `${day} ${clock}` : day;
}

const column = (ref: string | undefined): number | undefined => {
  const letters = /^[A-Z]{1,3}/i.exec(ref ?? "")?.[0]?.toUpperCase();
  return letters ? [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : undefined;
};

function workbook(need: (path: string) => string, part: (path: string) => string | undefined): string {
  const sheets: { name: string; rel: string; hidden: boolean }[] = [];
  let base1904 = false;
  walk(need("xl/workbook.xml"), { open(name, a) {
    if (name === "sheet") sheets.push({ name: attr(a, "name") ?? "Sheet", rel: attr(a, "r:id") ?? "", hidden: (attr(a, "state") ?? "visible") !== "visible" });
    else if (name === "workbookPr") base1904 = ["1", "true"].includes(attr(a, "date1904") ?? "");
  } });
  const targets = new Map<string, string>();
  walk(part("xl/_rels/workbook.xml.rels") ?? "", { open(name, a) {
    if (name === "Relationship") targets.set(attr(a, "Id") ?? "", attr(a, "Target") ?? "");
  } });

  const shared: string[] = [];
  let piece = "", inT = false, phonetic = false;
  walk(part("xl/sharedStrings.xml") ?? "", {
    open(name) { if (name === "si") piece = ""; else if (name === "t") inT = true; else if (name === "rPh") phonetic = true; },
    close(name) { if (name === "si") shared.push(piece); else if (name === "t") inT = false; else if (name === "rPh") phonetic = false; },
    text(s) { if (inT && !phonetic) piece += s; },
  });

  const dateFormats = new Set(BUILTIN_DATES);
  const dateStyles: boolean[] = [];
  let inXfs = false;
  walk(part("xl/styles.xml") ?? "", {
    open(name, a) {
      if (name === "numFmt") {
        const code = (attr(a, "formatCode") ?? "").replace(/"[^"]*"|\\.|\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, "");
        if (/[dmyhs]/i.test(code)) dateFormats.add(Number(attr(a, "numFmtId")));
      } else if (name === "cellXfs") inXfs = true;
      else if (name === "xf" && inXfs) dateStyles.push(dateFormats.has(Number(attr(a, "numFmtId"))));
    },
    close(name) { if (name === "cellXfs") inXfs = false; },
  });

  let rows = 0;
  const out: string[] = [];
  for (const sheet of sheets) {
    const target = targets.get(sheet.rel);
    const xml = target ? part(target.startsWith("/") ? target.slice(1) : `xl/${target}`) : undefined;
    if (xml === undefined) continue; // Diagrammblatt
    const lines: string[] = [];
    let row: string[] = [], type = "", style = -1, at = 0, value = "", inValue = false, cut = false;
    walk(xml, {
      open(name, a) {
        if (name === "row") row = [];
        else if (name === "c") {
          type = attr(a, "t") ?? ""; style = Number(attr(a, "s") ?? -1); value = "";
          at = Math.min(Math.max(column(attr(a, "r")) ?? row.length, row.length), row.length + GAP_MAX);
        } else if (name === "v" || name === "t") inValue = true;
      },
      close(name) {
        if (name === "v" || name === "t") inValue = false;
        else if (name === "c") {
          if (!value) return;
          const n = Number(value);
          const shown = type === "s" ? shared[n] ?? "" : type === "b" ? (value === "1" ? "TRUE" : "FALSE")
            : !type || type === "n" ? (dateStyles[style] && Number.isFinite(n) ? excelDate(n, base1904) : value) : value;
          while (row.length < at) row.push("");
          row.push(shown.replace(/\s+/g, " ").trim());
        } else if (name === "row" && row.some(Boolean)) {
          if (rows >= ROWS_MAX) { cut = true; return; }
          rows++;
          lines.push(row.join("\t"));
        }
      },
      text(s) { if (inValue) value += s; },
    });
    if (cut) lines.push(`[… only the first ${ROWS_MAX} rows of the file are shown]`);
    out.push(`Sheet “${sheet.name}”${sheet.hidden ? " (hidden)" : ""}\n${lines.join("\n") || "(empty)"}`);
  }
  if (!out.length) throw new Error("no sheets");
  return out.join("\n\n");
}
