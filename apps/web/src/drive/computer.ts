// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { serverAccess } from "../mail/store.js";
import { pathSegments, type CloudEntry, type CloudList } from "./cloudTypes.js";

type Root = { id: string; name: string; provider: string };
type Entry = { name: string; path: string; kind: string; size?: number };

async function request(path: string, body?: object) {
  const server = await serverAccess();
  if (!server) throw new Error("Connect a Based server or open the Mac app to use approved computer folders.");
  const response = await fetch(server.url.replace(/\/+$/, "") + "/cloud/v1/" + path, {
    method: body ? "POST" : "GET", body: body && JSON.stringify(body),
    headers: { Authorization: "Bearer " + server.token, ...(body && { "Content-Type": "application/json" }) },
    credentials: "omit", redirect: "error", cache: "no-store",
  });
  if (response.status === 409) throw new Error("A file with this name already exists.");
  if (response.status === 404 && body) throw new Error("Check that this file has synced and the folder is still available.");
  if (!response.ok) throw new Error("Check that this server supports computer folders and you have access.");
  return response;
}

export async function listComputer(folder = ""): Promise<CloudList> {
  const [root, ...parts] = pathSegments(folder);
  if (!root) {
    const result: { roots: Root[] } = await (await request("roots")).json();
    return { entries: result.roots.map((entry) => ({ id: entry.id, name: entry.name, folder: true })) };
  }
  const params = new URLSearchParams({ root, path: parts.join("/") });
  const listing: { entries: Entry[]; truncated?: boolean } = await (await request("list?" + params)).json();
  return { entries: listing.entries.map((row) => ({
    id: root + "/" + row.path, name: row.name, folder: row.kind === "folder", size: row.size,
  })), truncated: listing.truncated };
}

export async function readComputer(entry: CloudEntry): Promise<File> {
  const [root, ...parts] = pathSegments(entry.id);
  if (!root || !parts.length || entry.folder) throw new Error("Choose a file.");
  const response = await request("file?" + new URLSearchParams({ root, path: parts.join("/") }));
  return new File([await response.blob()], entry.name);
}

export async function saveComputer(folder: string, filename: string, hash: string) {
  const [root, ...parts] = pathSegments(folder);
  if (!root) throw new Error("Choose a folder.");
  await request("save", { confirmed: true, root, folder: parts.join("/"), filename, hash });
}
