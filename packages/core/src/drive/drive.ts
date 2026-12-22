// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Drive (Elija 11.12.2026: ein Dateibereich für Dokumente und PDFs neben den Notizen). Dateien und Ordner sind Records
// im Store, nach dem Muster der Agenten-Records:
//   { type: "driveFile",   parent: "w", text: <Name>, props: { file:   { v: 1, asset: AssetRef, folderID?, … } } }
//   { type: "driveFolder", parent: "w", text: <Name>, props: { folder: { v: 1, parentID?, … } } }
// Die Bytes liegen im Dateispeicher des Syncs unter ihrem SHA-256 (BSD-78) – derselbe Speicher wie für Bilder und
// Anhänge in Seiten; `asset` ist ein gewöhnlicher AssetRef, Sicherung und Archiv nehmen die Datei deshalb mit.
// Datenformat (docs/data-format.md): nur additiv, zwei neue Record-Arten; unbekannte Felder bleiben erhalten (ADR 0002).
// Der Papierkorb des Drive steht in den Daten (`trashedAt`), nicht am Block: der Seiten-Papierkorb kennt diese Records nicht.
// Zeiten in Swift-Sekunden wie überall im Store.
import { previewKind } from "../interop/file-preview.js";
import { makeBlock, makeRecordID, type AssetRef } from "../interop/builder.js";
import type { JSONValue } from "../json.js";
import type { Block } from "../model/records.js";
import { plainText } from "../richtext.js";
import { sortKeys } from "../store/pages.js";
import { keyOf, type Tx, type WorkspaceStore } from "../store/store.js";

export const DRIVE_FILE_TYPE = "driveFile";
export const DRIVE_FOLDER_TYPE = "driveFolder";
export const DRIVE_RECORD_TYPES: ReadonlySet<string> = new Set([DRIVE_FILE_TYPE, DRIVE_FOLDER_TYPE]);
export const DRIVE_NAME_MAX = 200;
/** Tiefer verschachtelte Ordner lassen sich nicht anlegen (Schutz vor Schleifen aus zusammengeführten Geräten). */
export const DRIVE_DEPTH_MAX = 32;

export interface DriveFileData {
  v: 1;
  asset: AssetRef;
  /** Ordner; fehlt = oberste Ebene. */
  folderID?: string;
  starred?: boolean;
  trashedAt?: number;
  [key: string]: unknown;
}

export interface DriveFolderData {
  v: 1;
  parentID?: string;
  starred?: boolean;
  trashedAt?: number;
  [key: string]: unknown;
}

export interface DriveFile {
  kind: "file";
  id: string;
  name: string;
  asset: AssetRef;
  /** Ordner, in dem die Datei liegt; ein unbekannter oder fehlender Ordner zählt als oberste Ebene. */
  folderID?: string;
  starred: boolean;
  trashedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface DriveFolder {
  kind: "folder";
  id: string;
  name: string;
  folderID?: string;
  starred: boolean;
  trashedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export type DriveItem = DriveFile | DriveFolder;

/** Alles im Drive, auch der Papierkorb. Sortiert und gefiltert wird in der Ansicht. */
export interface DriveSnapshot {
  files: DriveFile[];
  folders: DriveFolder[];
}

const FIELD = { [DRIVE_FILE_TYPE]: "file", [DRIVE_FOLDER_TYPE]: "folder" } as const;
type DriveType = keyof typeof FIELD;

function dataOf<T>(b: Block | undefined, type: DriveType): T | undefined {
  if (!b || b.type !== type || b.trashedAt !== undefined) return undefined;
  const v = (b.props as Record<string, unknown> | undefined)?.[FIELD[type]];
  return v !== null && typeof v === "object" && (v as { v?: unknown }).v === 1 ? (v as T) : undefined;
}

const isAsset = (a: unknown): a is AssetRef => a !== null && typeof a === "object" && typeof (a as AssetRef).id === "string" && typeof (a as AssetRef).name === "string";

function fileOf(b: Block | undefined): DriveFile | undefined {
  const d = dataOf<DriveFileData>(b, DRIVE_FILE_TYPE);
  if (!b || !d || !isAsset(d.asset)) return undefined;
  const out: DriveFile = { kind: "file", id: b.id, name: plainText(b.text) || d.asset.name || "Untitled", asset: d.asset, starred: d.starred === true, createdAt: b.createdAt, updatedAt: b.updatedAt };
  if (typeof d.folderID === "string") out.folderID = d.folderID;
  if (typeof d.trashedAt === "number") out.trashedAt = d.trashedAt;
  return out;
}

function folderOf(b: Block | undefined): DriveFolder | undefined {
  const d = dataOf<DriveFolderData>(b, DRIVE_FOLDER_TYPE);
  if (!b || !d) return undefined;
  const out: DriveFolder = { kind: "folder", id: b.id, name: plainText(b.text) || "Untitled folder", starred: d.starred === true, createdAt: b.createdAt, updatedAt: b.updatedAt };
  if (typeof d.parentID === "string") out.folderID = d.parentID;
  if (typeof d.trashedAt === "number") out.trashedAt = d.trashedAt;
  return out;
}

/** Name einer Datei oder eines Ordners: getrimmt, ohne Zeilenumbrüche und Schrägstriche, begrenzt – die Endung bleibt beim Kürzen. */
export function driveName(raw: string): string {
  const clean = raw.replace(/\p{Cc}+/gu, " ").replace(/[\\/]+/g, "-").replace(/\s+/g, " ").trim();
  if (clean.length <= DRIVE_NAME_MAX) return clean;
  const [base, ext] = splitExtension(clean);
  return base.slice(0, DRIVE_NAME_MAX - ext.length).trim() + ext;
}

/** „report.final.pdf“ → ["report.final", ".pdf"]; ohne Endung (oder nur „.env“) ist die Endung leer. */
export function splitExtension(name: string): [string, string] {
  const at = name.lastIndexOf(".");
  if (at <= 0 || at === name.length - 1 || name.length - at > 12) return [name, ""];
  return [name.slice(0, at), name.slice(at)];
}

/** Endungen, die `previewKind` nicht kennt, aber jeder als Dateiart versteht. */
const OFFICE = /^(?:docx?|odt|rtf|pages|epub|xlsx?|ods|numbers|pptx?|odp|key|zip|tar|t?gz|7z|rar|bz2|xz|dmg|exe|psd|ai|eps|ics|vcf|eml)$/i;

/**
 * Umbenennen verliert die Endung nicht: „Offer“ statt „a.pdf“ wird „Offer.pdf“, „Report 12.2026“ „Report 12.2026.pdf“.
 * Eine andere bekannte Endung („notes.md“ statt „notes.txt“) bleibt, wie sie eingegeben ist.
 */
function keepExtension(name: string, ext: string): string {
  const typed = splitExtension(name)[1];
  if (!ext || typed.toLowerCase() === ext.toLowerCase() || name.toLowerCase().endsWith(ext.toLowerCase())) return name;
  if (typed && (previewKind("x" + typed) !== "none" || OFFICE.test(typed.slice(1)))) return name;
  return name.replace(/\.+$/, "").slice(0, DRIVE_NAME_MAX - ext.length).trimEnd() + ext;
}

// MARK: Lesen (rein, auf dem Snapshot – dieselben Funktionen rechnen im Worker und in der Ansicht)

export interface DriveIndex {
  byID: Map<string, DriveItem>;
  /** Ordner-ID → Inhalt; "" = oberste Ebene. Enthält auch Gelöschtes. */
  children: Map<string, DriveItem[]>;
}

export function driveIndex(s: DriveSnapshot): DriveIndex {
  const byID = new Map<string, DriveItem>();
  for (const f of s.folders) byID.set(f.id, f);
  for (const f of s.files) byID.set(f.id, f);
  const children = new Map<string, DriveItem[]>();
  for (const it of byID.values()) {
    const p = driveParent(byID, it) ?? "";
    let list = children.get(p);
    if (!list) children.set(p, (list = []));
    list.push(it);
  }
  return { byID, children };
}

/** Der Ordner, in dem etwas liegt – oder `undefined` für die oberste Ebene (auch wenn der Ordner nicht mehr existiert). */
export function driveParent(byID: ReadonlyMap<string, DriveItem>, it: DriveItem): string | undefined {
  const p = it.folderID;
  return p !== undefined && p !== it.id && byID.get(p)?.kind === "folder" ? p : undefined;
}

/** Ordner von der obersten Ebene bis zu `folderID` (einschließlich). Schleifen enden an der Tiefengrenze. */
export function drivePath(ix: DriveIndex, folderID: string | undefined): DriveFolder[] {
  const out: DriveFolder[] = [];
  const seen = new Set<string>();
  let cur = folderID;
  while (cur !== undefined && !seen.has(cur) && out.length < DRIVE_DEPTH_MAX) {
    const f = ix.byID.get(cur);
    if (!f || f.kind !== "folder") break;
    seen.add(cur);
    out.unshift(f);
    cur = driveParent(ix.byID, f);
  }
  return out;
}

/** Liegt etwas im Papierkorb – selbst oder über einen Ordner darüber? */
export function driveTrashed(ix: DriveIndex, it: DriveItem): boolean {
  if (it.trashedAt !== undefined) return true;
  return drivePath(ix, driveParent(ix.byID, it)).some((f) => f.trashedAt !== undefined);
}

/** Alles unter einem Ordner (ohne ihn selbst), in beliebiger Tiefe. */
export function driveDescendants(ix: DriveIndex, folderID: string): DriveItem[] {
  const out: DriveItem[] = [];
  const seen = new Set<string>([folderID]);
  const walk = (id: string) => {
    for (const c of ix.children.get(id) ?? []) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
      if (c.kind === "folder") walk(c.id);
    }
  };
  walk(folderID);
  return out;
}

// MARK: Store

export class DriveStore {
  constructor(private readonly store: WorkspaceStore) {}

  snapshot(): DriveSnapshot {
    const files: DriveFile[] = [];
    const folders: DriveFolder[] = [];
    for (const id of this.store.children("w")) {
      const b = this.store.blocks.get(id);
      if (!b) continue;
      if (b.type === DRIVE_FILE_TYPE) {
        const f = fileOf(b);
        if (f) files.push(f);
      } else if (b.type === DRIVE_FOLDER_TYPE) {
        const f = folderOf(b);
        if (f) folders.push(f);
      }
    }
    return { files, folders };
  }

  /** Eine Datei oder ein Ordner (auch im Papierkorb), oder `undefined`. */
  item(id: string): DriveItem | undefined {
    const b = this.store.blocks.get(id);
    return fileOf(b) ?? folderOf(b);
  }

  private put(tx: Tx, type: DriveType, id: string, name: string, data: object) {
    const [sk] = sortKeys(this.store, "w", { kind: "end" }, 1);
    tx.put({ kind: "block", data: makeBlock({ id, type, parent: "w", sk: sk!, text: name, props: { [FIELD[type]]: data as JSONValue } as Block["props"] & object, createdBy: this.store.userID }, this.store.now()) });
  }

  /** Daten ändern; bekannte und unbekannte Felder bleiben, `f` ändert die Kopie. */
  private update(tx: Tx, it: DriveItem, f: (d: Record<string, unknown>) => void, name?: string) {
    const field = it.kind === "file" ? "file" : "folder";
    tx.update(it.id, (b) => {
      const cur = structuredClone((b.props as Record<string, unknown> | undefined)?.[field] ?? {}) as Record<string, unknown>;
      f(cur);
      b.props = { ...(b.props ?? {}), [field]: cur as JSONValue } as Block["props"] & object;
      if (name !== undefined) b.text = name;
    });
  }

  /** Zielordner prüfen: `undefined` = oberste Ebene; ein unbekannter oder gelöschter Ordner ist ein Fehler. */
  private target(ix: DriveIndex, folderID: string | undefined): string | undefined {
    if (folderID === undefined) return undefined;
    const f = ix.byID.get(folderID);
    if (!f || f.kind !== "folder") throw new Error("This folder no longer exists.");
    if (driveTrashed(ix, f)) throw new Error("This folder is in the Trash.");
    return folderID;
  }

  /** Eine schon gespeicherte Datei (AssetRef aus dem Dateispeicher) ins Drive legen. */
  addFile(asset: AssetRef, opts: { folderID?: string; name?: string; id?: string } = {}): DriveFile {
    const ix = driveIndex(this.snapshot());
    const folderID = this.target(ix, opts.folderID);
    const name = driveName(opts.name ?? asset.name) || "Untitled";
    const ref: AssetRef = { id: asset.id, name: asset.name };
    if (typeof asset.size === "number") ref.size = asset.size;
    if (asset.mime) ref.mime = asset.mime;
    const data: DriveFileData = { v: 1, asset: ref };
    if (folderID) data.folderID = folderID;
    const id = opts.id ?? makeRecordID();
    this.store.transact("Add file", (tx) => this.put(tx, DRIVE_FILE_TYPE, id, name, data), { undoable: false });
    return this.item(id) as DriveFile;
  }

  /**
   * Neuen Inhalt einer Datei (eine schon gespeicherte Datei aus dem Dateispeicher) eintragen: Name, Ordner und Stern
   * bleiben. Für Text- und Markdown-Dateien, die eine KI neu schreibt.
   */
  replaceContent(id: string, asset: AssetRef): DriveFile {
    const it = this.item(id);
    if (!it || it.kind !== "file") throw new Error("This file no longer exists.");
    const ref: AssetRef = { id: asset.id, name: asset.name };
    if (typeof asset.size === "number") ref.size = asset.size;
    if (asset.mime) ref.mime = asset.mime;
    this.store.transact("Change file", (tx) => this.update(tx, it, (d) => { d.asset = ref as unknown as JSONValue; }), { undoable: false });
    return this.item(id) as DriveFile;
  }

  createFolder(rawName: string, opts: { parentID?: string; id?: string } = {}): DriveFolder {
    const name = driveName(rawName);
    if (!name) throw new Error("Give the folder a name.");
    const ix = driveIndex(this.snapshot());
    const parentID = this.target(ix, opts.parentID);
    if (drivePath(ix, parentID).length >= DRIVE_DEPTH_MAX) throw new Error("Folders can't be nested any deeper.");
    const data: DriveFolderData = { v: 1 };
    if (parentID) data.parentID = parentID;
    const id = opts.id ?? makeRecordID();
    this.store.transact("New folder", (tx) => this.put(tx, DRIVE_FOLDER_TYPE, id, name, data), { undoable: false });
    return this.item(id) as DriveFolder;
  }

  rename(id: string, rawName: string): DriveItem {
    const it = this.item(id);
    if (!it) throw new Error("This item no longer exists.");
    let name = driveName(rawName);
    if (!name) throw new Error("Give it a name.");
    if (it.kind === "file") name = keepExtension(name, splitExtension(it.name)[1] || splitExtension(it.asset.name)[1]);
    if (name !== it.name) this.store.transact("Rename", (tx) => this.update(tx, it, () => undefined, name), { undoable: false });
    return this.item(id)!;
  }

  /** In einen Ordner (oder mit `undefined` auf die oberste Ebene) legen. Ein Ordner kann nicht in sich selbst wandern. */
  move(ids: readonly string[], folderID: string | undefined): number {
    const ix = driveIndex(this.snapshot());
    const to = this.target(ix, folderID);
    const path = new Set(drivePath(ix, to).map((f) => f.id));
    const items = [...new Set(ids)].map((id) => ix.byID.get(id)).filter((it): it is DriveItem => it !== undefined);
    for (const it of items) {
      if (it.kind === "folder" && path.has(it.id)) throw new Error("A folder can't be moved into itself.");
    }
    const changed = items.filter((it) => driveParent(ix.byID, it) !== to);
    if (changed.length === 0) return 0;
    this.store.transact("Move", (tx) => {
      for (const it of changed) {
        this.update(tx, it, (d) => {
          const key = it.kind === "file" ? "folderID" : "parentID";
          if (to) d[key] = to;
          else delete d[key];
        });
      }
    }, { undoable: false });
    return changed.length;
  }

  star(ids: readonly string[], on: boolean) {
    const items = [...new Set(ids)].map((id) => this.item(id)).filter((it): it is DriveItem => it !== undefined && it.starred !== on);
    if (items.length === 0) return;
    this.store.transact(on ? "Star" : "Unstar", (tx) => {
      for (const it of items) this.update(tx, it, (d) => { if (on) d.starred = true; else delete d.starred; });
    }, { undoable: false });
  }

  /** In den Papierkorb. Der Inhalt eines Ordners geht mit ihm (er bleibt im Ordner und kommt mit ihm zurück). */
  trash(ids: readonly string[]): number {
    const items = [...new Set(ids)].map((id) => this.item(id)).filter((it): it is DriveItem => it !== undefined && it.trashedAt === undefined);
    if (items.length === 0) return 0;
    const now = this.store.now();
    this.store.transact("Move to Trash", (tx) => { for (const it of items) this.update(tx, it, (d) => { d.trashedAt = now; }); }, { undoable: false });
    return items.length;
  }

  /** Zurückholen. Liegt der frühere Ordner selbst im Papierkorb (oder gibt es ihn nicht mehr), kommt es auf die oberste Ebene. */
  restore(ids: readonly string[]): number {
    const ix = driveIndex(this.snapshot());
    const picked = new Set(ids);
    const items = [...picked].map((id) => ix.byID.get(id)).filter((it): it is DriveItem => it !== undefined && it.trashedAt !== undefined);
    if (items.length === 0) return 0;
    this.store.transact("Restore", (tx) => {
      for (const it of items) {
        const lost = drivePath(ix, driveParent(ix.byID, it)).some((f) => f.trashedAt !== undefined && !picked.has(f.id));
        this.update(tx, it, (d) => {
          delete d.trashedAt;
          if (lost || (it.folderID !== undefined && driveParent(ix.byID, it) === undefined)) delete d[it.kind === "file" ? "folderID" : "parentID"];
        });
      }
    }, { undoable: false });
    return items.length;
  }

  /** Endgültig löschen – nur, was im Papierkorb liegt. Ordner samt Inhalt. Gibt die Zahl der entfernten Records zurück. */
  deleteForever(ids: readonly string[]): number {
    const ix = driveIndex(this.snapshot());
    const gone = new Set<string>();
    for (const id of ids) {
      const it = ix.byID.get(id);
      if (!it || !driveTrashed(ix, it)) continue;
      gone.add(it.id);
      if (it.kind === "folder") for (const c of driveDescendants(ix, it.id)) gone.add(c.id);
    }
    if (gone.size === 0) return 0;
    this.store.transact("Delete forever", (tx) => { for (const id of gone) tx.remove(keyOf("block", id)); }, { undoable: false });
    return gone.size;
  }

  emptyTrash(): number {
    const s = this.snapshot();
    return this.deleteForever([...s.files, ...s.folders].filter((it) => it.trashedAt !== undefined).map((it) => it.id));
  }
}
