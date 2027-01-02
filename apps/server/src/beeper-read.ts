// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import type { Account, Chat, Message } from "@based/brain/messenger";
import { z } from "zod";

export const id = z.string().min(1).max(2048);
const account = z.object({
  accountID: id, network: z.string().optional(), status: z.string().optional(),
  user: z.object({ id, fullName: z.string().optional(), username: z.string().optional() }),
});
export const chatShape = z.object({ id, accountID: id, title: z.string(), network: z.string().optional(), type: z.string(), unreadCount: z.number().optional() });
/** Beeper lists accounts that are signed out, too. Only a connected one is read. */
export const connected = (a: z.infer<typeof account>): boolean => !a.status || ["connected", "backfilling"].includes(a.status);
export const timestamp = z.string().refine(t => Number.isFinite(Date.parse(t)));
export const messageShape = z.object({
  id, accountID: id, chatID: id, senderID: id, senderName: z.string().optional(), timestamp, isSender: z.boolean().optional(),
  isDeleted: z.boolean().optional(), text: z.string().optional(),
});
export const chatID = id.refine(v => v !== "." && v !== "..");
export const query = z.discriminatedUnion("read", [
  z.object({ read: z.literal("accounts") }).strict(),
  z.object({ read: z.literal("chats"), accountID: id, userID: id.optional(), cursor: id.optional() }).strict(),
  z.object({ read: z.literal("messages"), accountID: id, userID: id.optional(), chatID, cursor: id.optional() }).strict(),
]);

export type Query = z.infer<typeof query>;
/** One shape per query. Written out, so that checking for its list also settles the cursor. */
export type Answer = { accounts: Account[] } | { chats: Chat[]; cursor: string | null } | { messages: Message[]; cursor: string | null };

/** Safe to show. Never contains anything Beeper answered. */
export class BeeperError extends Error {}
/** Access has ended: the token file is gone or Beeper rejects the token. */
export class Denied extends BeeperError {}
/** The chosen account is not there, or another person is signed in on it. */
export class Gone extends BeeperError {
  constructor(message: string, readonly replaced: boolean) { super(message); }
}
/** Beeper still lists the account, but it is not connected. */
export class SignedOut extends BeeperError {}
export class Unavailable extends Error {}

export async function credential(file: string): Promise<string> {
  try {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || stat.size > 16384) throw new Error();
      const token = (await handle.readFile("utf8")).trim();
      if (!/^[!-~]+$/.test(token)) throw new Error();
      return token;
    } finally { await handle.close(); }
  } catch (e) {
    const problem = "Check the Beeper token file on the Based host. Only its owner should have access.";
    throw (e as NodeJS.ErrnoException | undefined)?.code === "ENOENT" ? new Denied(problem) : new BeeperError(problem);
  }
}

// Only these three GETs. No provider URLs, message previews on discovery, or raw provider errors cross the boundary.
export async function readBeeper(input: Query, token: string, signal: AbortSignal, request = fetch): Promise<Answer> {
  const get = async (path: string, params = new URLSearchParams()) => {
    const url = new URL("http://127.0.0.1:23373/v1/" + path);
    url.search = params.toString();
    const response = await request(url, { method: "GET", signal, redirect: "error", headers: { Authorization: "Bearer " + token } })
      .catch(() => { throw new Unavailable(); });
    if (response.status >= 500) throw new Unavailable();
    if (response.status === 401 || response.status === 403) throw new Denied("Sign in to Beeper again and renew the token on the Based host.");
    if (!response.ok) throw new Error();
    return response.json() as Promise<unknown>;
  };
  const accounts = z.array(account).parse(await get("accounts"));
  if (input.read === "accounts") return { accounts };
  const selected = accounts.find(a => a.accountID === input.accountID);
  const reconnect = "Reconnect this account in Beeper and choose it again.";
  const replaced = !!selected && !!input.userID && selected.user.id !== input.userID;
  if (!selected || replaced) throw new Gone(reconnect, replaced);
  if (!connected(selected)) throw new SignedOut(reconnect);
  const params = new URLSearchParams();
  if (input.cursor) { params.set("cursor", input.cursor); params.set("direction", "before"); }
  const page = z.object({ hasMore: z.boolean(), oldestCursor: z.string().nullish() });
  if (input.read === "chats") {
    params.set("accountIDs", input.accountID);
    params.set("limit", "100");
    const result = page.extend({ items: z.array(chatShape) }).parse(await get("chats", params));
    return { chats: result.items.filter(c => c.accountID === selected.accountID), cursor: result.hasMore ? id.parse(result.oldestCursor) : null };
  }
  const result = page.extend({ items: z.array(messageShape) }).parse(await get("chats/" + encodeURIComponent(input.chatID) + "/messages", params));
  const messages = result.items.filter(m => m.accountID === selected.accountID && m.chatID === input.chatID && !m.isDeleted)
    .map(m => ({ ...m, isSender: m.isSender ?? m.senderID === selected.user.id }));
  return { messages, cursor: result.hasMore ? id.parse(result.oldestCursor) : null };
}
