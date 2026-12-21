// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { lstat, readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { z } from "zod";

export const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
const secret = z.string().regex(/^[a-zA-Z0-9_-]{43,128}$/);
const absolute = z.string().refine(isAbsolute);
const unique = (items: { id: string }[]) => new Set(items.map(i => i.id)).size === items.length;
const origin = (value: string) => {
  try {
    const url = new URL(value);
    return url.origin === value && url.protocol === "https:" && !url.port && /^[a-z0-9.-]+$/.test(url.hostname);
  } catch { return false; }
};
const endpoint = (value: string) => {
  try {
    const url = new URL(value);
    return url.origin === value && (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1"));
  } catch { return false; }
};
export const registry = z.array(z.object({
  id, name: z.string().trim().min(1).max(80), url: z.string().refine(endpoint), token: secret,
  agents: z.array(id).min(1), clients: z.array(id).default([]),
}).strict()).max(32).refine(unique);
export const stationConfig = z.object({
  token: secret, port: z.number().int().min(1024).max(65535).default(9634),
  directory: absolute, chromium: absolute.optional(), headless: z.boolean().default(true),
  python: absolute.optional(),
  grants: z.array(z.object({
    id, origins: z.array(z.string().refine(origin)).max(32).default([]),
    vision: z.boolean().default(false), apps: z.array(z.string().min(1).max(128)).default([]),
    folders: z.array(z.object({ id, path: absolute, create: z.boolean().default(false) }).strict()).refine(unique).default([]),
    commands: z.array(z.object({ id, executable: absolute, cwd: absolute, args: z.array(z.string()) }).strict()).refine(unique).default([]),
  }).strict()).max(64).refine(unique),
}).strict();
export type Config = z.infer<typeof stationConfig>;
export type Grant = Config["grants"][number];
export const actionSchema = z.object({
  op: id, session: id.optional(), url: z.string().max(4096).optional(), selector: z.string().min(1).max(500).optional(),
  x: z.number().int().min(0).max(16384).optional(), y: z.number().int().min(0).max(16384).optional(),
  delta: z.number().int().min(-4000).max(4000).optional(), text: z.string().max(32768).optional(),
  key: z.enum(["Enter","Tab","Escape","ArrowDown","ArrowUp","ArrowLeft","ArrowRight","Backspace","Space"]).optional(),
  app: z.string().min(1).max(128).optional(), folder: id.optional(), path: z.string().max(2048).optional(), command: id.optional(),
}).strict();
export async function privateConfig<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const meta = await lstat(path);
  if (!meta.isFile() || meta.size > 131072 || (process.platform !== "win32" &&
      ((meta.mode & 0o077) || meta.uid !== process.getuid?.()))) throw new Error("Use a private configuration file.");
  return schema.parse(JSON.parse(await readFile(path, "utf8")));
}
export class Denied extends Error {}
export function requireAccess(condition: unknown, message = "Operation not permitted."): asserts condition {
  if (!condition) throw new Denied(message);
}
