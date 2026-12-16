// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { TOKEN } from "./helpers.js";

it("isolates app credentials from sync, direct actions and administration without opening a socket", async () => {
  let now = 1000000;
  const app = createApp({ nowMillis: () => now, token: TOKEN, log: silentLogger, compactEvery: false, db: ":memory:" });
  const call = async (method: string, url: string, token: string, data = "") => {
    const req = Object.assign(Readable.from([Buffer.from(data)]), { method, url, headers: { authorization: "Bearer " + token } });
    let status = 0, body = "", cache = "";
    const res = Object.assign(new EventEmitter(), {
      setHeader(key: string, value: string) { if (key === "Cache-Control") cache = value; },
      writeHead(code: number) { status = code; },
      end(value: Buffer) { body = value?.toString() ?? ""; },
    });
    await app.router.handle(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    return { status, body, cache };
  };
  try {
    const info = await call("GET", "/server/info", TOKEN);
    expect(JSON.parse(info.body)).toMatchObject({ capabilities: { mcpTokens: 1, pairing: 1, effectLedger: 1 } });
    expect((await call("GET", "/server/info", "")).status).toBe(401);
    const start = () => call("POST", "/pairing/start", TOKEN, JSON.stringify({ name: "Phone" }));
    const first = await start();
    expect(first.cache).toBe("no-store");
    const ticket = JSON.parse(first.body).ticket;
    const progress = (token = TOKEN) => call("POST", "/pairing/status", token, JSON.stringify({ ticket }));
    expect(JSON.parse((await progress()).body)).toEqual({ state: "waiting" });
    expect((await progress("")).status).toBe(401);
    const claim = () => call("POST", "/pairing/claim", "", JSON.stringify({ ticket }));
    const { receipt, code } = JSON.parse((await claim()).body);
    expect((await claim()).status).toBe(410);
    expect(JSON.parse((await progress()).body)).toEqual({ state: "claimed" });
    const redeem = () => call("POST", "/pairing/redeem", "", JSON.stringify({ receipt }));
    expect((await redeem()).status).toBe(202);
    const approve = (value: string, token = TOKEN) => call("POST", "/pairing/approve", token, JSON.stringify({ ticket, code: value }));
    expect((await approve("000000")).status).toBe(400);
    expect((await approve(code, "unknown")).status).toBe(401);
    expect((await approve(code)).status).toBe(200);
    expect(JSON.parse((await progress()).body)).toEqual({ state: "approved" });
    const grant = await redeem();
    expect(grant.cache).toBe("no-store");
    const paired = JSON.parse(grant.body);
    expect(JSON.parse((await progress()).body)).toEqual({ state: "issued" });
    expect((await progress(paired.token)).status).toBe(403);
    expect((await call("GET", "/sync/v2/info", paired.token)).status).toBe(200);
    expect(JSON.parse((await progress()).body)).toEqual({ state: "connected" });
    expect(paired.token).toMatch(/^bdo_/);
    expect((await redeem()).status).toBe(410);
    expect((await approve(code, paired.token)).status).toBe(403);
    const expired = JSON.parse((await start()).body);
    now += 120001;
    expect((await progress()).status).toBe(410);
    expect((await call("POST", "/pairing/claim", "", JSON.stringify(expired))).status).toBe(410);
    const issued = await call("POST", "/devices/mcp", TOKEN, JSON.stringify({ name: "Test app" }));
    expect(issued.status).toBe(201);
    const { token, device } = JSON.parse(issued.body) as { token: string; device: { id: string; scope: string } };
    expect(token).toMatch(/^bdm_/);
    expect(device.scope).toBe("mcp");
    const list = await call("GET", "/devices", TOKEN);
    expect(list.body).toContain(device.id);
    expect(list.body).not.toContain(token);
    for (const [method, path] of [["GET", "/server/info"], ["GET", "/devices"], ["POST", "/devices/mcp"], ["GET", "/sync/v2/info"], ["POST", "/mail/v1/send"], ["POST", "/calendar/v1/tool"]] as const) {
      expect((await call(method, path, token)).status, path).toBe(403);
    }
    // A parse error comes from the real MCP handler after authentication.
    expect((await call("POST", "/mcp?tools=all", token, "{")).status).toBe(400);
    expect((await call("DELETE", "/devices/" + device.id, TOKEN)).status).toBe(200);
    expect((await call("POST", "/mcp", token, "{")).status).toBe(401);
  } finally {
    await app.close();
  }
});
