// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, expect, it, vi } from "vitest";
import { browserFetch } from "../src/interactive-browser-network.js";

const { lookup, request } = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));
vi.mock("node:dns/promises", async original => ({ ...await original(), lookup }));
vi.mock("node:https", async original => ({ ...await original(), request }));

const page = new URL("https://demo.example.com/search?q=green#heading");
const signal = new AbortController().signal;
const publicIP = { address: "93.184.216.34", family: 4 };
beforeEach(() => {
  lookup.mockReset().mockResolvedValue([publicIP]);
  request.mockReset();
});

function response(statusCode: number, headers: Record<string, string>, bytes: Buffer) {
  request.mockImplementationOnce((_options, reply) => {
    const stream = Object.assign(new PassThrough(), { statusCode, headers });
    return Object.assign(new EventEmitter(), { end() { reply(stream); stream.end(bytes); } });
  });
}

it("pins each TLS connection to a checked IP, even when a later DNS answer changes", async () => {
  response(200, { "content-type": "text/html", "set-cookie": "private", "content-security-policy": "script-src 'none'" }, Buffer.from("OK"));
  const reply = await browserFetch(page, signal);
  expect(reply.body.toString()).toBe("OK");
  expect(reply.headers["set-cookie"]).toBeUndefined();
  expect(reply.headers["content-security-policy"]).toContain("script-src 'none'");
  expect(request.mock.calls[0]![0]).toMatchObject({
    hostname: publicIP.address, servername: page.hostname, port: 443, path: "/search?q=green", agent: false,
    rejectUnauthorized: true, headers: { host: page.hostname }, method: "GET",
  });
  await expect(browserFetch(page, signal, undefined, () => false)).rejects.toThrow("revoked");
  lookup.mockResolvedValue([publicIP, { address: "169.254.169.254", family: 4 }]);
  await expect(browserFetch(page, signal)).rejects.toThrow("Public IPv4 required");
  expect(request).toHaveBeenCalledTimes(1);
});

it("refuses redirects, attachments, oversized pages and aborted requests", async () => {
  response(302, { location: "http://localhost/" }, Buffer.alloc(0));
  await expect(browserFetch(page, signal)).rejects.toThrow("Unsupported response");
  response(200, { "content-disposition": "attachment" }, Buffer.alloc(0));
  await expect(browserFetch(page, signal)).rejects.toThrow("Unsupported response");
  response(200, {}, Buffer.alloc(3 * 1024 * 1024 + 1));
  await expect(browserFetch(page, signal)).rejects.toThrow("Response too large");
  await expect(browserFetch(page, AbortSignal.abort())).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(3);
});
