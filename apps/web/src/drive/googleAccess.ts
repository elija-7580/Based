// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { googleID } from "./cloudTypes.js";

/** Local, per OAuth connection. A folder is identified by its immutable ID, never its display name.
 * null deliberately allows all folders. An empty selection never grants access. */
export interface GoogleAccess {
  mode: "off" | "read" | "edit";
  folders: { id: string; name: string }[] | null;
}
const key = (id: string) => "based.drive.google.access.v1." + id;
const changed = "based-google-access";
function check(value: GoogleAccess): GoogleAccess {
  if (!["off", "read", "edit"].includes(value.mode)) throw new Error("Select access.");
  if (value.folders === null) return { mode: value.mode, folders: null };
  if (!Array.isArray(value.folders)) throw new Error("Select folders.");
  const folders = value.folders.map(({ id, name }) => {
    if (typeof id !== "string" || id === "root" || typeof name !== "string" || !name.trim()) throw new Error("Select a folder by name.");
    return { id: googleID(id), name };
  });
  return { mode: value.mode, folders };
}
export function googleAccess(id: string): GoogleAccess {
  try {
    const raw = globalThis.localStorage.getItem(key(id));
    // Existing connections already have Drive-wide consent. Changes require an explicit choice.
    if (raw === null) return { mode: "read", folders: null };
    return check(JSON.parse(raw));
  } catch { return { mode: "off", folders: [] }; }
}
export function setGoogleAccess(id: string, value: GoogleAccess): void {
  globalThis.localStorage.setItem(key(id), JSON.stringify(check(value)));
  window.dispatchEvent(new Event(changed));
}
export function subscribeGoogleAccess(f: () => void) {
  window.addEventListener(changed, f);
  window.addEventListener("storage", f);
  return () => {
    window.removeEventListener(changed, f);
    window.removeEventListener("storage", f);
  };
}
/** The remote Drive MCP server cannot enforce a subset of folders. */
export function allowGoogleMcp(id: string): boolean {
  const policy = googleAccess(id);
  return policy.mode === "edit" && policy.folders === null;
}
