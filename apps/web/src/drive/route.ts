// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Drive: Adresse des Bereichs. `view` = Reiter, `folder` = offener Ordner, `file` = geöffnete Datei. Als Hash-Namen
// wie alle Routen (#drive, #drive-recent, #drive-folder-<id>, #drive-file-<id>); shell/router.ts bindet das ein.
export type DriveRouteView = "recent" | "starred" | "trash";
export interface DriveRoute {
  name: "drive";
  view?: DriveRouteView;
  folder?: string;
  file?: string;
}

export function driveRouteToHash(r: DriveRoute): string {
  if (r.file) return "drive-file-" + r.file;
  if (r.folder) return "drive-folder-" + r.folder;
  return r.view ? "drive-" + r.view : "drive";
}

/** `undefined`, wenn der Hash nicht zum Drive gehört. */
export function driveRouteFromHash(h: string): DriveRoute | undefined {
  if (h === "drive") return { name: "drive" };
  if (h === "drive-recent" || h === "drive-starred" || h === "drive-trash") return { name: "drive", view: h.slice(6) as DriveRouteView };
  if (h.startsWith("drive-file-") && h.length > 11) return { name: "drive", file: decodeURIComponent(h.slice(11)) };
  if (h.startsWith("drive-folder-") && h.length > 13) return { name: "drive", folder: decodeURIComponent(h.slice(13)) };
  return undefined;
}
