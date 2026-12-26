// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Explicit, host-configured folders. Unlike workspace replication this never scans recursively
// or creates sync metadata. HTTP clients can select an id, never register an absolute path.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, opendir, readFile, realpath, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { ASSET_HASH, type AssetStore } from "./assets.js";
import { error, json, type Router, type RouteResult } from "./router.js";

export interface CloudFolder { provider: "icloud" | "google" | "kdrive" | "other"; path: string; approval?: string; backgroundAgents?: string[] }
export type CloudSource = () => Promise<CloudFolder[]>;
const providers = new Set(["icloud", "google", "kdrive", "other"]);
const MAX_READ = 64 * 1024 * 1024;
const safe = (part: string) => !!part && !part.startsWith(".") && part === part.trim() &&
  !/[\\/:\p{Cc}\p{Cf}]/u.test(part) && Buffer.byteLength(part) <= 255;

export function cloudSource(env: NodeJS.ProcessEnv): CloudSource {
  return async () => {
    try {
      const file = env.BASED_CLOUD_ROOTS_FILE;
      let raw = env.BASED_CLOUD_ROOTS;
      if (file) {
        const meta = await lstat(file);
        if (!meta.isFile() || meta.size > 65536 || (meta.mode & 0o077) || meta.uid !== process.getuid?.()) return [];
        raw = await readFile(file, "utf8");
      }
      const parsed: unknown = JSON.parse(raw ?? "[]");
      return Array.isArray(parsed) ? parsed.filter((r) => r && providers.has(r.provider) && typeof r.path === "string" && isAbsolute(r.path)).slice(0, 24) : [];
    } catch { return []; }
  };
}

export async function approvedCloudFolders(source: CloudSource) {
  const roots = [];
  for (const item of await source()) {
    if (!isAbsolute(item.path) || !providers.has(item.provider)) continue;
    try {
      const original = resolve(item.path);
      if (!(await lstat(original)).isDirectory()) continue;
      const path = await realpath(original);
      if (path === dirname(path) || path === homedir() || !safe(basename(path))) continue;
      const dir = await lstat(path);
      const id = createHash("sha256").update(JSON.stringify([path, item.provider, dir.dev, dir.ino, ...(item.approval ? [item.approval] : [])])).digest("hex").slice(0, 24);
      roots.push({ id, provider: item.provider, name: basename(path), path });
    } catch { /* An unmounted or revoked folder grants no access. */ }
  }
  return roots;
}

class Denied extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
const invalid = () => new Denied(400, "Choose a valid relative path.");
async function inside(root: string, relative: unknown) {
  if (typeof relative !== "string" || relative.length > 4096) throw invalid();
  let path = root;
  for (const part of relative ? relative.split("/") : []) {
    if (!safe(part)) throw invalid();
    path = join(path, part);
    if (!(await lstat(path)).isDirectory()) throw new Denied(403, "Select a folder without symbolic links.");
  }
  if (await realpath(path) !== path) throw new Denied(403, "The folder changed. Select it again.");
  return path;
}

async function bytes(path: string, limit: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1) throw new Denied(403, "Only regular files may be opened.");
    if (stat.size > limit) throw new Denied(413, "File exceeds the size limit.");
    const current = await lstat(path);
    if (current.dev !== stat.dev || current.ino !== stat.ino || await realpath(path) !== path) throw new Denied(409, "File changed.");
    const buffer = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset);
      if (!bytesRead) throw new Denied(409, "File changed.");
      offset += bytesRead;
    }
    return buffer;
  } finally { await file.close(); }
}

async function attempt(action: () => Promise<RouteResult>): Promise<RouteResult> {
  try { return await action(); }
  catch (cause) {
    if (cause instanceof Denied) return error(cause.message, cause.status);
    switch ((cause as NodeJS.ErrnoException).code) {
      case "EEXIST": return error("That name is already taken. Choose another name.", 409);
      case "ENOENT": return error("File or folder unavailable.", 404);
      case "ENOSPC": return error("Insufficient storage space.", 507);
      default: return error("Folder unavailable or access denied.", 403);
    }
  }
}

export async function readWorkspaceAsset(assets: AssetStore, hash: string) {
  if (!ASSET_HASH.test(hash)) throw invalid();
  const found = assets.locate(hash);
  if (!found) throw new Denied(404, "Sync this attachment to the server before saving a copy.");
  if (!(await lstat(found.path)).isFile()) throw invalid();
  const content = await bytes(await realpath(found.path), assets.maxBytes);
  if (createHash("sha256").update(content).digest("hex") !== hash) throw new Denied(409, "Attachment changed.");
  return content;
}

export async function createCloudCopy(root: string, folder: string, filename: string, content: Buffer, canCommit = () => true) {
  if (!safe(filename)) throw invalid();
  const dir = await inside(root, folder);
  const target = join(dir, filename);
  if (!canCommit()) throw new Denied(403, "Permission revoked.");
  const file = await open(target, constants.O_CREAT | constants.O_WRONLY | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  let done = false;
  try {
    if ((await realpath(target)).normalize() !== target.normalize()) throw new Denied(409, "Folder changed.");
    await file.writeFile(content);
    await file.sync();
    done = true;
  } finally {
    // A copy that was not finished must not look like the document. Remove only the very file created above.
    if (!done) {
      const [own, there] = await Promise.all([file.stat().catch(() => undefined), lstat(target).catch(() => undefined)]);
      if (own && there && own.dev === there.dev && own.ino === there.ino) await unlink(target).catch(() => undefined);
    }
    await file.close();
  }
}

async function listDirectory(dir: string, path: string) {
  const entries = [];
  let truncated = false;
  for await (const item of await opendir(dir)) {
    if (!safe(item.name) || !(item.isDirectory() || item.isFile())) continue;
    if (entries.length >= 1000) { truncated = true; break; }
    const meta = await lstat(join(dir, item.name)).catch(() => undefined);
    if (!meta || (!meta.isDirectory() && !(meta.isFile() && meta.nlink === 1))) continue;
    entries.push({ name: item.name, path: path ? path + "/" + item.name : item.name,
      kind: meta.isDirectory() ? "folder" : "file", size: meta.isDirectory() ? 0 : meta.size,
      ...(meta.isFile() ? { modifiedMs: Math.floor(meta.mtimeMs) } : {}) });
  }
  entries.sort((a, b) => b.kind.localeCompare(a.kind) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { entries, truncated };
}

export async function listCloudFolder(root: string, path: string) {
  return listDirectory(await inside(root, path), path);
}

export async function readCloudFile(root: string, path: string, limit: number) {
  const parts = path.split("/");
  const name = parts.pop();
  if (!name || !safe(name) || parts.some((part) => !safe(part))) throw invalid();
  const dir = await inside(root, parts.join("/"));
  return bytes(join(dir, name), Math.min(limit, MAX_READ));
}

export function registerCloudFolders(router: Router, assets: AssetStore, source: CloudSource = async () => []) {
  const lookup = async (id: unknown) => {
    const root = (await approvedCloudFolders(source)).find((r) => r.id === id);
    if (!root) throw new Denied(404, "Choose an approved folder.");
    return root.path;
  };
  router.add("GET", "/cloud/v1/roots", () => attempt(async () =>
    json({ roots: (await approvedCloudFolders(source)).map(({ id, name, provider }) => ({ id, name, provider })) })));
  router.add("GET", "/cloud/v1/list", ({ url }) => attempt(async () => {
    const path = url.searchParams.get("path") ?? "";
    return json(await listCloudFolder(await lookup(url.searchParams.get("root")), path));
  }));
  router.add("GET", "/cloud/v1/file", ({ url }) => attempt(async () => {
    const body = await readCloudFile(await lookup(url.searchParams.get("root")), url.searchParams.get("path") ?? "", MAX_READ);
    return { status: 200, body, headers: { "Content-Type": "application/octet-stream", "Content-Disposition": "attachment",
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } };
  }));
  router.add("POST", "/cloud/v1/create-text", ({ body }) => attempt(async () => {
    let data;
    try { data = JSON.parse(body.toString("utf8")); } catch { throw invalid(); }
    if (data?.confirmed !== true) throw new Denied(400, "Confirm the destination and file contents.");
    const { root, folder, filename, text } = data;
    if (typeof folder !== "string" || typeof filename !== "string" || !safe(filename) ||
      !/\.(?:txt|md|csv)$/i.test(filename) || typeof text !== "string" || text.includes("\0")) throw invalid();
    const content = Buffer.from(text, "utf8");
    if (content.length > 128 * 1024) throw new Denied(413, "Text exceeds the size limit.");
    await createCloudCopy(await lookup(root), folder, filename, content);
    return json({ path: folder ? folder + "/" + filename : filename, size: content.length }, 201);
  }), { bodyLimit: 6 * 128 * 1024 + 16384 });
  router.add("POST", "/cloud/v1/save", ({ body }) => attempt(async () => {
    let data;
    try { data = JSON.parse(body.toString("utf8")); } catch { throw invalid(); }
    if (data?.confirmed !== true) throw new Denied(400, "Confirm the destination folder and filename.");
    const { root, folder, filename, hash } = data;
    if (typeof folder !== "string" || typeof filename !== "string" || !safe(filename) || typeof hash !== "string" || !ASSET_HASH.test(hash)) throw invalid();
    const content = await readWorkspaceAsset(assets, hash);
    await createCloudCopy(await lookup(root), folder, filename, content);
    return json({ path: folder ? folder + "/" + filename : filename, size: content.length }, 201);
  }), { bodyLimit: 16384 });
}
