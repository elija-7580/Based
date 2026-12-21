// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { z } from "zod";
import { isAbsolute } from "node:path";
import { lstat, readFile } from "node:fs/promises";

export const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const path = z.string().refine(isAbsolute);
const name = z.string().min(1).max(96).regex(/^[\p{L}\p{N} ._()/-]+$/u);
export const origin = z.string().refine(value => {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && value === u.origin && !u.port;
  } catch { return false; }
});
const source = z.discriminatedUnion("from", [
  z.object({ from: z.literal("prompt") }).strict(),
  z.object({ from: z.literal("vault"), item: z.string().uuid(), property: z.enum(["password","notes","username","field","sshKey"]),
    field: name.optional() }).strict(),
]);
const slot = z.object({ label: name, source });
const field = slot.extend({ key: id }).strict();
const common = { id, title: name, agents: z.array(id).min(1).max(64), allowStanding: z.boolean().default(false),
  grantMinutes: z.number().int().min(1).max(1440).default(60), repeatLimit: z.number().int().min(1).max(100).default(10) };
const http = z.object({ ...common, kind: z.literal("https"), origin,
  path: z.string().max(320).regex(/^\/[A-Za-z0-9_/-]*(?:\.[A-Za-z0-9]+)?$/).refine(p => !p.includes("//")),
  method: z.enum(["GET","POST"]), bearer: slot.strict().optional(),
  encoding: z.enum(["form","json"]).default("form"), fields: z.array(field).max(16).default([]),
}).strict();
const ssh = z.object({ ...common, kind: z.literal("ssh"),
  host: z.string().min(1).max(253).regex(/^[a-zA-Z0-9.-]+$/), port: z.number().int().min(1).max(65535).default(22),
  user: z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/), command: z.string().min(1).max(500).regex(/^[ -~]+$/),
  hostKey: z.string().min(40).max(4096).regex(/^[A-Za-z0-9+/]+=*$/), key: slot.strict(), passphrase: slot.strict().optional(),
}).strict();
export function slots(a) {
  return a.kind === "ssh" ? [{ ...a.key, key: "identity" }, ...(a.passphrase ? [{ ...a.passphrase, key: "passphrase" }] : [])] :
    [...(a.bearer ? [{ ...a.bearer, key: "authorization" }] : []), ...a.fields];
}
export function publicAction(a) {
  return {
    id: a.id, title: a.title,
    destination: a.kind === "ssh" ? "SSH " + a.host + ":" + a.port : a.method + " " + a.origin + a.path,
    fields: slots(a).map(s => s.label),
  };
}
export const policy = z.object({
  ownerOrigin: origin, ownerToken: token.optional(), requestToken: token,
  agentPort: z.number().int().min(1024).max(65535).default(9671),
  approvalPort: z.number().int().min(1024).max(65535).default(9672),
  vault: z.object({ executable: path, dataDir: path, sessionFile: path, maxSessionMinutes: z.number().int().min(1).max(1440).default(480), origin }).strict().optional(),
  actions: z.array(z.discriminatedUnion("kind", [http, ssh])).max(120),
}).strict().refine(c => {
  if (c.ownerOrigin === c.vault?.origin || c.requestToken === c.ownerToken || c.agentPort === c.approvalPort || new Set(c.actions.map(a => a.id)).size !== c.actions.length) return false;
  return c.actions.every(a => {
    if (a.kind === "https" && (a.origin === c.ownerOrigin || a.origin === c.vault?.origin ||
      (a.method === "GET" && a.fields.length) || a.fields.some(f => ["authorization","identity","constructor","prototype"].includes(f.key)))) return false;
    const entries = slots(a);
    return (!a.allowStanding || entries.every(s => s.source.from === "vault")) && entries.length && new Set(entries.map(s => s.key)).size === entries.length &&
      entries.every(s => s.source.from === "prompt" || (c.vault && (s.key === "identity" || s.source.property !== "sshKey") && (s.source.property !== "field" || !!s.source.field)));
  });
});
export async function privateText(file, maxAgeMinutes) {
  const meta = await lstat(file);
  if (!meta.isFile() || meta.size > 262144 || meta.nlink !== 1 || (meta.mode & 0o077) || meta.uid !== process.getuid?.()) throw new Error("Private file required.");
  if (maxAgeMinutes && (Date.now() < meta.mtimeMs - 1000 || Date.now() - meta.mtimeMs > maxAgeMinutes * 60000)) throw new Error("Session expired.");
  return readFile(file, "utf8");
}
