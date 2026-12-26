// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Drive: was die Liste zeigt. Rein, ohne DOM – aus dem Stand des Workers (DriveSnapshot) und der Ansicht (Reiter,
// Ordner, Suche, Art, Sortierung) werden die Zeilen. Aufbau nach dem Vorbild Macro (My Drive, Recent, Starred, Trash;
// Ordner zuerst; Suche gilt im offenen Ordner und darunter); eigener Code.
import { driveDescendants, driveIndex, driveParent, drivePath, driveTrashed, formatBytes, previewKind, splitExtension, type DriveFile, type DriveFolder, type DriveIndex, type DriveItem, type DriveSnapshot } from "@based/core";
import type { DriveTab } from "./tabs.js";

export { DRIVE_TABS, type DriveTab } from "./tabs.js";

/** Arten für Filter und Spalte „Kind“. */
export type DriveKind = "folder" | "pdf" | "document" | "sheet" | "slides" | "image" | "audio" | "video" | "text" | "archive" | "other";
export const KIND_LABEL: Record<DriveKind, string> = {
  folder: "Folder", pdf: "PDF", document: "Document", sheet: "Spreadsheet", slides: "Presentation", image: "Image", audio: "Audio", video: "Video", text: "Text", archive: "Archive", other: "File",
};
export const KIND_FILTERS: readonly { id: "all" | DriveKind; label: string }[] = [
  { id: "all", label: "All types" }, { id: "folder", label: "Folders" }, { id: "pdf", label: "PDFs" }, { id: "document", label: "Documents" }, { id: "sheet", label: "Spreadsheets" },
  { id: "slides", label: "Presentations" }, { id: "image", label: "Images" }, { id: "audio", label: "Audio" }, { id: "video", label: "Videos" }, { id: "text", label: "Text and code" }, { id: "other", label: "Other" },
];

const DOCS = new Set(["doc", "docx", "odt", "rtf", "pages", "epub"]);
const SHEETS = new Set(["xls", "xlsx", "ods", "numbers", "csv", "tsv"]);
const SLIDES = new Set(["ppt", "pptx", "odp", "key"]);
const ARCHIVES = new Set(["zip", "tar", "gz", "tgz", "7z", "rar", "bz2", "xz"]);

export function driveKind(it: DriveItem): DriveKind {
  if (it.kind === "folder") return "folder";
  // Die Art richtet sich nach dem heutigen Namen, sonst nach dem der Datei beim Hochladen.
  const named = splitExtension(it.name)[1] ? it.name : it.asset.name;
  const e = splitExtension(named)[1].slice(1).toLowerCase();
  if (DOCS.has(e)) return "document";
  if (SHEETS.has(e)) return "sheet";
  if (SLIDES.has(e)) return "slides";
  if (ARCHIVES.has(e)) return "archive";
  switch (previewKind(named, it.asset.mime)) {
    case "pdf": return "pdf";
    case "image": return "image";
    case "audio": return "audio";
    case "video": return "video";
    case "csv": return "sheet";
    case "text": return "text";
    default: return "other";
  }
}

/** Icon aus dem Satz der App. */
export function kindIcon(kind: DriveKind): "folder" | "image" | "mic" | "page" | "database" {
  if (kind === "folder") return "folder";
  if (kind === "image" || kind === "video") return "image";
  if (kind === "audio") return "mic";
  return kind === "sheet" ? "database" : "page";
}

export type DriveSort = "name" | "modified" | "size" | "kind";
export const SORTS: readonly { id: DriveSort; label: string }[] = [
  { id: "name", label: "Name" }, { id: "modified", label: "Last modified" }, { id: "size", label: "Size" }, { id: "kind", label: "Kind" },
];

export interface DriveView {
  tab: DriveTab;
  /** Offener Ordner (nur im Reiter „My Drive“). */
  folderID?: string;
  query: string;
  kind: "all" | DriveKind;
  sort: DriveSort;
  /** Absteigend; „Last modified“ beginnt absteigend (neueste zuerst). */
  desc: boolean;
}

export const DEFAULT_VIEW: DriveView = { tab: "drive", query: "", kind: "all", sort: "name", desc: false };
export const RECENT_MAX = 50;

export interface DriveRow {
  item: DriveItem;
  kind: DriveKind;
  /** Pfad des Ordners darüber („Contracts / 2026“); leer auf der obersten Ebene. Gezeigt, wo Zeilen aus mehreren Ordnern kommen. */
  location: string;
  /** Größe als Text; bei Ordnern die Zahl der Einträge darin. */
  size: string;
  /** Swift-Sekunden. */
  modified: number;
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const byName = (a: DriveItem, b: DriveItem) => collator.compare(a.name, b.name) || (a.id === b.id ? 0 : a.id < b.id ? -1 : 1);

/** Use the list's stable name order, even when the browser locale sorts capitals first. */
export function siblingFile(ix: DriveIndex, file: DriveFile, direction: 1 | -1): DriveFile | undefined {
  const folder = driveParent(ix.byID, file) ?? "";
  const trashed = driveTrashed(ix, file);
  const files = (ix.children.get(folder) ?? [])
    .filter((item): item is DriveFile => item.kind === "file" && driveTrashed(ix, item) === trashed)
    .sort(byName);
  const index = files.findIndex(item => item.id === file.id);
  return index < 0 ? undefined : files[index + direction];
}

const sizeOf = (it: DriveItem) => (it.kind === "file" ? (it.asset.size ?? 0) : -1);

function compare(sort: DriveSort, desc: boolean, mixed = false): (a: DriveRow, b: DriveRow) => number {
  const dir = desc ? -1 : 1;
  return (a, b) => {
    // Ordner stehen immer vor Dateien, gleich wie sortiert wird. Nur im Papierkorb zählt nach Datum allein, was zuletzt gelöscht wurde.
    if (!mixed && a.item.kind !== b.item.kind) return a.item.kind === "folder" ? -1 : 1;
    if (sort === "name" && !desc) return byName(a.item, b.item);
    let c = 0;
    if (sort === "modified") return (a.modified - b.modified) * dir || byName(a.item, b.item);
    if (sort === "size") c = sizeOf(a.item) - sizeOf(b.item);
    else if (sort === "kind") c = collator.compare(KIND_LABEL[a.kind], KIND_LABEL[b.kind]);
    return (c || collator.compare(a.item.name, b.item.name)) * dir || (a.item.id < b.item.id ? -1 : 1);
  };
}

const live = (ix: DriveIndex, items: readonly DriveItem[]) => items.filter((it) => !driveTrashed(ix, it));

function rowOf(ix: DriveIndex, it: DriveItem): DriveRow {
  const location = drivePath(ix, driveParent(ix.byID, it)).map((f) => f.name).join(" / ");
  let size = "";
  if (it.kind === "file") size = typeof it.asset.size === "number" ? formatBytes(it.asset.size) : "";
  else {
    const n = live(ix, ix.children.get(it.id) ?? []).length;
    size = n === 1 ? "1 item" : `${n} items`;
  }
  return { item: it, kind: driveKind(it), location, size, modified: it.trashedAt ?? it.updatedAt };
}

export interface DriveListing {
  rows: DriveRow[];
  /** Zeilen kommen aus mehreren Ordnern: die Spalte „Location“ zeigen. */
  showLocation: boolean;
  /** Ordner von oben bis zum offenen Ordner. */
  path: DriveFolder[];
  /** Der offene Ordner gibt es nicht (mehr) oder er liegt im Papierkorb. */
  missing: boolean;
  /** Warum die Liste leer ist: Überschrift und Satz darunter. */
  empty?: { title: string; text: string };
  /** Ist gesucht oder gefiltert? (für „Clear“) */
  filtered: boolean;
}

export interface DriveOrder { by: DriveSort; desc: boolean }
/** Womit ein Reiter beginnt, solange niemand anders sortiert. */
export const defaultOrder = (tab: DriveTab): DriveOrder => tab === "recent" || tab === "trash" ? { by: "modified", desc: true } : { by: DEFAULT_VIEW.sort, desc: false };

export function driveListing(s: DriveSnapshot, v: DriveView, ix: DriveIndex = driveIndex(s)): DriveListing {
  const q = v.query.trim().toLowerCase();
  const filtered = q !== "" || v.kind !== "all";
  const open = v.tab === "drive" && v.folderID !== undefined ? ix.byID.get(v.folderID) : undefined;
  const missing = v.tab === "drive" && v.folderID !== undefined && (!open || open.kind !== "folder" || driveTrashed(ix, open));
  const path = v.tab === "drive" && !missing ? drivePath(ix, v.folderID) : [];
  let items: DriveItem[];
  let showLocation = false;
  const sort = compare(v.sort, v.desc, v.tab === "trash" && v.sort === "modified");
  if (missing) items = [];
  else if (v.tab === "drive") {
    if (q) {
      items = live(ix, v.folderID ? driveDescendants(ix, v.folderID) : [...ix.byID.values()]);
      showLocation = true;
    } else items = live(ix, ix.children.get(v.folderID ?? "") ?? []);
  } else if (v.tab === "recent") {
    items = live(ix, s.files);
    showLocation = true;
  } else if (v.tab === "starred") {
    items = live(ix, [...ix.byID.values()]).filter((it) => it.starred);
    showLocation = true;
  } else {
    // Papierkorb: nur, was selbst gelöscht wurde – der Inhalt eines gelöschten Ordners steckt im Ordner.
    items = [...ix.byID.values()].filter((it) => it.trashedAt !== undefined && !drivePath(ix, driveParent(ix.byID, it)).some((f) => f.trashedAt !== undefined));
    showLocation = true;
  }
  let rows = items.map((it) => rowOf(ix, it));
  if (q) rows = rows.filter((r) => r.item.name.toLowerCase().includes(q));
  if (v.kind !== "all") rows = rows.filter((r) => (v.kind === "other" ? r.kind === "other" || r.kind === "archive" : r.kind === v.kind));
  // Erst die neuesten auswählen, dann so ordnen, wie die Kopfzeile es sagt.
  if (v.tab === "recent" && !filtered) rows = rows.sort((a, b) => b.modified - a.modified || (a.item.id < b.item.id ? -1 : 1)).slice(0, RECENT_MAX);
  rows.sort(sort);
  const out: DriveListing = { rows, showLocation, path, missing, filtered };
  if (rows.length === 0) out.empty = emptyText(v, filtered, missing, open?.kind === "folder" ? open.name : undefined);
  return out;
}

function emptyText(v: DriveView, filtered: boolean, missing: boolean, folder: string | undefined): { title: string; text: string } {
  if (missing) return { title: "This folder is gone", text: "It was deleted or moved to the Trash." };
  if (filtered) return { title: "No matching files", text: v.tab === "drive" && folder ? `Nothing in “${folder}” matches. Clear the search to see everything.` : "Nothing matches. Clear the search and the filter to see everything." };
  switch (v.tab) {
    case "drive": return folder ? { title: "This folder is empty", text: "Drop files here or upload some." } : { title: "Your Drive is ready", text: "Keep PDFs, documents and images next to your notes. Drop files here or upload some." };
    case "recent": return { title: "No recent files yet", text: "Files you add show up here, newest first." };
    case "starred": return { title: "No starred items yet", text: "Star a file or folder to find it here." };
    case "trash": return { title: "Trash is empty", text: "Deleted files stay here until you delete them forever." };
  }
}

/** „12 items“ / „3 of 12 items“ für die Kopfzeile. */
/** Für die Leiste des Bereichs: Zähler der Ansichten und die Ordner der obersten Ebene (ohne Papierkorb), nach Name. */
export interface DriveSidebarData { starred: number; trash: number; folders: { id: string; name: string; count: number }[] }
export function driveSidebar(s: DriveSnapshot, ix: DriveIndex = driveIndex(s)): DriveSidebarData {
  const all = [...ix.byID.values()];
  const folders = live(ix, ix.children.get("") ?? []).filter((it) => it.kind === "folder")
    .map((f) => ({ id: f.id, name: f.name, count: live(ix, ix.children.get(f.id) ?? []).length }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }));
  return {
    starred: live(ix, all).filter((it) => it.starred).length,
    trash: all.filter((it) => it.trashedAt !== undefined && !drivePath(ix, driveParent(ix.byID, it)).some((f) => f.trashedAt !== undefined)).length,
    folders,
  };
}

export function countLabel(n: number): string {
  return n === 1 ? "1 item" : `${n.toLocaleString("en-US")} items`;
}

/** Ziele für „Move to…“: oberste Ebene und alle Ordner, in die `ids` dürfen (nicht sie selbst, nichts darunter, nicht der jetzige Ort allein). */
export function moveTargets(s: DriveSnapshot, ids: readonly string[], ix: DriveIndex = driveIndex(s)): { id: string | undefined; label: string; path: string }[] {
  const blocked = new Set<string>();
  for (const id of ids) {
    const it = ix.byID.get(id);
    if (it?.kind !== "folder") continue;
    blocked.add(id);
    for (const c of driveDescendants(ix, id)) blocked.add(c.id);
  }
  const folders = live(ix, s.folders).filter((f) => !blocked.has(f.id)).map((f) => {
    const path = drivePath(ix, f.id).map((p) => p.name);
    return { id: f.id as string | undefined, label: f.name, path: path.slice(0, -1).join(" / "), full: path.join(" / ") };
  }).sort((a, b) => collator.compare(a.full, b.full));
  return [{ id: undefined, label: "My Drive", path: "" }, ...folders.map(({ id, label, path }) => ({ id, label, path }))];
}

/** Auswahl mit Umschalt-Klick: der Bereich zwischen dem Anker und dem Ziel in der gezeigten Reihenfolge. */
export function rangeSelect(order: readonly string[], anchor: string | undefined, to: string): string[] {
  const a = anchor === undefined ? -1 : order.indexOf(anchor);
  const b = order.indexOf(to);
  if (b < 0) return [];
  if (a < 0) return [to];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** Zusammenfassung nach dem Hochladen („Added 3 files“, „Added 2 of 3 files. “big.mov” is larger than 100 MB.“). */
export function uploadSummary(done: number, failed: readonly string[]): string {
  const total = done + failed.length;
  if (failed.length === 0) return done === 1 ? "Added 1 file" : `Added ${done} files`;
  const why = failed.length === 1 ? failed[0]! : `${failed.length} files couldn't be added.`;
  return done === 0 ? why : `Added ${done} of ${total} files. ${why}`;
}

export type { DriveFile, DriveFolder, DriveItem };
