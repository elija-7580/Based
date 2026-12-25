// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Google Drive mit der Anmeldung am Server (Elijá, 25.12.2026: „google drive auf jeden fall für hintergrund agenten“).
// Agenten sprechen nur mit Googles MCP-Server, so verlangen es Googles Bedingungen für KI-Zugriffe. Die Dateiansicht der
// App ist kein Agent und braucht die Drive-Schnittstelle: dafür reicht der Server genau die Anfragen durch, die sie
// stellt, und behält das Token.

export const DRIVE_MCP_URL = "https://drivemcp.googleapis.com/mcp/v1";

/** Was KI in Drive darf. Ohne Angabe: lesen. */
export type DriveAccess = "off" | "read" | "edit";
export const DRIVE_ACCESS = ["off", "read", "edit"] as const;

/** Werkzeuge von Googles Drive-Server, die nichts ändern (Stand Dezember 2026), falls ihr `readOnlyHint` fehlt. */
const READS = new Set(["search_files", "read_file_content", "download_file_content", "get_file_metadata", "get_file_permissions",
  "get_shared_drive_metadata", "list_file_revisions", "list_recent_files", "list_shared_drives"]);
export const drivePermits = (access: DriveAccess, tool: string, readOnly: boolean): boolean =>
  access === "edit" || (access === "read" && (readOnly || READS.has(tool)));
export const driveReads = (tool: string, readOnly: boolean): boolean => readOnly || READS.has(tool);

const PARAMS = new Set(["q", "fields", "pageSize", "pageToken", "orderBy", "supportsAllDrives", "includeItemsFromAllDrives", "alt", "mimeType"]);
const UPLOAD = new Set(["uploadType", "supportsAllDrives", "fields"]);

/** Adresse für eine Anfrage der Dateiansicht; `undefined`, wenn sie nichts davon ist (Liste, Datei, Export, Hochladen). */
export function driveFileURL(path: string, upload = false): string | undefined {
  const m = /^(\/[A-Za-z0-9_-]{1,300}(?:\/export)?)?(?:\?([^#]*))?$/.exec(path);
  if (!m || (upload && m[1])) return undefined;
  const params = new URLSearchParams(m[2] ?? "");
  const allowed = upload ? UPLOAD : PARAMS;
  for (const key of params.keys()) if (!allowed.has(key)) return undefined;
  if (upload && params.get("uploadType") !== "multipart") return undefined;
  const query = params.toString();
  return `https://www.googleapis.com/${upload ? "upload/" : ""}drive/v3/files${m[1] ?? ""}${query ? `?${query}` : ""}`;
}

export interface DriveUpload { body: Uint8Array; type: string }
/** `redirect`: Google leitet Downloads nicht um; ein Token darf nie woanders hin. */
export const driveRequest = (request: typeof fetch, url: string, token: string, signal: AbortSignal, upload?: DriveUpload): Promise<Response> =>
  request(url, { redirect: "error", signal, headers: { Authorization: `Bearer ${token}`, ...(upload ? { "Content-Type": upload.type } : {}) },
    ...(upload ? { method: "POST", body: new Uint8Array(upload.body) } : {}) });
