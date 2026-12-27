// Welche Dateien es im Workspace schon gibt (Bilder und Anhänge in Seiten, Dateien auf Boards, Datei-Properties) –
// damit ein Agent eine Datei auswählen und aufs Board legen kann, wie ein Mensch sie aus dem Workspace zieht.
// Gelesen wird nur, was die Records über eine Datei wissen (Name, Art, Größe, Bildmaße auf Boards); die Bytes liegen
// im Dateispeicher und kommen über den Host dazu (Server: erkennt Maße und PDF-Seiten aus den Bytes).
import type { Block } from "../model/records.js";
import { LiveBlocks, liveScan } from "../store/live.js";
import type { WorkspaceStore } from "../store/store.js";
import { boardObjectFromBlock } from "./records.js";
import type { BoardFileInfo } from "./placefile.js";

const HASH = /^[0-9a-f]{64}$/;
/** Was im JSON eines Blocks stehen muss, damit er eine Datei nennen kann (Vorfilter für `scanBlocks`). */
const FILE_HINTS = ['"name"'] as const;
export const fileRefOf = (hash: string) => `based-asset:${hash}`;

export type WorkspaceFile = BoardFileInfo;

type Found = [hash: string, info: Partial<BoardFileInfo>];

/** Dateien in Props und Werten eines Blocks: jedes Objekt mit Name und Prüfsumme als `id`. */
function collect(v: unknown, into: Found[]): void {
  if (v === null || typeof v !== "object") return;
  if (Array.isArray(v)) { for (const x of v) collect(x, into); return; }
  const o = v as Record<string, unknown>;
  if (typeof o.id === "string" && typeof o.name === "string" && HASH.test(o.id)) {
    into.push([o.id, { name: o.name, ...(typeof o.mime === "string" ? { mime: o.mime } : {}), ...(typeof o.size === "number" ? { size: o.size } : {}) }]);
  }
  for (const key in o) collect(o[key], into);
}

/** Was ein Block über Dateien weiß; `undefined`: nichts. */
function filesIn(b: Block): Found[] | undefined {
  if (b.trashedAt || (b.props === undefined && b.values === undefined)) return undefined;
  const wb = (b.props as { wb?: unknown } | undefined)?.wb;
  if (wb) {
    const o = boardObjectFromBlock(b);
    if (o && o.kind !== "connector" && (o.kind === "image" || o.kind === "file") && o.ref?.startsWith("based-asset:")) {
      const hash = o.ref.slice("based-asset:".length);
      // Ein Bild auf dem Board kennt sein Seitenverhältnis (Breite × Höhe des Objekts).
      if (HASH.test(hash)) return [[hash, { name: String(o.style?.name ?? ""), mime: String(o.style?.mime ?? ""), size: Number(o.style?.size ?? 0), ...(o.kind === "image" ? { width: o.w, height: o.h } : {}) }]];
    }
    return undefined;
  }
  const out: Found[] = [];
  collect(b.props, out);
  collect(b.values, out);
  return out.length ? out : undefined;
}

function merged(found: Iterable<Found[]>): Map<string, WorkspaceFile> {
  const out = new Map<string, WorkspaceFile>();
  for (const list of found) for (const [hash, info] of list) {
    const ref = fileRefOf(hash);
    const cur = out.get(ref) ?? { ref, name: "", mime: "", size: 0 };
    if (!cur.name && info.name) cur.name = info.name;
    if (!cur.mime && info.mime) cur.mime = info.mime;
    if (!cur.size && info.size) cur.size = info.size;
    if (cur.width === undefined && info.width && info.height) { cur.width = info.width; cur.height = info.height; }
    out.set(ref, cur);
  }
  for (const f of out.values()) if (!f.name) f.name = `file-${f.ref.slice(-64, -56)}`;
  return out;
}

/** Alle Dateien mit Adresse, die Records kennen; je Datei das Wissen aller Fundstellen zusammen. */
export function workspaceFiles(store: WorkspaceStore): Map<string, WorkspaceFile> {
  const found: Found[][] = [];
  store.scanBlocks(FILE_HINTS, (b) => { const f = filesIn(b); if (f) found.push(f); });
  return merged(found);
}

const heldFiles = liveScan(FILE_HINTS, () => new LiveBlocks(filesIn), (s, b) => s.add(b));

/** Wie `workspaceFiles`, mit einem Verzeichnis, das dem Store folgt: für alles, was wiederholt fragt. */
export function heldWorkspaceFiles(store: WorkspaceStore): Map<string, WorkspaceFile> {
  const held = heldFiles(store);
  return held ? merged(held.entries(store).values()) : workspaceFiles(store);
}
