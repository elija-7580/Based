// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { hostname } from "node:os";
import { z } from "zod";
import { error, type Caller, type Router } from "./router.js";

const id = z.string().min(1).max(2048);
const account = z.object({
  accountID: id, network: z.string().optional(), status: z.string().optional(),
  user: z.object({ id, fullName: z.string().optional(), username: z.string().optional() }),
});
const chat = z.object({ id, accountID: id, title: z.string(), network: z.string().optional(), type: z.string(), unreadCount: z.number().optional() });
const message = z.object({
  id, accountID: id, chatID: id, senderID: id, senderName: z.string().optional(),
  timestamp: z.string().refine(t => Number.isFinite(Date.parse(t))), isSender: z.boolean().optional(),
  isDeleted: z.boolean().optional(), text: z.string().optional(),
});
const query = z.discriminatedUnion("read", [
  z.object({ read: z.literal("accounts") }).strict(),
  z.object({ read: z.literal("chats"), accountID: id, userID: id.optional(), cursor: id.optional() }).strict(),
  z.object({ read: z.literal("messages"), accountID: id, userID: id.optional(), chatID: id.refine(v => v !== "." && v !== ".."), cursor: id.optional() }).strict(),
]);

class BeeperError extends Error {}
class Unavailable extends Error {}

async function credential(file: string) {
  try {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || stat.size > 16384) throw new Error();
      const token = (await handle.readFile("utf8")).trim();
      if (!/^[!-~]+$/.test(token)) throw new Error();
      return token;
    } finally { await handle.close(); }
  } catch {
    throw new BeeperError("Check the Beeper token file on the Based host. Only its owner should have access.");
  }
}

// Only these three GETs. No provider URLs, message previews on discovery, or raw provider errors cross the boundary.
export async function readBeeper(input: z.infer<typeof query>, token: string, signal: AbortSignal, request = fetch) {
  const get = async (path: string, params = new URLSearchParams()) => {
    const url = new URL("http://127.0.0.1:23373/v1/" + path);
    url.search = params.toString();
    const response = await request(url, { method: "GET", signal, redirect: "error", headers: { Authorization: "Bearer " + token } })
      .catch(() => { throw new Unavailable(); });
    if (response.status >= 500) throw new Unavailable();
    if (response.status === 401 || response.status === 403) throw new BeeperError("Sign in to Beeper again and renew the token on the Based host.");
    if (!response.ok) throw new Error();
    return response.json() as Promise<unknown>;
  };
  const accounts = z.array(account).parse(await get("accounts"));
  if (input.read === "accounts") return { accounts };
  const selected = accounts.find(a => a.accountID === input.accountID);
  if (!selected || (input.userID && selected.user.id !== input.userID) || (selected.status && !["connected", "backfilling"].includes(selected.status))) {
    throw new BeeperError("Reconnect this account in Beeper and choose it again.");
  }
  const params = new URLSearchParams();
  if (input.cursor) { params.set("cursor", input.cursor); params.set("direction", "before"); }
  const page = z.object({ hasMore: z.boolean(), oldestCursor: z.string().nullish() });
  if (input.read === "chats") {
    params.set("accountIDs", input.accountID);
    params.set("limit", "100");
    const result = page.extend({ items: z.array(chat) }).parse(await get("chats", params));
    return { chats: result.items.filter(c => c.accountID === selected.accountID), cursor: result.hasMore ? id.parse(result.oldestCursor) : null };
  }
  const result = page.extend({ items: z.array(message) }).parse(await get("chats/" + encodeURIComponent(input.chatID) + "/messages", params));
  const messages = result.items.filter(m => m.accountID === selected.accountID && m.chatID === input.chatID && !m.isDeleted)
    .map(m => ({ ...m, isSender: m.isSender ?? m.senderID === selected.user.id }));
  return { messages, cursor: result.hasMore ? id.parse(result.oldestCursor) : null };
}

export function registerBeeper(router: Router, isOwner: (caller: Caller<unknown> | undefined) => boolean, file: string | undefined, request = fetch) {
  if (!file) return;
  // Read query in the body keeps private IDs and cursors out of request URLs.
  router.add("POST", "/beeper/v1/read", async ({ caller, body, signal }) => {
    if (!isOwner(caller)) return error("Sign in as the owner to read Beeper.", 403);
    let raw: unknown;
    try { raw = JSON.parse(body.toString("utf8")); } catch { return error("Invalid query.", 400); }
    const input = query.safeParse(raw);
    if (!input.success) return error("Invalid query.", 400);
    try {
      const result = await readBeeper(input.data, await credential(file), AbortSignal.any([signal, AbortSignal.timeout(15000)]), request);
      return { status: 200, json: { ...result, device: hostname(), at: Date.now() }, headers: { "Cache-Control": "private, no-store" } };
    } catch (e) {
      if (e instanceof Unavailable) return error("Start Beeper on the Based host and retry. The last refresh did not finish.", 503);
      return error(e instanceof BeeperError ? e.message : "Start Beeper on the Based host and check that its local API is enabled.", 502);
    }
  }, { bodyLimit: 32768 });
}
