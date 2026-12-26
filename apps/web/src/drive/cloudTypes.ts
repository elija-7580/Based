// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

export { davChild, fileURLPath, kDriveOrigin, pathSegments, validName } from "@based/brain/cloud-paths";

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
