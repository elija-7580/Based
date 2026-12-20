// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

export type CloudSource = "google" | "kdrive";
export type DriveSource = CloudSource | "computer";
export interface CloudEntry {
  id: string;
  name: string;
  folder: boolean;
  size?: number;
  mime?: string;
  modifiedTime?: string;
  url?: string;
}
export interface CloudList { entries: CloudEntry[]; more?: string; truncated?: boolean }
export const driveSources = { google: "Google Drive", kdrive: "Infomaniak kDrive", computer: "Computer folders" };

export function validName(name: string): boolean {
  return !!name.trim() && name !== "." && name !== ".." && !/[\\/]/u.test(name) && [...name].every((c) => c.charCodeAt(0) >= 32);
}

export function pathSegments(path: string): string[] {
  if (!path) return [];
  const parts = path.split("/");
  if (!parts.every(validName)) throw new Error("Choose a valid folder or file.");
  return parts;
}
export const fileURLPath = (path: string) => pathSegments(path).map(encodeURIComponent).join("/");
export function googleID(id: string): string {
  if (!/^[a-zA-Z0-9_-]{1,300}$/.test(id)) throw new Error("Choose a valid Google Drive file or folder.");
  return id;
}
const workspace: Record<string, { type: string; mime: string; suffix: string }> = {
  "application/vnd.google-apps.document": { type: "document", mime: "text/plain", suffix: ".txt" },
  "application/vnd.google-apps.spreadsheet": { type: "spreadsheets", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", suffix: ".xlsx" },
  "application/vnd.google-apps.presentation": { type: "presentation", mime: "application/pdf", suffix: ".pdf" },
  "application/vnd.google-apps.drawing": { type: "drawings", mime: "application/pdf", suffix: ".pdf" },
};

export function googleFile(file: { id: string; name: string; mimeType?: string; size?: string; modifiedTime?: string }): CloudEntry {
  const id = googleID(file.id);
  const type = file.mimeType ?? "";
  const app = Object.hasOwn(workspace, type) ? workspace[type] : undefined;
  const folder = type === "application/vnd.google-apps.folder";
  const url = app ? "https://docs.google.com/" + app.type + "/d/" + id + "/edit" :
    folder ? "https://drive.google.com/drive/folders/" + id : "https://drive.google.com/file/d/" + id + "/view";
  return { id, name: file.name, folder, mime: type, url, modifiedTime: file.modifiedTime, size: file.size ? Number(file.size) : undefined };
}

export function googleDownload(entry: CloudEntry) {
  const id = googleID(entry.id);
  const app = entry.mime && Object.hasOwn(workspace, entry.mime) ? workspace[entry.mime] : undefined;
  if (app) return { path: id + "/export?mimeType=" + encodeURIComponent(app.mime), name: entry.name + app.suffix, mime: app.mime };
  if (entry.mime?.startsWith("application/vnd.google-apps.")) throw new Error("Link this Google file instead. It cannot be imported directly.");
  return { path: id + "?alt=media&supportsAllDrives=true", name: entry.name, mime: entry.mime };
}

export function kDriveOrigin(driveID: string): string {
  if (!/^\d{1,25}$/.test(driveID)) throw new Error("Enter the numeric kDrive ID.");
  return "https://" + driveID + ".connect.kdrive.infomaniak.com";
}

/** Only direct children of the chosen folder are valid, including for an absolute DAV href. */
export function davChild(origin: string, parent: string, href: string): string | undefined {
  try {
    const url = new URL(href, origin + "/" + (parent ? fileURLPath(parent) + "/" : ""));
    if (url.origin !== origin || url.username || url.password || url.search || url.hash) return;
    const path = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (!path.every(validName) || path.slice(0, -1).join("/") !== parent || !path.length) return;
    return path.join("/");
  } catch { return; }
}
