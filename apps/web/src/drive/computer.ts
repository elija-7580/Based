// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { serverAccess } from "../mail/store.js";
import { pathSegments, type CloudEntry, type CloudList } from "./cloudTypes.js";

export type ComputerRoot = { id: string; name: string; provider: string };
type Entry = { name: string; path: string; kind: string; size?: number; modifiedMs?: number };

export type ComputerServer = { url: string; token: string };
export async function computerRequest(path: string, body?: object, bound?: ComputerServer, signal?: AbortSignal, canCommit?: () => boolean) {
  const server = await serverAccess();
  if (!server) throw new Error("Connect a Based server or open the Mac app to use approved computer folders.");
  if (bound && (bound.url !== server.url || bound.token !== server.token)) throw new Error("Server changed.");
  if (canCommit && !canCommit()) throw new Error("Access changed.");
  const response = await fetch(server.url.replace(/\/+$/, "") + "/cloud/v1/" + path, {
    method: body ? "POST" : "GET", body: body && JSON.stringify(body),
    headers: { Authorization: "Bearer " + server.token, ...(body && { "Content-Type": "application/json" }) },
    credentials: "omit", redirect: "error", cache: "no-store", signal, referrerPolicy: "no-referrer",
  });
  if (response.status === 409) throw new Error("A file with this name already exists.");
  if (response.status === 404 && body) throw new Error("Check that this file has synced and the folder is still available.");
  if (!response.ok) throw new Error("Check that this server supports computer folders and you have access.");
  return response;
}

export async function computerRoots(bound?: ComputerServer, signal?: AbortSignal): Promise<ComputerRoot[]> {
  const result: { roots: ComputerRoot[] } = await (await computerRequest("roots", undefined, bound, signal)).json();
  return result.roots;
}

export async function listComputer(folder = "", bound?: ComputerServer, signal?: AbortSignal): Promise<CloudList> {
  const [root, ...parts] = pathSegments(folder);
  if (!root) {
    return { entries: (await computerRoots(bound, signal)).map((entry) => ({ id: entry.id, name: entry.name, folder: true })) };
  }
  const params = new URLSearchParams({ root, path: parts.join("/") });
  const listing: { entries: Entry[]; truncated?: boolean } = await (await computerRequest("list?" + params, undefined, bound, signal)).json();
  return { entries: listing.entries.map((row) => ({
    id: root + "/" + row.path, name: row.name, folder: row.kind === "folder", size: row.size,
    ...(typeof row.modifiedMs === "number" ? { modifiedTime: new Date(row.modifiedMs).toISOString() } : {}),
  })), truncated: listing.truncated };
}

export async function readComputer(entry: CloudEntry, bound?: ComputerServer): Promise<File> {
  const [root, ...parts] = pathSegments(entry.id);
  if (!root || !parts.length || entry.folder) throw new Error("Choose a file.");
  const response = await computerRequest("file?" + new URLSearchParams({ root, path: parts.join("/") }), undefined, bound);
  return new File([await response.blob()], entry.name);
}

/** `bound`: der Server, dessen Ordner bestätigt wurde. Ist inzwischen ein anderer verbunden, wird nichts gespeichert. */
export async function saveComputer(folder: string, filename: string, hash: string, bound?: ComputerServer) {
  const [root, ...parts] = pathSegments(folder);
  if (!root) throw new Error("Choose a folder.");
  await computerRequest("save", { confirmed: true, root, folder: parts.join("/"), filename, hash }, bound);
}
