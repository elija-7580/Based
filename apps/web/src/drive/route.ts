// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Drive: Adresse des Bereichs. `view` = Reiter, `folder` = offener Ordner, `file` = geöffnete Datei. Als Hash-Namen
// wie alle Routen (#drive, #drive-recent, #drive-folder-<id>, #drive-file-<id>, #drive-file-<id>@<Seite>); shell/router.ts bindet das ein.
import type { DriveSource } from "./cloudTypes.js";

export type DriveRouteView = "recent" | "starred" | "trash";
export interface DriveRoute {
  name: "drive";
  view?: DriveRouteView;
  source?: DriveSource;
  cloudFolder?: string;
  thisMac?: boolean;
  folder?: string;
  file?: string;
  /** Mit `file`: Seite, bei der ein PDF aufgeht (Treffer der Suche im Inhalt). */
  page?: number;
}

/** Nachsichtig dekodieren (Codex-Review F01/F03): eine kaputte Adresse gilt wörtlich, statt den Start abzubrechen. */
function dec(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

export function driveRouteToHash(r: DriveRoute): string {
  if (r.source) return "drive-cloud-" + (r.source === "computer" && r.thisMac ? "mac" : r.source) + (r.cloudFolder ? "/" + encodeURIComponent(r.cloudFolder) : "");
  if (r.file) return "drive-file-" + encodeURIComponent(r.file) + (r.page && r.page > 1 ? "@" + r.page : "");
  if (r.folder) return "drive-folder-" + encodeURIComponent(r.folder);
  return r.view ? "drive-" + r.view : "drive";
}

/** `undefined`, wenn der Hash nicht zum Drive gehört. */
export function driveRouteFromHash(h: string): DriveRoute | undefined {
  const cloud = /^drive-cloud-(google|kdrive|computer|mac)(?:\/([^/]+))?$/.exec(h);
  if (cloud) return { name: "drive", ...(cloud[1] === "mac" ? { source: "computer" as const, thisMac: true } : { source: cloud[1] as DriveSource }), ...(cloud[2] ? { cloudFolder: dec(cloud[2]) } : {}) };
  if (h === "drive") return { name: "drive" };
  if (h === "drive-recent" || h === "drive-starred" || h === "drive-trash") return { name: "drive", view: h.slice(6) as DriveRouteView };
  if (h.startsWith("drive-file-") && h.length > 11) {
    const m = /^(.+)@(\d{1,5})$/.exec(h.slice(11));
    return m ? { name: "drive", file: dec(m[1]!), page: Number(m[2]) } : { name: "drive", file: dec(h.slice(11)) };
  }
  if (h.startsWith("drive-folder-") && h.length > 13) return { name: "drive", folder: dec(h.slice(13)) };
  return undefined;
}
