// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Pfade und Adressen von Infomaniak kDrive (WebDAV), gleich für die App und den Based-Server.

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
