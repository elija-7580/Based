// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { TOKEN } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

const LOGIN = "owner@example.org";
const PASSWORD = "correct horse battery";

const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of closers.splice(0)) await c(); });

function server(nowMillis?: () => number) {
  const app = createApp({ ...(nowMillis ? { nowMillis } : {}), token: TOKEN, log: silentLogger, compactEvery: false, db: ":memory:", scheduleEvery: false });
  closers.push(() => app.close());
  /** `from`: Adresse der Gegenstelle; `forwarded`: Anfrage kam über einen Proxy. */
  const call = async (method: string, url: string, token: string, data?: unknown, from = "203.0.113.7", forwarded = false) => {
    const req = Object.assign(Readable.from(data === undefined ? [] : [Buffer.from(JSON.stringify(data))]), {
      method, url, socket: { remoteAddress: from },
      headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...(forwarded ? { "x-forwarded-for": "198.51.100.9" } : {}) },
    });
    let status = 0, body = "";
    const res = Object.assign(new EventEmitter(), {
      setHeader() {}, hasHeader: () => false, getHeader: () => undefined,
      writeHead(code: number) { status = code; },
      end(value?: Buffer) { body = value?.toString() ?? ""; },
    });
    await app.router.handle(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    return { status, json: body ? JSON.parse(body) : undefined };
  };
  return { app, call };
}

it("does not check a password at all while the address is locked", async () => {
  const { call } = server();
  await call("POST", "/account/v1/setup", TOKEN, { login: LOGIN, password: PASSWORD });
  const login = (password: string, from: string) => call("POST", "/account/v1/login", "", { login: LOGIN, password }, from);
  expect((await login(PASSWORD, "192.0.2.1")).status).toBe(201);
  for (let i = 0; i < 10; i++) await login(`wrong password ${i}`, "198.51.100.1");
  expect((await login("wrong password 11", "198.51.100.1")).status).toBe(429);
  expect((await login(PASSWORD, "198.51.100.1")).status).toBe(429);
}, 30_000);
