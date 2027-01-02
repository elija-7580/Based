// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was jede Oberfläche des Boards braucht: die im Browser (BoardView.tsx) und die von iOS (apps/web/src/mobile/NativeBoard.tsx).
import { boardFileView, type Camera, type ConnectorShape, type WBShape } from "@based/core";
import { HIGHLIGHT_COLORS, type BoardEdit, type BoardFile, type ColorRow } from "./controller.js";
import { pdfPageSizes } from "./pdf.js";

/** Gemerkte Stifte je Gerät (höchstens so viele). */
export interface InkPreset { tool: "pen" | "highlighter"; color: string; width: number }
const PRESETS_KEY = "based.board.pens";
export const PRESETS_MAX = 5;
export function loadPresets(): InkPreset[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PRESETS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((p): p is InkPreset => !!p && (p.tool === "pen" || p.tool === "highlighter") && typeof p.color === "string" && typeof p.width === "number").slice(0, PRESETS_MAX) : [];
  } catch {
    return [];
  }
}
export function storePresets(next: readonly InkPreset[]) {
  try { localStorage.setItem(PRESETS_KEY, JSON.stringify(next)); } catch { /* Speicher voll oder gesperrt: gilt dann nur für diese Sitzung */ }
}
export const samePreset = (a: InkPreset, b: InkPreset) => a.tool === b.tool && a.color === b.color && a.width === b.width;

/** Lebender Inhalt über der Fläche: HTML, Video, Audio und ganze Seiten. */
export const isEmbed = (o: { kind: string; style?: Record<string, unknown> | undefined }) =>
  (o.kind === "file" && (o.style?.view === "html" || o.style?.view === "video" || o.style?.view === "audio")) || (o.kind === "page" && o.style?.full === true);

export const COLOR_NAMES: Record<string, string> = {
  ink: "Default", gray: "Gray", brown: "Brown", orange: "Orange", green: "Green", blue: "Blue", purple: "Purple", pink: "Pink", red: "Red",
  sky: "Sky", rose: "Rose", mint: "Mint", calm: "Calm", lilac: "Lilac",
};
/** Textmarker-Farben ohne die eigene Marker-Farbe (die gehört den Agenten, Entwurf „Based – Whiteboard“). */
export function highlightPalette(): readonly string[] {
  const own = typeof document === "undefined" ? undefined : document.documentElement.dataset.marker;
  return HIGHLIGHT_COLORS.filter((c) => c !== own);
}
export const ROW_LABEL: Record<ColorRow, string> = { stroke: "Color", fill: "Fill", highlight: "Highlight" };
export const WIDTH_NAMES = ["Fine", "Medium", "Bold"] as const;
/** Formen einer Verbindung im Kontextmenü (Seiteninhalt BSD-267: gebogen ist Standard). */
export const LINE_SHAPES: readonly (readonly [ConnectorShape, string])[] = [["curved", "Curved line"], ["straight", "Straight line"], ["elbow", "Elbow line"]];

/** Schrift des Eingabefelds je Objektart – dieselben Maße, mit denen render.ts den Text zeichnet. */
export const EDIT_TYPE: Record<BoardEdit["kind"], { size: number; weight: number; leading: number; pad: number }> = {
  text: { size: 17, weight: 400, leading: 1.5, pad: 0 }, note: { size: 15, weight: 500, leading: 1.4, pad: 14 }, shape: { size: 14, weight: 500, leading: 1.4, pad: 12 },
  frame: { size: 13, weight: 600, leading: 1.4, pad: 14 }, connector: { size: 12, weight: 500, leading: 1.4, pad: 6 },
};

/** Kamera je Board für diese Sitzung der App merken (Tab-Wechsel, Vor/Zurück). */
export const boardCameras = new Map<string, Camera>();

/** Maße eines Bildes lesen, ohne es ganz zu entpacken zu behalten. */
async function imageSize(file: File): Promise<{ width: number; height: number } | undefined> {
  if (!file.type.startsWith("image/") || typeof createImageBitmap !== "function") return undefined;
  try {
    const bmp = await createImageBitmap(file);
    const size = { width: bmp.width, height: bmp.height };
    bmp.close();
    return size;
  } catch {
    return undefined; // z. B. SVG in manchen Browsern, kaputte Datei: dann eben als Dateikarte
  }
}

/** Dateien in den Speicher legen. Was sich nicht ablegen ließ, steht mit Namen in `failed`; die anderen kommen trotzdem. */
export async function readBoardFiles(list: readonly File[], upload: (file: File) => Promise<string>, failed: string[] = []): Promise<BoardFile[]> {
  const done: BoardFile[] = [];
  for (const file of list) {
    try {
      const name = file.name || "Untitled", mime = file.type || "application/octet-stream";
      const view = boardFileView(name, mime);
      // PDF: Seitenmaße lesen, damit jede Seite als eigenes Objekt in ihrer Form entsteht. Scheitert das
      // (verschlüsselt, kaputt), bleibt es eine Dateikarte.
      const [ref, size, pages] = await Promise.all([
        upload(file), view === "image" ? imageSize(file) : undefined,
        view === "pdf" ? file.arrayBuffer().then(pdfPageSizes).catch(() => undefined) : undefined,
      ]);
      done.push({ ref, name, mime, size: file.size, ...(size ?? {}), ...(pages?.length ? { pages } : {}) });
    } catch { failed.push(file.name || "Untitled"); }
  }
  return done;
}

/** Öffnen heißt sichern: eine Datei (etwa HTML) läuft nie im Fenster der App. `failed`: sie kam nicht (mit einem Satz dazu). */
export function saveBoardFile(o: WBShape, resolve: ((ref: string) => Promise<string>) | undefined, failed?: (text: string) => void) {
  const name = String(o.style?.name ?? "file"), sorry = () => failed?.(`“${name}” couldn’t be loaded. Try again in a moment.`);
  if (!o.ref || !resolve) { sorry(); return; }
  void resolve(o.ref).then((url) => {
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
  }).catch(sorry);
}

/**
 * Alle Ebenen der Fläche auf dieselbe Größe; `true`, wenn sich eine geändert hat. Jede wird für sich geprüft: Beginnt das
 * Zeichnen neu, ist die Leinwand schon passend, die frische Zwischenebene aber noch 300 × 150.
 */
export function fitLayers(layers: readonly { width: number; height: number }[], width: number, height: number): boolean {
  const off = layers.filter((l) => l.width !== width || l.height !== height);
  for (const l of off) { l.width = width; l.height = height; }
  return off.length > 0;
}
