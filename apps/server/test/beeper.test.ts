// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { once } from "node:events";
import { mkdtemp, rm, writeFile, chmod } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { registerBeeper } from "../src/beeper.js";
import { silentLogger } from "../src/log.js";
import { Router } from "../src/router.js";

test("opt-in, owner only, no previews or other accounts, only local GETs even on revocation", async () => {
  const dir = await mkdtemp(join(tmpdir(), "based-beeper-"));
  const file = join(dir, "token");
  await writeFile(file, "fictional", { mode: 0o600 });
  const router = new Router({ log: silentLogger, token: "owner", ownerDevice: t => t === "bdo_member" ? "other" : undefined });
  registerBeeper(router, () => true, undefined);
  expect(router.routes).toHaveLength(0);
  const calls: string[] = [];
  let revoked = false, offline = false;
  const accounts = ["a", "b"].map(accountID => ({ accountID, user: { id: "me", email: "private" }, status: "connected" }));
  registerBeeper(router, caller => caller?.kind === "owner" && !caller.device, file, async (url, init) => {
    calls.push(init?.method + " " + String(url));
    expect(init?.redirect).toBe("error");
    if (offline) throw new TypeError("fictional");
    if (revoked) return new Response("fictional", { status: 401 });
    if (String(url).endsWith("/accounts")) return Response.json(accounts);
    const chats = accounts.map(({ accountID }) => ({ id: "!c", title: "Sam", accountID, type: "single", preview: "private" }));
    if (String(url).includes("/chats?")) return Response.json({ items: chats, hasMore: false });
    const items = chats.map(({ accountID }) => ({ accountID, chatID: "!c", id: "m", senderID: "me", timestamp: "2026-01-02T10:00:00Z", text: accountID === "a" ? "Offer" : "private" }));
    return Response.json({ items: [...items, { ...items[0], isDeleted: true, text: "private" }], hasMore: true, oldestCursor: "a+b" });
  });
  const server = createServer((req, res) => void router.handle(req, res)).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error();
    const read = (input: unknown, token = "owner") => fetch("http://127.0.0.1:" + address.port + "/beeper/v1/read", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(input),
    });
    const input = { read: "messages", accountID: "a", chatID: "!c", cursor: "a+b" };
    expect((await read(input, "bdo_member")).status).toBe(403);
    expect((await read({ ...input, read: "send" })).status).toBe(400);
    expect(calls).toEqual([]);
    const list = await read({ read: "accounts" });
    expect(list.headers.get("cache-control")).toContain("no-store");
    expect(await list.text()).not.toContain("private");
    const chats = await (await read({ read: "chats", accountID: "a" })).json();
    expect(chats).toMatchObject({ chats: [{ id: "!c", accountID: "a", title: "Sam", type: "single" }] });
    const result = await (await read(input)).json();
    expect(result).toMatchObject({ messages: [expect.objectContaining({ text: "Offer", isSender: true })], cursor: "a+b" });
    expect((await read({ ...input, userID: "previous-owner" })).status).toBe(502);
    offline = true;
    const stopped = await read(input);
    expect(stopped.status).toBe(503);
    expect(await stopped.text()).not.toContain("fictional");
    offline = false;
    revoked = true;
    const failure = await read(input);
    expect(failure.status).toBe(502);
    expect(await failure.text()).not.toContain("fictional");
    await chmod(file, 0o644);
    expect((await read(input)).status).toBe(502);
    expect(calls).toEqual(["accounts", "accounts", "chats?accountIDs=a&limit=100", "accounts", "chats/!c/messages?cursor=a%2Bb&direction=before", "accounts", "accounts", "accounts"].map(p => "GET http://127.0.0.1:23373/v1/" + p));
  } finally { server.close(); await rm(dir, { recursive: true }); }
});
