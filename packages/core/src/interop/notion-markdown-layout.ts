// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Aufbau neuerer „Markdown & CSV“-Exporte aus Notion (GitHub #622): welche Datei ist was, ohne sie zu importieren.
import { basename, dirname, extname, joinPath, normalizePath, stripExtension, type ImportFiles } from "./files.js";
import { trimSpaces } from "./html.js";
import { notionIDInName, removingPercentEncoding } from "./importids.js";

/** Name aus einem Notion-Export: „Titel <32 hex>“ (auch „…_all“). Ein bloßer Hash („d41d8c….png“) zählt nicht. */
export const isNotionName = (stem: string): boolean => /\s[0-9a-f]{32}(_all)?$/i.test(stem);

/** Alle hochgeladenen Dateien liegen gemeinsam in „attachments/<uuid>/Name“, auch .md-, .csv- und .html-Dateien. */
const ATTACHMENT = /(?:^|\/)attachments\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:\/|$)/i;
export const isAttachmentPath = (path: string): boolean => ATTACHMENT.test(path);

/**
 * Datenbank mit mehreren Quellen: je Quelle „Titel <Container-ID>_Name der Quelle <Quellen-ID>_all.csv“, alle Zeilenseiten
 * zusammen im Ordner „Titel“.
 */
export function sourceCSV(path: string): { container: string; source: string } | undefined {
  const m = extname(path).toLowerCase() === "csv" ? /^(.*\s[0-9a-f]{32})_(.+\s[0-9a-f]{32})_all$/i.exec(basename(stripExtension(path))) : null;
  return m ? { container: m[1]!, source: m[2]! } : undefined;
}

/** Markdown-Export: Seiten oder Tabellen tragen eine Notion-ID im Namen, .html-Dateien nicht (die sind dann Anhänge). */
export function isNotionMarkdownExport(files: ImportFiles, root: string): boolean {
  let notes = false;
  for (const f of files.walk(root)) {
    if (isAttachmentPath(f)) continue;
    const ext = extname(f).toLowerCase(), stem = basename(stripExtension(f));
    if ((ext === "html" || ext === "htm") && notionIDInName(stem) !== undefined) return false;
    if ((ext === "md" || ext === "csv") && isNotionName(stem)) notes = true;
  }
  return notes;
}

export interface SortLine { name: string; ascending: boolean }

/**
 * Ganzseitige Datenbank: neben „X <id>_all.csv“ steht „X <id>.md“, das nur auf die Tabelle verweist und die Sortierung und
 * die gefilterten Spalten der ersten Ansicht nennt. Andere Inhalte → `undefined` (dann ist es eine Seite).
 */
export function databaseDescription(body: string, mdPath: string, csvPath: string): { sorts: SortLine[]; filters: string[] } | undefined {
  const lines = body.split("\n").map(trimSpaces).filter((l) => l !== "");
  const target = /^\[.*\]\((\S+)\)$/.exec(lines.shift() ?? "")?.[1];
  const decoded = target === undefined ? undefined : removingPercentEncoding(target);
  if (decoded === undefined || joinPath(dirname(mdPath), decoded).normalize("NFC") !== normalizePath(csvPath).normalize("NFC")) return undefined;
  const sorts: SortLine[] = [], filters: string[] = [];
  let section = "";
  for (const l of lines) {
    if (l === "sort:" || l === "filters:") { section = l; continue; }
    if (section === "filters:") { filters.push(l); continue; }
    const m = section === "sort:" ? /^(.+): (ascending|descending)$/.exec(l) : null;
    if (!m) return undefined;
    sorts.push({ name: m[1]!, ascending: m[2] === "ascending" });
  }
  return { sorts, filters };
}

/** Teamspace: „Name/<32 hex>/Startseite <id>.md“. Gibt die ID des (ersten) inneren Ordners zurück. */
export function teamspaceID(files: ImportFiles, dir: string): string | undefined {
  const kids = files.list(dir);
  const ids = kids.map(basename).filter((n) => /^[0-9a-f]{32}$/i.test(n)).sort();
  return ids.length > 0 && ids.length === kids.length ? ids[0] : undefined;
}

/**
 * Erwähnungen in Titeln und Textzellen schreibt Notion als „Untitled (Ordner/Titel%20<id>.md)“. Übrig bleibt der Titel der
 * erwähnten Seite (`titleOf`), oder der genannte, wenn er etwas sagt.
 */
export function plainMentions(text: string, titleOf: (path: string) => string | undefined): string {
  if (!/\.(?:md|html)\)/i.test(text)) return text;
  return text.replace(/(\bUntitled)? ?\(((?:[^\s()]|\([^\s()]*\))*%20[0-9a-f]{32}\.(?:md|html))\)/gi, (_all, nameless: string | undefined, path: string) => (nameless === undefined ? "" : titleOf(path) ?? nameless));
}

export interface FileToken { path?: string; name?: string; url?: string }

/** Pfade, in denen selbst ein Komma steht („Reise%20Mai,%202026/a.jpg“): Teile zusammen, bis es die Datei gibt. */
function joinedPaths(list: readonly FileToken[], isFile: (path: string) => boolean): FileToken[] {
  const out: FileToken[] = [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i]!;
    if (t.path === undefined || isFile(t.path)) { out.push(t); continue; }
    let found: { path: string; end: number } | undefined;
    // Im Pfad steht „,%20“, in einem schon gelesenen „, “: das Leerzeichen davor ist dann weg.
    for (const comma of [",", ", "]) {
      for (let j = i + 1, path = t.path; found === undefined && j < list.length && list[j]!.path !== undefined; j++) {
        path += comma + list[j]!.path!;
        if (isFile(path)) found = { path, end: j };
      }
    }
    if (found === undefined) { out.push(t); continue; }
    out.push({ path: found.path });
    i = found.end;
  }
  return out;
}

/**
 * Zelle einer Datei-Eigenschaft: Pfade im Export und „Name (https://…)“ gemischt. Etwas anderes → `undefined`. Mit `isFile`
 * bleibt ein Pfad mit Komma ganz.
 */
export function fileTokens(cell: string, isFile?: (path: string) => boolean): FileToken[] | undefined {
  const out: FileToken[] = [];
  const re = /\s*(?:([^,]*?)\s*\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)|([^,]+?))\s*(?:,|$)/gy;
  let end = 0;
  for (let m = re.exec(cell); m !== null && m[0] !== ""; m = re.exec(cell)) {
    end = re.lastIndex;
    if (m[2] !== undefined) { out.push({ name: m[1]!, url: m[2] }); continue; }
    if (m[3]!.includes("://")) return undefined;
    const path = removingPercentEncoding(m[3]!);
    if (path === undefined) return undefined;
    out.push({ path });
  }
  return trimSpaces(cell.slice(end)) !== "" ? undefined : isFile && out.length > 1 ? joinedPaths(out, isFile) : out;
}

/**
 * Datei-Eigenschaft im Kopf einer Seite ohne ihre Datenbank („Files: ../attachments/<uuid>/a.pdf, Notes (https://…)“): im
 * Text bleiben die Namen, die Dateien folgen als eigene Absätze (daraus werden Datei-Blöcke). Nur, wenn alle da sind.
 */
export function linkPropertyFiles(body: string, exists: (path: string) => boolean): string {
  const lines = body.split("\n");
  const end = lines.findIndex((l, i) => trimSpaces(l) === "" && lines.slice(0, i).some((x) => trimSpaces(x) !== ""));
  const head = end < 0 ? lines : lines.slice(0, end), files: string[] = [];
  const out = head.map((l) => {
    const colon = l.indexOf(": ");
    const tokens = colon > 0 && l.includes("attachments/") ? fileTokens(l.slice(colon + 2), exists) : undefined;
    if (!tokens?.some((t) => t.path !== undefined) || !tokens.every((t) => t.path === undefined || exists(t.path))) return l;
    for (const t of tokens) if (t.path !== undefined) files.push(`[${basename(t.path)}](<${t.path.split("/").map(encodeURIComponent).join("/")}>)`);
    return l.slice(0, colon + 2) + tokens.map((t) => (t.path !== undefined ? basename(t.path) : `[${t.name}](<${t.url}>)`)).join(", ");
  });
  return files.length === 0 ? body : [...out, ...files.flatMap((f) => ["", f]), ...(end < 0 ? [] : lines.slice(end))].join("\n");
}
